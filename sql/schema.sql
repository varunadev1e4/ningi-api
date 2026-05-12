-- ============================================================
-- NINGI DATABASE SCHEMA
-- Run this in: Supabase Dashboard → SQL Editor → New Query
-- ============================================================

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- AUTH TABLES (replaces your existing auth DB)
-- ============================================================

CREATE TABLE IF NOT EXISTS auth_users (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email        VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT,                          -- NULL for Google-only users
  google_id    VARCHAR(255) UNIQUE,
  is_email_verified BOOLEAN DEFAULT FALSE,
  verification_token VARCHAR(255),
  verification_token_expires TIMESTAMPTZ,
  reset_token  VARCHAR(255),
  reset_token_expires TIMESTAMPTZ,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_refresh_tokens (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  token_hash   VARCHAR(64) NOT NULL UNIQUE,   -- SHA-256 of the actual token
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- USER PROFILES
-- ============================================================

CREATE TABLE IF NOT EXISTS users (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_id             UUID UNIQUE NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  username            VARCHAR(30) UNIQUE NOT NULL,
  display_name        VARCHAR(100),
  avatar_url          TEXT,
  bio                 TEXT,
  profile_visibility  VARCHAR(20) DEFAULT 'public'
                        CHECK (profile_visibility IN ('public', 'friends', 'private')),
  is_verified         BOOLEAN DEFAULT FALSE,
  is_admin            BOOLEAN DEFAULT FALSE,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- URL CLASSIFICATION REGISTRY
-- ============================================================

CREATE TABLE IF NOT EXISTS url_classifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host        VARCHAR(500) NOT NULL,
  scope_type  VARCHAR(20) NOT NULL CHECK (scope_type IN ('domain', 'subdomain', 'path')),
  path_prefix TEXT,
  notes       TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(host, COALESCE(path_prefix, ''))
);

-- Seed common sites
INSERT INTO url_classifications (host, scope_type, notes) VALUES
  ('twitter.com',      'path',      'Each Twitter profile/thread is its own room'),
  ('x.com',            'path',      'Same as Twitter'),
  ('reddit.com',       'path',      'Subreddit-level rooms'),
  ('github.com',       'path',      'Repo-level rooms'),
  ('youtube.com',      'path',      'Per-video rooms'),
  ('wikipedia.org',    'path',      'Per-article rooms'),
  ('medium.com',       'path',      'Per-article rooms'),
  ('notion.so',        'subdomain', 'Per-workspace rooms'),
  ('docs.google.com',  'path',      'Per-document rooms')
ON CONFLICT DO NOTHING;

-- ============================================================
-- ROOMS (one per normalized URL)
-- ============================================================

CREATE TABLE IF NOT EXISTS rooms (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  url_hash          VARCHAR(64) UNIQUE NOT NULL,   -- SHA-256 of normalized URL
  normalized_url    TEXT NOT NULL,
  display_url       TEXT NOT NULL,
  title             TEXT,
  favicon_url       TEXT,
  scope_type        VARCHAR(20) NOT NULL CHECK (scope_type IN ('domain', 'subdomain', 'path')),
  message_count     INTEGER DEFAULT 0,
  peak_member_count INTEGER DEFAULT 0,
  is_active         BOOLEAN DEFAULT TRUE,
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  updated_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- ROOM PRESENCE (who is currently in a room)
-- ============================================================

CREATE TABLE IF NOT EXISTS room_presence (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id      UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at    TIMESTAMPTZ DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(room_id, user_id)
);

-- ============================================================
-- MESSAGES
-- ============================================================

CREATE TABLE IF NOT EXISTS messages (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id      UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  content      TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
  reply_to_id  UUID REFERENCES messages(id) ON DELETE SET NULL,
  is_edited    BOOLEAN DEFAULT FALSE,
  is_deleted   BOOLEAN DEFAULT FALSE,
  deleted_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- MESSAGE REACTIONS
-- ============================================================

CREATE TABLE IF NOT EXISTS message_reactions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      VARCHAR(10) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(message_id, user_id, emoji)
);

-- ============================================================
-- COLLECTIONS
-- ============================================================

CREATE TABLE IF NOT EXISTS collections (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           VARCHAR(200) NOT NULL,
  description     TEXT,
  cover_image_url TEXT,
  is_public       BOOLEAN DEFAULT FALSE,
  item_count      INTEGER DEFAULT 0,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collection_items (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  room_id       UUID REFERENCES rooms(id) ON DELETE SET NULL,
  url           TEXT NOT NULL,
  title         TEXT,
  favicon_url   TEXT,
  note          TEXT,
  added_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- DIRECT MESSAGES
-- ============================================================

CREATE TABLE IF NOT EXISTS dm_conversations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dm_participants (
  conversation_id UUID NOT NULL REFERENCES dm_conversations(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at    TIMESTAMPTZ,
  PRIMARY KEY(conversation_id, user_id)
);

CREATE TABLE IF NOT EXISTS dm_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES dm_conversations(id) ON DELETE CASCADE,
  sender_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  content         TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
  reply_to_id     UUID REFERENCES dm_messages(id) ON DELETE SET NULL,
  is_edited       BOOLEAN DEFAULT FALSE,
  is_deleted      BOOLEAN DEFAULT FALSE,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- GROUPS
-- ============================================================

CREATE TABLE IF NOT EXISTS groups (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         VARCHAR(100) NOT NULL,
  description  TEXT,
  avatar_url   TEXT,
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  is_public    BOOLEAN DEFAULT FALSE,
  member_count INTEGER DEFAULT 0,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id  UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      VARCHAR(20) DEFAULT 'member' CHECK (role IN ('admin', 'moderator', 'member')),
  joined_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY(group_id, user_id)
);

CREATE TABLE IF NOT EXISTS group_messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  sender_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  content     TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
  reply_to_id UUID REFERENCES group_messages(id) ON DELETE SET NULL,
  is_edited   BOOLEAN DEFAULT FALSE,
  is_deleted  BOOLEAN DEFAULT FALSE,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- AI SUMMARIES
-- ============================================================

CREATE TABLE IF NOT EXISTS room_summaries (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id                  UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  content                  TEXT NOT NULL,
  message_count_at_summary INTEGER,
  model_used               VARCHAR(50),
  created_at               TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- MODERATION
-- ============================================================

CREATE TABLE IF NOT EXISTS reports (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  message_id       UUID REFERENCES messages(id) ON DELETE SET NULL,
  room_id          UUID REFERENCES rooms(id) ON DELETE SET NULL,
  reason           VARCHAR(50) NOT NULL
                     CHECK (reason IN ('spam','harassment','hate_speech','misinformation','other')),
  description      TEXT,
  status           VARCHAR(20) DEFAULT 'pending'
                     CHECK (status IN ('pending','reviewed','actioned','dismissed')),
  reviewed_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bans (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id    UUID REFERENCES rooms(id) ON DELETE CASCADE,  -- NULL = global ban
  banned_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  reason     TEXT,
  expires_at TIMESTAMPTZ,                                  -- NULL = permanent
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- URL MERGE VOTES
-- ============================================================

CREATE TABLE IF NOT EXISTS url_merge_votes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id_a   UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  room_id_b   UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  proposed_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vote_type   VARCHAR(10) NOT NULL CHECK (vote_type IN ('merge', 'split')),
  status      VARCHAR(20) DEFAULT 'open' CHECK (status IN ('open','approved','rejected')),
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- INDEXES (performance)
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_messages_room_created   ON messages(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_user_id        ON messages(user_id);
CREATE INDEX IF NOT EXISTS idx_room_presence_room_id   ON room_presence(room_id);
CREATE INDEX IF NOT EXISTS idx_room_presence_user_id   ON room_presence(user_id);
CREATE INDEX IF NOT EXISTS idx_room_presence_last_seen ON room_presence(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_collections_user_id     ON collections(user_id);
CREATE INDEX IF NOT EXISTS idx_collection_items_coll   ON collection_items(collection_id);
CREATE INDEX IF NOT EXISTS idx_dm_participants_user    ON dm_participants(user_id);
CREATE INDEX IF NOT EXISTS idx_dm_messages_conv        ON dm_messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_group_members_user      ON group_members(user_id);
CREATE INDEX IF NOT EXISTS idx_group_messages_group    ON group_messages(group_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_reactions_msg   ON message_reactions(message_id);
CREATE INDEX IF NOT EXISTS idx_rooms_url_hash          ON rooms(url_hash);
CREATE INDEX IF NOT EXISTS idx_bans_user_room          ON bans(user_id, room_id);
CREATE INDEX IF NOT EXISTS idx_reports_status          ON reports(status);
CREATE INDEX IF NOT EXISTS idx_auth_users_email        ON auth_users(email);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_hash        ON auth_refresh_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user        ON auth_refresh_tokens(user_id);

-- ============================================================
-- AUTO-UPDATE updated_at TRIGGER
-- ============================================================

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['auth_users','users','rooms','messages','collections','groups','dm_conversations']
  LOOP
    EXECUTE format('
      DROP TRIGGER IF EXISTS trg_updated_at ON %I;
      CREATE TRIGGER trg_updated_at BEFORE UPDATE ON %I
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
    ', tbl, tbl);
  END LOOP;
END;
$$;

-- ============================================================
-- ROW LEVEL SECURITY
-- ============================================================
-- The Express server uses SERVICE ROLE KEY which bypasses RLS.
-- These policies protect data when accessed with the ANON KEY
-- (e.g. direct Supabase Realtime subscriptions from the extension).

ALTER TABLE auth_users           ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_refresh_tokens  ENABLE ROW LEVEL SECURITY;
ALTER TABLE users                ENABLE ROW LEVEL SECURITY;
ALTER TABLE rooms                ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_presence        ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages             ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_reactions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE collections          ENABLE ROW LEVEL SECURITY;
ALTER TABLE collection_items     ENABLE ROW LEVEL SECURITY;
ALTER TABLE dm_conversations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE dm_participants      ENABLE ROW LEVEL SECURITY;
ALTER TABLE dm_messages          ENABLE ROW LEVEL SECURITY;
ALTER TABLE groups               ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_members        ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_messages       ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_summaries       ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports              ENABLE ROW LEVEL SECURITY;
ALTER TABLE bans                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE url_merge_votes      ENABLE ROW LEVEL SECURITY;

-- Auth tables: NO public access ever
CREATE POLICY "no_public_access" ON auth_users FOR ALL USING (false);
CREATE POLICY "no_public_access" ON auth_refresh_tokens FOR ALL USING (false);

-- Public read policies (for Realtime subscriptions with anon key)
CREATE POLICY "public_rooms_read"     ON rooms             FOR SELECT USING (is_active = true);
CREATE POLICY "public_messages_read"  ON messages          FOR SELECT USING (is_deleted = false);
CREATE POLICY "public_reactions_read" ON message_reactions FOR SELECT USING (true);
CREATE POLICY "public_presence_read"  ON room_presence     FOR SELECT USING (true);
CREATE POLICY "public_users_read"     ON users             FOR SELECT USING (profile_visibility = 'public');
CREATE POLICY "public_summaries_read" ON room_summaries    FOR SELECT USING (true);

-- Everything else blocks anon (Express uses service role)
CREATE POLICY "block_anon" ON collections      FOR ALL USING (false);
CREATE POLICY "block_anon" ON collection_items FOR ALL USING (false);
CREATE POLICY "block_anon" ON dm_conversations FOR ALL USING (false);
CREATE POLICY "block_anon" ON dm_participants  FOR ALL USING (false);
CREATE POLICY "block_anon" ON dm_messages      FOR ALL USING (false);
CREATE POLICY "block_anon" ON groups           FOR ALL USING (false);
CREATE POLICY "block_anon" ON group_members    FOR ALL USING (false);
CREATE POLICY "block_anon" ON group_messages   FOR ALL USING (false);
CREATE POLICY "block_anon" ON reports          FOR ALL USING (false);
CREATE POLICY "block_anon" ON bans             FOR ALL USING (false);
CREATE POLICY "block_anon" ON url_merge_votes  FOR ALL USING (false);

-- ============================================================
-- ENABLE REALTIME on tables the extension subscribes to
-- ============================================================
-- Run this separately if the above doesn't auto-enable it:
-- ALTER PUBLICATION supabase_realtime ADD TABLE messages;
-- ALTER PUBLICATION supabase_realtime ADD TABLE message_reactions;
-- ALTER PUBLICATION supabase_realtime ADD TABLE room_presence;
-- ALTER PUBLICATION supabase_realtime ADD TABLE dm_messages;
-- ALTER PUBLICATION supabase_realtime ADD TABLE group_messages;
