-- Null until the user proves they read the address, by entering the code
-- sent to it, or until another proof of the address sets it.
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;

-- The code waiting to verify a user's email: one per user, replaced by each
-- new one. Only the SHA-256 digest of the user id and the code is stored.
CREATE TABLE email_verification_codes (
    user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    code_hash bytea NOT NULL,
    sent_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    attempts_left integer NOT NULL,
    CONSTRAINT email_verification_codes_code_hash_check CHECK (octet_length(code_hash) = 32),
    CONSTRAINT email_verification_codes_attempts_left_check CHECK (attempts_left >= 0)
);
