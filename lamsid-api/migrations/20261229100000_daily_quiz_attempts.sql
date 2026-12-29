-- A daily quiz mixes the questions of every section the user passed in one
-- category of courses, so its attempts belong to no section nor course. The
-- client generates the id and the score, as for `quiz_attempts`.
CREATE TABLE daily_quiz_attempts (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id uuid NOT NULL,
    category text NOT NULL,
    score integer NOT NULL,
    question_count integer NOT NULL,
    passed boolean GENERATED ALWAYS AS (score * 5 >= question_count * 4) STORED,
    completed_at timestamptz NOT NULL,
    local_date date NOT NULL,
    xp_awarded integer NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT daily_quiz_attempts_pkey PRIMARY KEY (user_id, id),
    CONSTRAINT daily_quiz_attempts_category_check CHECK (
        category IN ('literary', 'darija', 'islam')
    ),
    CONSTRAINT daily_quiz_attempts_question_count_check CHECK (
        question_count > 0
    ),
    CONSTRAINT daily_quiz_attempts_score_check CHECK (
        score BETWEEN 0 AND question_count
    ),
    CONSTRAINT daily_quiz_attempts_xp_awarded_check CHECK (
        xp_awarded = 0 OR (passed AND xp_awarded = 10)
    )
);

-- A category's daily quiz earns its XP once per device day.
CREATE UNIQUE INDEX daily_quiz_attempts_rewarded_idx
ON daily_quiz_attempts (user_id, category, local_date)
WHERE xp_awarded > 0;
