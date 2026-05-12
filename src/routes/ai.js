import { Router } from 'express'
import { supabase } from '../services/supabase.js'
import { authenticate } from '../middleware/auth.js'
import { aiLimiter } from '../middleware/rateLimit.js'
import { summarizeRoom } from '../services/ai.js'

const router = Router({ mergeParams: true })

// POST /api/rooms/:roomId/summarize
router.post('/', authenticate, aiLimiter, async (req, res) => {
  try {
    // Get room info
    const { data: room } = await supabase
      .from('rooms').select('id, display_url, message_count').eq('id', req.params.roomId).eq('is_active', true).maybeSingle()
    if (!room) return res.status(404).json({ error: 'Room not found' })

    if (room.message_count < 5) {
      return res.status(400).json({ error: 'Need at least 5 messages to summarize' })
    }

    // Get last 100 non-deleted messages for summary
    const { data: messages, error } = await supabase
      .from('messages')
      .select('content, created_at, users:user_id(username)')
      .eq('room_id', req.params.roomId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(100)

    if (error) throw error
    if (!messages?.length) return res.status(400).json({ error: 'No messages to summarize' })

    const ordered = messages.reverse()
    const summaryText = await summarizeRoom(ordered, room.display_url)

    // Save summary
    const { data: summary, error: saveError } = await supabase
      .from('room_summaries')
      .insert({
        room_id: req.params.roomId,
        content: summaryText,
        message_count_at_summary: ordered.length,
        model_used: 'claude-haiku-4-5',
      })
      .select()
      .single()

    if (saveError) throw saveError
    res.json({ summary })
  } catch (err) {
    console.error('Summarize error:', err)
    if (err.message?.includes('API')) {
      return res.status(503).json({ error: 'AI service temporarily unavailable' })
    }
    res.status(500).json({ error: 'Failed to generate summary' })
  }
})

// GET /api/rooms/:roomId/summary — get latest cached summary
router.get('/', authenticate, async (req, res) => {
  try {
    const { data: summary } = await supabase
      .from('room_summaries')
      .select('*')
      .eq('room_id', req.params.roomId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!summary) return res.status(404).json({ error: 'No summary yet for this room' })
    res.json({ summary })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get summary' })
  }
})

export default router
