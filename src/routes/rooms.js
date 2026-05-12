import { Router } from 'express'
import { createHash } from 'crypto'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { authenticate, checkBan } from '../middleware/auth.js'
import { normalizeUrl } from '../services/urlNormalizer.js'

const router = Router()

// POST /api/rooms/resolve — get or create room for a URL
router.post('/resolve', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      url:         z.string().url(),
      title:       z.string().max(500).optional(),
      favicon_url: z.string().url().optional(),
    })
    const { url, title, favicon_url } = schema.parse(req.body)

    const { normalized, display, scope_type } = normalizeUrl(url)
    const url_hash = createHash('sha256').update(normalized).digest('hex')

    // Upsert room (create if new, return existing if already exists)
    const { data: room, error } = await supabase
      .from('rooms')
      .upsert(
        { url_hash, normalized_url: normalized, display_url: display, scope_type,
          title: title || null, favicon_url: favicon_url || null },
        { onConflict: 'url_hash' }
      )
      .select()
      .single()

    if (error) throw error

    // Update title/favicon if provided and different
    if (title && room.title !== title) {
      await supabase.from('rooms').update({ title, favicon_url }).eq('id', room.id)
      room.title = title
    }

    res.json({ room })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    console.error('Resolve room error:', err)
    res.status(500).json({ error: 'Failed to resolve room' })
  }
})

// GET /api/rooms/:roomId
router.get('/:roomId', authenticate, async (req, res) => {
  try {
    const { data: room } = await supabase
      .from('rooms')
      .select('*')
      .eq('id', req.params.roomId)
      .eq('is_active', true)
      .maybeSingle()

    if (!room) return res.status(404).json({ error: 'Room not found' })

    // Get active member count (last 5 min)
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString()
    const { count } = await supabase
      .from('room_presence')
      .select('*', { count: 'exact', head: true })
      .eq('room_id', req.params.roomId)
      .gte('last_seen_at', fiveMinAgo)

    res.json({ room: { ...room, active_members: count || 0 } })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get room' })
  }
})

// GET /api/rooms/:roomId/members
router.get('/:roomId/members', authenticate, async (req, res) => {
  try {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString()

    const { data, error } = await supabase
      .from('room_presence')
      .select('joined_at, last_seen_at, users:user_id(id, username, display_name, avatar_url)')
      .eq('room_id', req.params.roomId)
      .gte('last_seen_at', fiveMinAgo)
      .order('joined_at', { ascending: true })

    if (error) throw error
    res.json({ members: data })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get members' })
  }
})

// POST /api/rooms/:roomId/join
router.post('/:roomId/join', authenticate, checkBan, async (req, res) => {
  try {
    // Verify room exists
    const { data: room } = await supabase
      .from('rooms').select('id').eq('id', req.params.roomId).eq('is_active', true).maybeSingle()
    if (!room) return res.status(404).json({ error: 'Room not found' })

    const { error } = await supabase
      .from('room_presence')
      .upsert(
        { room_id: req.params.roomId, user_id: req.userId,
          joined_at: new Date().toISOString(), last_seen_at: new Date().toISOString() },
        { onConflict: 'room_id,user_id' }
      )
    if (error) throw error

    // Update peak member count
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString()
    const { count } = await supabase
      .from('room_presence').select('*', { count: 'exact', head: true })
      .eq('room_id', req.params.roomId).gte('last_seen_at', fiveMinAgo)

    if (count) {
      await supabase.from('rooms').update({ peak_member_count: count })
        .eq('id', req.params.roomId).lt('peak_member_count', count)
    }

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to join room' })
  }
})

// POST /api/rooms/:roomId/leave
router.post('/:roomId/leave', authenticate, async (req, res) => {
  try {
    await supabase
      .from('room_presence')
      .delete()
      .eq('room_id', req.params.roomId)
      .eq('user_id', req.userId)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to leave room' })
  }
})

// POST /api/rooms/:roomId/heartbeat — keep presence alive
router.post('/:roomId/heartbeat', authenticate, async (req, res) => {
  try {
    await supabase
      .from('room_presence')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('room_id', req.params.roomId)
      .eq('user_id', req.userId)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Heartbeat failed' })
  }
})

export default router
