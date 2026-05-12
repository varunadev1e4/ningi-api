import { Router } from 'express'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { authenticate } from '../middleware/auth.js'
import { normalizeUrl } from '../services/urlNormalizer.js'
import { createHash } from 'crypto'

const router = Router()

// POST /api/urls/classify — normalize a URL and return its room scope
router.post('/classify', authenticate, async (req, res) => {
  try {
    const { url } = z.object({ url: z.string().url() }).parse(req.body)

    const { normalized, display, scope_type } = normalizeUrl(url)
    const url_hash = createHash('sha256').update(normalized).digest('hex')

    // Check if room already exists
    const { data: room } = await supabase
      .from('rooms').select('id, message_count, peak_member_count')
      .eq('url_hash', url_hash).maybeSingle()

    res.json({
      normalized_url: normalized,
      display_url: display,
      scope_type,
      url_hash,
      existing_room: room || null,
    })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    if (err.message?.startsWith('Invalid URL')) return res.status(400).json({ error: err.message })
    res.status(500).json({ error: 'Failed to classify URL' })
  }
})

// POST /api/urls/merge-vote — propose or vote to merge/split rooms
router.post('/merge-vote', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      room_id_a: z.string().uuid(),
      room_id_b: z.string().uuid(),
      vote_type: z.enum(['merge', 'split']),
    })
    const { room_id_a, room_id_b, vote_type } = schema.parse(req.body)

    if (room_id_a === room_id_b) {
      return res.status(400).json({ error: 'Cannot merge/split a room with itself' })
    }

    // Check both rooms exist
    const { data: rooms } = await supabase
      .from('rooms').select('id').in('id', [room_id_a, room_id_b])
    if (rooms?.length !== 2) return res.status(404).json({ error: 'One or both rooms not found' })

    // Check for open vote already
    const { data: existing } = await supabase
      .from('url_merge_votes')
      .select('id')
      .or(`and(room_id_a.eq.${room_id_a},room_id_b.eq.${room_id_b}),and(room_id_a.eq.${room_id_b},room_id_b.eq.${room_id_a})`)
      .eq('status', 'open')
      .maybeSingle()

    if (existing) return res.status(409).json({ error: 'An open vote already exists for these rooms' })

    const { data, error } = await supabase
      .from('url_merge_votes')
      .insert({ room_id_a, room_id_b, proposed_by: req.userId, vote_type })
      .select().single()

    if (error) throw error
    res.status(201).json({ vote: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to create vote' })
  }
})

export default router
