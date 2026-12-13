-- Emails are stored lower-cased, so the plain unique constraint is the
-- case-insensitive one.
CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    role text NOT NULL DEFAULT 'user',
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT users_email_check CHECK (email = lower(btrim(email)) AND email <> ''),
    CONSTRAINT users_role_check CHECK (role IN ('user', 'admin', 'super_admin'))
);

CREATE UNIQUE INDEX users_single_super_admin_idx ON users (role)
WHERE role = 'super_admin';

-- The cookie carries a random token; only its SHA-256 digest is stored.
CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    CONSTRAINT sessions_token_hash_check CHECK (octet_length(token_hash) = 32)
);

CREATE INDEX sessions_user_id_idx ON sessions (user_id);

CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);
