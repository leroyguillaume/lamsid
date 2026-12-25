-- The order of the courses, which starts as the one their titles gave them.
ALTER TABLE courses ADD COLUMN position integer;

-- Numbering the courses is no edit of theirs: their `updated_at` stays.
ALTER TABLE courses DISABLE TRIGGER courses_touch;

UPDATE courses
SET position = ranked.position
FROM (
    SELECT
        id,
        row_number() OVER (ORDER BY title, id) - 1 AS position
    FROM courses
) AS ranked
WHERE courses.id = ranked.id;

ALTER TABLE courses ENABLE TRIGGER courses_touch;

ALTER TABLE courses
ALTER COLUMN position SET NOT NULL,
ADD CONSTRAINT courses_position_key UNIQUE (position) DEFERRABLE INITIALLY DEFERRED,
ADD CONSTRAINT courses_position_check CHECK (position >= 0);
