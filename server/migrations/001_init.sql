-- Patches: a named, versioned graph of modules and cables stored as JSONB.
CREATE TABLE patches (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description text        NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  data        jsonb       NOT NULL,
  -- Non-null for built-in presets; they are read-only through the API.
  factory_key text        UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX patches_updated_at_idx ON patches (updated_at DESC);
CREATE INDEX patches_name_lower_idx ON patches (lower(name));
