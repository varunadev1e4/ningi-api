import { Router } from 'express'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { authenticate, checkBan } from '../middleware/auth.js'
import { messageLimiter } from '../middleware/rateLimit.js'

const router = Router({ mergeParams: true })

const MSG_SELECT = `
  id, content, reply_to_id, is_edited, is_deleted, created_at, updated_at,
  users:user_id (id, username, display_name, avatar_url),
  reply:reply_to_id (
    id, content, is_deleted,
    users:user_id (username, display_name, avatar_url)
  ),
  message_reactions (emoji, user_id)
`

// GET /api/rooms/:roomId/messages
// Query params: limit (default 50), before (cursor ISO timestamp)
router.get('/', authenticate, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100)
    const before = req.query.before // ISO timestamp cursor

    let query = supabase
      .from('messages')
      .select(MSG_SELECT)
      .eq('room_id', req.params.roomId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (before) {
      query = query.lt('created_at', before)
    }

    const { data, error } = await query
    if (error) throw error

    // Return oldest first for display
    const messages = (data || []).reverse()
    const hasMore = data?.length === limit
    const nextCursor = hasMore ? messages[0]?.created_at : null

    res.json({ messages, has_more: hasMore, next_cursor: nextCursor })
  } catch (err) {
    console.error('Get messages error:', err)
    res.status(500).json({ error: 'Failed to get messages' })
  }
})

// POST /api/rooms/:roomId/messages
router.post('/', authenticate, checkBan, messageLimiter, async (req, res) => {
  try {
    const schema = z.object({
      content:     z.string().min(1).max(2000),
      reply_to_id: z.string().uuid().optional(),
    })
    const { content, reply_to_id } = schema.parse(req.body)

    // Verify room exists and is active
    const { data: room } = await supabase
      .from('rooms').select('id').eq('id', req.params.roomId).eq('is_active', true).maybeSingle()
    if (!room) return res.status(404).json({ error: 'Room not found' })

    // Verify reply target exists if provided
    if (reply_to_id) {
      const { data: replyMsg } = await supabase
        .from('messages').select('id').eq('id', reply_to_id).eq('room_id', req.params.roomId).maybeSingle()
      if (!replyMsg) return res.status(400).json({ error: 'Reply target not found in this room' })
    }

    const { data: message, error } = await supabase
      .from('messages')
      .insert({
        room_id: req.params.roomId,
        user_id: req.userId,
        content: content.trim(),
        reply_to_id: reply_to_id || null,
      })
      .select(MSG_SELECT)
      .single()

    if (error) throw error

    // Increment room message count
    await supabase.rpc('increment_message_count', { room_id: req.params.roomId }).catch(() => {
      // Fallback if RPC not created
      supabase.from('rooms')
        .update({ message_count: supabase.raw('message_count + 1') })
        .eq('id', req.params.roomId)
    })

    res.status(201).json({ message })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    console.error('Send message error:', err)
    res.status(500).json({ error: 'Failed to send message' })
  }
})

// PUT /api/rooms/:roomId/messages/:messageId
router.put('/:messageId', authenticate, async (req, res) => {
  try {
    const schema = z.object({ content: z.string().min(1).max(2000) })
    const { content } = schema.parse(req.body)

    // Verify ownership
    const { data: msg } = await supabase
      .from('messages').select('user_id, room_id').eq('id', req.params.messageId).maybeSingle()

    if (!msg) return res.status(404).json({ error: 'Message not found' })
    if (msg.user_id !== req.userId) return res.status(403).json({ error: 'Not your message' })
    if (msg.room_id !== req.params.roomId) return res.status(400).json({ error: 'Room mismatch' })

    const { data: updated, error } = await supabase
      .from('messages')
      .update({ content: content.trim(), is_edited: true })
      .eq('id', req.params.messageId)
      .select(MSG_SELECT)
      .single()

    if (error) throw error
    res.json({ message: updated })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to edit message' })
  }
})

// DELETE /api/rooms/:roomId/messages/:messageId
router.delete('/:messageId', authenticate, async (req, res) => {
  try {
    const { data: msg } = await supabase
      .from('messages').select('user_id, room_id').eq('id', req.params.messageId).maybeSingle()

    if (!msg) return res.status(404).json({ error: 'Message not found' })

    const isOwner = msg.user_id === req.userId
    const isAdmin = req.user.is_admin

    if (!isOwner && !isAdmin) return res.status(403).json({ error: 'Not authorized to delete this message' })

    const { error } = await supabase
      .from('messages')
      .update({ is_deleted: true, deleted_at: new Date().toISOString(), content: '[deleted]' })
      .eq('id', req.params.messageId)

    if (error) throw error
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete message' })
  }
})

// POST /api/rooms/:roomId/messages/:messageId/react
router.post('/:messageId/react', authenticate, async (req, res) => {
  try {
    const schema = z.object({ emoji: z.string().min(1).max(10) })
    const { emoji } = schema.parse(req.body)

    const { error } = await supabase
      .from('message_reactions')
      .upsert(
        { message_id: req.params.messageId, user_id: req.userId, emoji },
        { onConflict: 'message_id,user_id,emoji', ignoreDuplicates: true }
      )

    if (error) throw error
    res.json({ success: true })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to add reaction' })
  }
})

// DELETE /api/rooms/:roomId/messages/:messageId/react/:emoji
router.delete('/:messageId/react/:emoji', authenticate, async (req, res) => {
  try {
    await supabase
      .from('message_reactions')
      .delete()
      .eq('message_id', req.params.messageId)
      .eq('user_id', req.userId)
      .eq('emoji', decodeURIComponent(req.params.emoji))

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove reaction' })
  }
})

export default router
