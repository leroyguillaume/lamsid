-- A `list` question shows a prompt instead of an element, and its choices are
-- the answers to type, all of them correct, each with the other spellings it
-- accepts.
ALTER TABLE questions
ALTER COLUMN source_element_id DROP NOT NULL,
ALTER COLUMN source_element_kind DROP NOT NULL,
ADD COLUMN prompt text,
DROP CONSTRAINT questions_kind_check,
ADD CONSTRAINT questions_kind_check CHECK (
    kind IN (
        'audio_to_text',
        'text_to_audio',
        'text_to_translation',
        'audio_to_translation',
        'translation_to_audio',
        'translation_to_text',
        'list'
    )
),
ADD CONSTRAINT questions_prompt_check CHECK (
    CASE kind
        WHEN 'list'
            THEN
                prompt IS NOT NULL
                AND prompt <> ''
                AND source_element_id IS NULL
                AND source_element_kind IS NULL
        ELSE
            prompt IS NULL
            AND source_element_id IS NOT NULL
            AND source_element_kind IS NOT NULL
    END
);

ALTER TABLE choices
ADD COLUMN accepted text[] NOT NULL DEFAULT '{}',
ADD CONSTRAINT choices_accepted_check CHECK (
    question_kind = 'list' OR accepted = '{}'
);

DROP INDEX choices_single_correct_idx;
CREATE UNIQUE INDEX choices_single_correct_idx
ON choices (question_id) WHERE correct AND question_kind <> 'list';

CREATE OR REPLACE FUNCTION check_question_choices() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    checked_id uuid;
    checked_kind text;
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

    SELECT kind INTO checked_kind FROM questions WHERE id = checked_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT count(*), count(*) FILTER (WHERE correct)
    INTO choice_count, correct_count
    FROM choices
    WHERE question_id = checked_id;

    IF choice_count < 2
        OR (checked_kind = 'list' AND correct_count <> choice_count)
        OR (checked_kind <> 'list' AND correct_count <> 1)
    THEN
        RAISE EXCEPTION
            'question % needs at least two choices, one correct or, for a list, all',
            checked_id
        USING
            ERRCODE = 'check_violation',
            CONSTRAINT = 'questions_choices_check';
    END IF;

    RETURN NULL;
END;
$$;
