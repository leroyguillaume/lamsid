-- Deleting a course deletes its enrollments, yet the attempts made in it, and
-- the XP they earned, stay: they lose their `course_id`, as they lose their
-- `section_id` when the section goes. An attempt then belongs to its user
-- directly, and goes with them.
ALTER TABLE quiz_attempts
ALTER COLUMN course_id DROP NOT NULL,
DROP CONSTRAINT quiz_attempts_enrollment_fkey,
ADD CONSTRAINT quiz_attempts_enrollment_fkey FOREIGN KEY (
    user_id, course_id
) REFERENCES enrollments (user_id, course_id) ON DELETE SET NULL (course_id),
ADD CONSTRAINT quiz_attempts_user_fkey FOREIGN KEY (
    user_id
) REFERENCES users (id) ON DELETE CASCADE;
