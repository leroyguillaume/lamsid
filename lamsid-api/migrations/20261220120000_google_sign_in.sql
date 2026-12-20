-- A Google account is known by its subject, which outlives its email. Every
-- account keeps a way in: a password, Google, or both. Google verifies the
-- email of the accounts it signs in.
ALTER TABLE users
ALTER COLUMN password_hash DROP NOT NULL,
ADD COLUMN google_subject text UNIQUE,
ADD CONSTRAINT users_sign_in_check CHECK (
    password_hash IS NOT NULL OR google_subject IS NOT NULL
),
ADD CONSTRAINT users_google_email_verified_check CHECK (
    google_subject IS NULL OR email_verified_at IS NOT NULL
);
