-- Every table below a course carries `course_id`, and the tables whose rules
-- depend on a kind carry that kind too: composite foreign keys then let the
-- database itself enforce "same course" and "compatible kind".

CREATE TABLE courses (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    kind text NOT NULL,
    variant text,
    title text NOT NULL,
    description text NOT NULL,
    status text NOT NULL DEFAULT 'draft',
    content_version bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT courses_id_kind_key UNIQUE (id, kind),
    CONSTRAINT courses_kind_check CHECK (kind IN ('arabic', 'islam')),
    CONSTRAINT courses_variant_check CHECK (
        (
            kind = 'arabic'
            AND variant IS NOT NULL
            AND variant IN ('literary', 'darija')
        )
        OR (kind = 'islam' AND variant IS NULL)
    ),
    CONSTRAINT courses_title_check CHECK (title <> ''),
    CONSTRAINT courses_status_check CHECK (status IN ('draft', 'published'))
);

CREATE INDEX courses_status_kind_idx ON courses (status, kind);

-- Positions are unique per parent but deferred, so that a reorder can
-- rewrite them all in one transaction.
CREATE TABLE sections (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    course_id uuid NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    position integer NOT NULL,
    title text NOT NULL,
    CONSTRAINT sections_id_course_id_key UNIQUE (id, course_id),
    CONSTRAINT sections_position_key UNIQUE (
        course_id, position
    ) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT sections_position_check CHECK (position >= 0),
    CONSTRAINT sections_title_check CHECK (title <> '')
);

CREATE TABLE lessons (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    section_id uuid NOT NULL,
    course_id uuid NOT NULL,
    position integer NOT NULL,
    title text NOT NULL,
    CONSTRAINT lessons_section_fkey FOREIGN KEY (
        section_id, course_id
    ) REFERENCES sections (id, course_id) ON DELETE CASCADE,
    CONSTRAINT lessons_id_course_id_key UNIQUE (id, course_id),
    CONSTRAINT lessons_position_key UNIQUE (
        section_id, position
    ) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT lessons_position_check CHECK (position >= 0),
    CONSTRAINT lessons_title_check CHECK (title <> '')
);

-- One table for the four kinds of element: each kind fills its own columns
-- and leaves the others null. `course_kind` follows the course's kind through
-- the cascading foreign key, so a course cannot change kind while it holds an
-- element its new kind does not allow.
CREATE TABLE elements (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    lesson_id uuid NOT NULL,
    course_id uuid NOT NULL,
    course_kind text NOT NULL,
    position integer NOT NULL,
    kind text NOT NULL,
    letter text,
    letter_name text,
    isolated_form text,
    initial_form text,
    medial_form text,
    final_form text,
    arabic text,
    translation text,
    transliteration text,
    surah smallint,
    verse smallint,
    body text,
    CONSTRAINT elements_lesson_fkey FOREIGN KEY (
        lesson_id, course_id
    ) REFERENCES lessons (id, course_id) ON DELETE CASCADE,
    CONSTRAINT elements_course_kind_fkey FOREIGN KEY (
        course_id, course_kind
    ) REFERENCES courses (id, kind) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT elements_id_course_id_kind_key UNIQUE (id, course_id, kind),
    CONSTRAINT elements_position_key UNIQUE (
        lesson_id, position
    ) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT elements_position_check CHECK (position >= 0),
    CONSTRAINT elements_kind_check CHECK (
        kind IN ('letter', 'phrase', 'verse', 'text')
    ),
    CONSTRAINT elements_kind_course_kind_check CHECK (
        (kind = 'letter' AND course_kind = 'arabic')
        OR (kind = 'verse' AND course_kind = 'islam')
        OR kind IN ('phrase', 'text')
    ),
    CONSTRAINT elements_fields_check CHECK (
        CASE kind
            WHEN 'letter'
                THEN
                    num_nonnulls(
                        letter,
                        letter_name,
                        isolated_form,
                        initial_form,
                        medial_form,
                        final_form
                    ) = 6
                    AND num_nonnulls(
                        arabic, translation, transliteration, surah, verse, body
                    ) = 0
            WHEN 'phrase'
                THEN
                    num_nonnulls(arabic, translation) = 2
                    AND num_nonnulls(
                        letter,
                        letter_name,
                        isolated_form,
                        initial_form,
                        medial_form,
                        final_form,
                        surah,
                        verse,
                        body
                    ) = 0
            WHEN 'verse'
                THEN
                    num_nonnulls(arabic, translation, surah, verse) = 4
                    AND num_nonnulls(
                        letter,
                        letter_name,
                        isolated_form,
                        initial_form,
                        medial_form,
                        final_form,
                        transliteration,
                        body
                    ) = 0
            WHEN 'text'
                THEN
                    body IS NOT NULL
                    AND num_nonnulls(
                        letter,
                        letter_name,
                        isolated_form,
                        initial_form,
                        medial_form,
                        final_form,
                        arabic,
                        translation,
                        transliteration,
                        surah,
                        verse
                    ) = 0
            ELSE FALSE
        END
    ),
    CONSTRAINT elements_surah_check CHECK (surah BETWEEN 1 AND 114),
    CONSTRAINT elements_verse_check CHECK (verse >= 1)
);

-- The bytes live in the S3 bucket under `storage_key`. An element has at most
-- one audio, and a `text` element none.
CREATE TABLE audios (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    element_id uuid NOT NULL,
    course_id uuid NOT NULL,
    element_kind text NOT NULL,
    storage_key text NOT NULL,
    content_type text NOT NULL,
    byte_size bigint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT audios_element_id_key UNIQUE (element_id),
    CONSTRAINT audios_storage_key_key UNIQUE (storage_key),
    CONSTRAINT audios_element_fkey FOREIGN KEY (
        element_id, course_id, element_kind
    ) REFERENCES elements (
        id, course_id, kind
    ) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT audios_element_kind_check CHECK (element_kind <> 'text'),
    CONSTRAINT audios_content_type_check CHECK (content_type LIKE 'audio/%'),
    CONSTRAINT audios_byte_size_check CHECK (byte_size > 0)
);

CREATE INDEX audios_course_id_idx ON audios (course_id);

-- The quiz of a section is its questions. Deleting an element a question
-- still uses fails on `questions_source_element_fkey`.
CREATE TABLE questions (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    section_id uuid NOT NULL,
    course_id uuid NOT NULL,
    position integer NOT NULL,
    kind text NOT NULL,
    source_element_id uuid NOT NULL,
    source_element_kind text NOT NULL,
    CONSTRAINT questions_section_fkey FOREIGN KEY (
        section_id, course_id
    ) REFERENCES sections (id, course_id) ON DELETE CASCADE,
    CONSTRAINT questions_source_element_fkey FOREIGN KEY (
        source_element_id, course_id, source_element_kind
    ) REFERENCES elements (id, course_id, kind) ON UPDATE CASCADE,
    CONSTRAINT questions_id_course_id_kind_key UNIQUE (id, course_id, kind),
    CONSTRAINT questions_position_key UNIQUE (
        section_id, position
    ) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT questions_position_check CHECK (position >= 0),
    CONSTRAINT questions_kind_check CHECK (
        kind IN (
            'audio_to_text',
            'text_to_audio',
            'text_to_translation',
            'audio_to_translation'
        )
    ),
    CONSTRAINT questions_source_element_kind_check CHECK (
        source_element_kind IN ('letter', 'phrase', 'verse')
    )
);

CREATE INDEX questions_source_element_id_idx ON questions (source_element_id);

-- A choice is a free text, or, for a `text_to_audio` question, the audio of
-- an element of the same course. `question_kind` follows the question's kind
-- through the cascading foreign key.
CREATE TABLE choices (
    question_id uuid NOT NULL,
    course_id uuid NOT NULL,
    question_kind text NOT NULL,
    position integer NOT NULL,
    text text,
    element_id uuid,
    element_kind text,
    correct boolean NOT NULL,
    CONSTRAINT choices_pkey PRIMARY KEY (question_id, position),
    CONSTRAINT choices_question_fkey FOREIGN KEY (
        question_id, course_id, question_kind
    ) REFERENCES questions (
        id, course_id, kind
    ) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT choices_element_fkey FOREIGN KEY (
        element_id, course_id, element_kind
    ) REFERENCES elements (id, course_id, kind) ON UPDATE CASCADE,
    CONSTRAINT choices_position_check CHECK (position >= 0),
    CONSTRAINT choices_answer_check CHECK (
        CASE question_kind
            WHEN 'text_to_audio'
                THEN
                    text IS NULL
                    AND element_id IS NOT NULL
                    AND element_kind IS NOT NULL
                    AND element_kind <> 'text'
            ELSE
                text IS NOT NULL
                AND text <> ''
                AND element_id IS NULL
                AND element_kind IS NULL
        END
    )
);

CREATE UNIQUE INDEX choices_single_correct_idx ON choices (question_id)
WHERE correct;

CREATE INDEX choices_element_id_idx ON choices (element_id);

-- The partial unique index caps a question at one correct choice; this
-- deferred check, run at commit, requires exactly one and at least two
-- choices in all.
CREATE FUNCTION check_question_choices() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    checked_id uuid;
    choice_count integer;
    correct_count integer;
BEGIN
    IF TG_TABLE_NAME = 'questions' THEN
        checked_id := NEW.id;
    ELSIF TG_OP = 'DELETE' THEN
        checked_id := OLD.question_id;
    ELSE
        checked_id := NEW.question_id;
    END IF;

    IF NOT EXISTS (SELECT FROM questions WHERE id = checked_id) THEN
        RETURN NULL;
    END IF;

    SELECT count(*), count(*) FILTER (WHERE correct)
    INTO choice_count, correct_count
    FROM choices
    WHERE question_id = checked_id;

    IF choice_count < 2 OR correct_count <> 1 THEN
        RAISE EXCEPTION
            'question % needs at least two choices and exactly one correct',
            checked_id
        USING
            ERRCODE = 'check_violation',
            CONSTRAINT = 'questions_choices_check';
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER questions_choices_check
AFTER INSERT ON questions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_question_choices();

CREATE CONSTRAINT TRIGGER choices_choices_check
AFTER INSERT OR UPDATE OR DELETE ON choices
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_question_choices();

-- `content_version` is the version of the offline package: any change to what
-- the package holds bumps it.
CREATE FUNCTION bump_course_content_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE courses
    SET content_version = content_version + 1
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.course_id ELSE NEW.course_id END;
    RETURN NULL;
END;
$$;

CREATE TRIGGER sections_bump_content_version
AFTER INSERT OR UPDATE OR DELETE ON sections
FOR EACH ROW EXECUTE FUNCTION bump_course_content_version();

CREATE TRIGGER lessons_bump_content_version
AFTER INSERT OR UPDATE OR DELETE ON lessons
FOR EACH ROW EXECUTE FUNCTION bump_course_content_version();

CREATE TRIGGER elements_bump_content_version
AFTER INSERT OR UPDATE OR DELETE ON elements
FOR EACH ROW EXECUTE FUNCTION bump_course_content_version();

CREATE TRIGGER audios_bump_content_version
AFTER INSERT OR UPDATE OR DELETE ON audios
FOR EACH ROW EXECUTE FUNCTION bump_course_content_version();

CREATE TRIGGER questions_bump_content_version
AFTER INSERT OR UPDATE OR DELETE ON questions
FOR EACH ROW EXECUTE FUNCTION bump_course_content_version();

CREATE TRIGGER choices_bump_content_version
AFTER INSERT OR UPDATE OR DELETE ON choices
FOR EACH ROW EXECUTE FUNCTION bump_course_content_version();

CREATE FUNCTION touch_course() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW.kind, NEW.variant, NEW.title, NEW.description)
        IS DISTINCT FROM (OLD.kind, OLD.variant, OLD.title, OLD.description)
    THEN
        NEW.content_version := OLD.content_version + 1;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER courses_touch
BEFORE UPDATE ON courses
FOR EACH ROW EXECUTE FUNCTION touch_course();
