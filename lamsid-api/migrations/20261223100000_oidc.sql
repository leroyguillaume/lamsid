-- An account created by an OpenID Connect sign-in has no password.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- Who a user is at an OpenID Connect provider. The subject never changes
-- there, unlike the email.
CREATE TABLE oidc_identities (
    issuer text NOT NULL,
    subject text NOT NULL,
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (issuer, subject),
    CONSTRAINT oidc_identities_user_id_issuer_key UNIQUE (user_id, issuer)
);

-- The sign-ins sent to the provider and not back yet: each row serves once.
-- Only the SHA-256 digest of the state is stored.
CREATE TABLE oidc_sign_ins (
    state_hash bytea PRIMARY KEY,
    nonce text NOT NULL,
    code_verifier text NOT NULL,
    expires_at timestamptz NOT NULL,
    CONSTRAINT oidc_sign_ins_state_hash_check CHECK (octet_length(state_hash) = 32)
);

CREATE INDEX oidc_sign_ins_expires_at_idx ON oidc_sign_ins (expires_at);
