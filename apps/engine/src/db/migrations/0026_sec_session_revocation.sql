-- Sessions are stateless 30-day JWTs, so a stolen token used to stay valid
-- for its whole life, even after the owner changed or reset the password.
-- A token issued (iat) before this moment is refused; password change and
-- reset move it to "now". 0 = never revoked (every existing token stays valid).
ALTER TABLE users ADD COLUMN IF NOT EXISTS sessions_valid_after bigint NOT NULL DEFAULT 0;
