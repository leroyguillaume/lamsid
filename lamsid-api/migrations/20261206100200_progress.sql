-- `completed_at` is set once, when every section of the course is passed,
-- and never changes afterwards, whatever happens to the course.
CREATE TABLE enrollments (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    course_id uuid NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    enrolled_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    CONSTRAINT enrollments_pkey PRIMARY KEY (user_id, course_id)
);

CREATE INDEX enrollments_course_id_idx ON enrollments (course_id);

CREATE FUNCTION keep_enrollment_completion() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.completed_at IS NOT NULL
        AND NEW.completed_at IS DISTINCT FROM OLD.completed_at
    THEN
        RAISE EXCEPTION 'the completion of a course is never changed'
        USING
            ERRCODE = 'check_violation',
            CONSTRAINT = 'enrollments_completed_at_check';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER enrollments_keep_completion
BEFORE UPDATE ON enrollments
FOR EACH ROW EXECUTE FUNCTION keep_enrollment_completion();

-- The client generates the id, so a batch sent twice records each attempt
-- once. The score is the client's: the server trusts it. An attempt outlives
-- its section: deleting the section only clears `section_id`, and the XP the
-- attempt earned stays.
CREATE TABLE quiz_attempts (
    user_id uuid NOT NULL,
    id uuid NOT NULL,
    course_id uuid NOT NULL,
    section_id uuid,
    score integer NOT NULL,
    question_count integer NOT NULL,
    passed boolean GENERATED ALWAYS AS (score * 5 >= question_count * 4) STORED,
    completed_at timestamptz NOT NULL,
    local_date date NOT NULL,
    xp_awarded integer NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT quiz_attempts_pkey PRIMARY KEY (user_id, id),
    CONSTRAINT quiz_attempts_enrollment_fkey FOREIGN KEY (
        user_id, course_id
    ) REFERENCES enrollments (user_id, course_id) ON DELETE CASCADE,
    CONSTRAINT quiz_attempts_section_fkey FOREIGN KEY (
        section_id, course_id
    ) REFERENCES sections (id, course_id) ON DELETE SET NULL (section_id),
    CONSTRAINT quiz_attempts_question_count_check CHECK (question_count > 0),
    CONSTRAINT quiz_attempts_score_check CHECK (
        score BETWEEN 0 AND question_count
    ),
    CONSTRAINT quiz_attempts_xp_awarded_check CHECK (
        (passed AND xp_awarded IN (10, 50)) OR (NOT passed AND xp_awarded = 0)
    )
);

-- The first pass of a section earns 50 XP, and only the first.
CREATE UNIQUE INDEX quiz_attempts_first_pass_idx
ON quiz_attempts (user_id, section_id)
WHERE xp_awarded = 50;

CREATE INDEX quiz_attempts_passed_idx ON quiz_attempts (user_id, section_id)
WHERE passed;

CREATE INDEX quiz_attempts_enrollment_idx ON quiz_attempts (user_id, course_id);

CREATE INDEX quiz_attempts_local_date_idx ON quiz_attempts (
    user_id, local_date
);

CREATE INDEX quiz_attempts_section_id_idx ON quiz_attempts (section_id);

-- Badges are awarded once and kept.
CREATE TABLE user_badges (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    badge text NOT NULL,
    awarded_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_badges_pkey PRIMARY KEY (user_id, badge),
    CONSTRAINT user_badges_badge_check CHECK (
        badge IN (
            'first_section_passed',
            'first_course_completed',
            'ten_sections_passed',
            'seven_day_streak',
            'thirty_day_streak'
        )
    )
);
