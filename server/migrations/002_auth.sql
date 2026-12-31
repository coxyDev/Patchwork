-- Accounts, sessions, and patch ownership.
CREATE TABLE users (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text        NOT NULL CHECK (char_length(email) <= 254),
  password_hash text        NOT NULL,
  display_name  text        NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 50),
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- Emails are unique ignoring case; the app also lower-cases on the way in.
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- Server-side sessions. Only a SHA-256 of the cookie token is stored, so a leaked
-- database dump cannot be replayed as live sessions.
CREATE TABLE sessions (
  token_hash   text        PRIMARY KEY,
  user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- Factory presets keep user_id NULL. Patches saved before accounts existed also
-- have NULL and simply stop being visible (they are not deleted).
ALTER TABLE patches ADD COLUMN user_id uuid REFERENCES users (id) ON DELETE CASCADE;
CREATE INDEX patches_user_idx ON patches (user_id, updated_at DESC);
