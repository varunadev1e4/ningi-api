-- ============================================================
-- NINGI — Supabase RPC Functions
-- Run this in: Supabase Dashboard → SQL Editor → New Query
-- Run AFTER schema.sql
-- ============================================================

-- Find existing DM conversation between two users
-- Used in POST /api/dms to avoid duplicate conversations
CREATE OR REPLACE FUNCTION find_dm_conversation(user_a UUID, user_b UUID)
RETURNS TABLE(id UUID) AS $$
  SELECT dc.id
  FROM dm_conversations dc
  WHERE (
    SELECT COUNT(DISTINCT dp.user_id)
    FROM dm_participants dp
    WHERE dp.conversation_id = dc.id
      AND dp.user_id IN (user_a, user_b)
  ) = 2
  AND (
    SELECT COUNT(*)
    FROM dm_participants dp
    WHERE dp.conversation_id = dc.id
  ) = 2
  LIMIT 1;
$$ LANGUAGE sql STABLE;

-- Increment room message count atomically
CREATE OR REPLACE FUNCTION increment_message_count(room_id UUID)
RETURNS void AS $$
  UPDATE rooms SET message_count = message_count + 1 WHERE id = room_id;
$$ LANGUAGE sql;

-- Clean up stale presence (run periodically via cron or edge function)
-- Users not seen in 10 minutes are removed from presence
CREATE OR REPLACE FUNCTION cleanup_stale_presence()
RETURNS integer AS $$
DECLARE
  deleted_count integer;
BEGIN
  DELETE FROM room_presence
  WHERE last_seen_at < NOW() - INTERVAL '10 minutes';
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- ENABLE REALTIME PUBLICATION
-- Supabase Realtime requires tables to be added to the publication
-- ============================================================

-- Check if already added, add if not
DO $$
BEGIN
  -- Add tables to realtime publication
  ALTER PUBLICATION supabase_realtime ADD TABLE messages;
  ALTER PUBLICATION supabase_realtime ADD TABLE message_reactions;
  ALTER PUBLICATION supabase_realtime ADD TABLE room_presence;
  ALTER PUBLICATION supabase_realtime ADD TABLE dm_messages;
  ALTER PUBLICATION supabase_realtime ADD TABLE group_messages;
EXCEPTION
  WHEN duplicate_object THEN NULL;  -- Already added, ignore
  WHEN others THEN NULL;
END;
$$;
