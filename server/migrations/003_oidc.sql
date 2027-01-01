-- Sign-in through Amazon Cognito (email codes, Google, later more).
--
-- One Patchwork account can be reached through several Cognito identities: Cognito treats "Google"
-- and "email code" as different users with different ids (`sub`), even for the same email address.
-- So identities get their own table and all point at one account, instead of a single column on users.
CREATE TABLE user_identities (
  sub        text        PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_identities_user_idx ON user_identities (user_id);

-- Accounts created through Cognito have no local password.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- One row per sign-in attempt in progress: what we need to finish it when the browser comes back from
-- Cognito (the PKCE secret, the nonce, where to send the user afterwards). Only a hash of `state` is
-- stored, and the row is deleted the moment it is used, so a callback link cannot be replayed.
CREATE TABLE oidc_flows (
  state_hash text        PRIMARY KEY,
  verifier   text        NOT NULL,
  nonce      text        NOT NULL,
  return_to  text        NOT NULL,
  -- The site address the person started from (e.g. https://patchwork.coxhub.com.au). The callback and the
  -- code exchange must both use it, and it must be one of our allowed addresses.
  origin     text        NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX oidc_flows_expires_idx ON oidc_flows (expires_at);
