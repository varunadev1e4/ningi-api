import { Router } from 'express'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { authenticate, requireAdmin } from '../middleware/auth.js'

const router = Router()

// POST /api/reports — report a user or message
router.post('/reports', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      reported_user_id: z.string().uuid().optional(),
      message_id:       z.string().uuid().optional(),
      room_id:          z.string().uuid().optional(),
      reason: z.enum(['spam', 'harassment', 'hate_speech', 'misinformation', 'other']),
      description: z.string().max(1000).optional(),
    }).refine(d => d.reported_user_id || d.message_id, {
      message: 'Must provide reported_user_id or message_id',
    })

    const body = schema.parse(req.body)

    // Prevent self-report
    if (body.reported_user_id === req.userId) {
      return res.status(400).json({ error: 'Cannot report yourself' })
    }

    // Rate limit: max 5 reports per hour per user
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count } = await supabase
      .from('reports').select('*', { count: 'exact', head: true })
      .eq('reporter_id', req.userId).gte('created_at', oneHourAgo)

    if ((count || 0) >= 5) {
      return res.status(429).json({ error: 'Too many reports. Try again later.' })
    }

    const { data, error } = await supabase
      .from('reports')
      .insert({ ...body, reporter_id: req.userId })
      .select().single()

    if (error) throw error
    res.status(201).json({ report: data, message: 'Report submitted. Our team will review it.' })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to submit report' })
  }
})

// GET /api/moderation/reports — admin only
router.get('/moderation/reports', authenticate, requireAdmin, async (req, res) => {
  try {
    const status = req.query.status || 'pending'
    const limit = Math.min(parseInt(req.query.limit) || 20, 100)

    const { data, error } = await supabase
      .from('reports')
      .select(`
        *,
        reporter:reporter_id (username, display_name),
        reported_user:reported_user_id (username, display_name),
        message:message_id (content),
        room:room_id (display_url)
      `)
      .eq('status', status)
      .order('created_at', { ascending: true })
      .limit(limit)

    if (error) throw error
    res.json({ reports: data })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get reports' })
  }
})

// PUT /api/moderation/reports/:id — action or dismiss
router.put('/moderation/reports/:id', authenticate, requireAdmin, async (req, res) => {
  try {
    const schema = z.object({
      status: z.enum(['reviewed', 'actioned', 'dismissed']),
    })
    const { status } = schema.parse(req.body)

    const { data, error } = await supabase
      .from('reports')
      .update({ status, reviewed_by: req.userId, reviewed_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select().single()

    if (error) throw error
    res.json({ report: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to update report' })
  }
})

// GET /api/rooms/:roomId/bans
router.get('/rooms/:roomId/bans', authenticate, requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('bans')
      .select('*, users:user_id(username, display_name), banned_by_user:banned_by(username)')
      .eq('room_id', req.params.roomId)
      .order('created_at', { ascending: false })

    if (error) throw error
    res.json({ bans: data })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get bans' })
  }
})

// POST /api/rooms/:roomId/bans
router.post('/rooms/:roomId/bans', authenticate, requireAdmin, async (req, res) => {
  try {
    const schema = z.object({
      user_id:    z.string().uuid(),
      reason:     z.string().max(500).optional(),
      expires_at: z.string().datetime().optional(), // null = permanent
    })
    const body = schema.parse(req.body)

    if (body.user_id === req.userId) {
      return res.status(400).json({ error: 'Cannot ban yourself' })
    }

    // Check if already banned
    const { data: existing } = await supabase
      .from('bans').select('id')
      .eq('user_id', body.user_id).eq('room_id', req.params.roomId).maybeSingle()

    if (existing) return res.status(409).json({ error: 'User is already banned from this room' })

    const { data, error } = await supabase
      .from('bans')
      .insert({ ...body, room_id: req.params.roomId, banned_by: req.userId })
      .select().single()

    if (error) throw error

    // Remove them from presence
    await supabase.from('room_presence').delete()
      .eq('room_id', req.params.roomId).eq('user_id', body.user_id)

    res.status(201).json({ ban: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to ban user' })
  }
})

// DELETE /api/rooms/:roomId/bans/:userId — unban
router.delete('/rooms/:roomId/bans/:userId', authenticate, requireAdmin, async (req, res) => {
  try {
    await supabase.from('bans')
      .delete().eq('room_id', req.params.roomId).eq('user_id', req.params.userId)

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to unban user' })
  }
})

export default router
