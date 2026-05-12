import { Router } from 'express'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { authenticate } from '../middleware/auth.js'
import { messageLimiter } from '../middleware/rateLimit.js'

const router = Router()

const DM_MSG_SELECT = `
  id, content, reply_to_id, is_edited, is_deleted, created_at,
  sender:sender_id (id, username, display_name, avatar_url),
  reply:reply_to_id (
    id, content, is_deleted,
    sender:sender_id (username, display_name)
  )
`

// GET /api/dms — my conversations with unread counts
router.get('/', authenticate, async (req, res) => {
  try {
    // Get conversations where I'm a participant
    const { data: myConvs } = await supabase
      .from('dm_participants')
      .select('conversation_id, last_read_at')
      .eq('user_id', req.userId)

    if (!myConvs?.length) return res.json({ conversations: [] })

    const convIds = myConvs.map(c => c.conversation_id)

    // Get other participants for each conversation
    const { data: allParticipants } = await supabase
      .from('dm_participants')
      .select('conversation_id, users:user_id(id, username, display_name, avatar_url)')
      .in('conversation_id', convIds)
      .neq('user_id', req.userId)

    // Get latest message + updated_at for each conversation
    const { data: convDetails } = await supabase
      .from('dm_conversations')
      .select('id, updated_at')
      .in('id', convIds)
      .order('updated_at', { ascending: false })

    // Merge data
    const conversations = convDetails?.map(conv => {
      const myData = myConvs.find(c => c.conversation_id === conv.id)
      const otherUser = allParticipants?.find(p => p.conversation_id === conv.id)?.users
      return {
        id: conv.id,
        updated_at: conv.updated_at,
        other_user: otherUser,
        last_read_at: myData?.last_read_at,
      }
    }) || []

    res.json({ conversations })
  } catch (err) {
    console.error('Get DMs error:', err)
    res.status(500).json({ error: 'Failed to get conversations' })
  }
})

// POST /api/dms — start or get DM with a user
router.post('/', authenticate, async (req, res) => {
  try {
    const schema = z.object({ user_id: z.string().uuid() })
    const { user_id: otherUserId } = schema.parse(req.body)

    if (otherUserId === req.userId) {
      return res.status(400).json({ error: 'Cannot DM yourself' })
    }

    // Check if conversation already exists between these two users
    const { data: existing } = await supabase.rpc('find_dm_conversation', {
      user_a: req.userId,
      user_b: otherUserId,
    })

    if (existing && existing.length > 0) {
      return res.json({ conversation: { id: existing[0].id }, is_new: false })
    }

    // Create new conversation
    const { data: conv, error: convError } = await supabase
      .from('dm_conversations').insert({}).select().single()
    if (convError) throw convError

    // Add both participants
    await supabase.from('dm_participants').insert([
      { conversation_id: conv.id, user_id: req.userId },
      { conversation_id: conv.id, user_id: otherUserId },
    ])

    res.status(201).json({ conversation: { id: conv.id }, is_new: true })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to create conversation' })
  }
})

// GET /api/dms/:convId/messages
router.get('/:convId/messages', authenticate, async (req, res) => {
  try {
    // Verify I'm a participant
    const { data: participant } = await supabase
      .from('dm_participants')
      .select('conversation_id')
      .eq('conversation_id', req.params.convId)
      .eq('user_id', req.userId)
      .maybeSingle()

    if (!participant) return res.status(403).json({ error: 'Not a participant' })

    const limit = Math.min(parseInt(req.query.limit) || 50, 100)
    const before = req.query.before

    let query = supabase
      .from('dm_messages')
      .select(DM_MSG_SELECT)
      .eq('conversation_id', req.params.convId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (before) query = query.lt('created_at', before)

    const { data, error } = await query
    if (error) throw error

    const messages = (data || []).reverse()
    res.json({ messages, has_more: data?.length === limit })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get messages' })
  }
})

// POST /api/dms/:convId/messages
router.post('/:convId/messages', authenticate, messageLimiter, async (req, res) => {
  try {
    const schema = z.object({
      content:     z.string().min(1).max(2000),
      reply_to_id: z.string().uuid().optional(),
    })
    const { content, reply_to_id } = schema.parse(req.body)

    // Verify participant
    const { data: participant } = await supabase
      .from('dm_participants')
      .select('conversation_id')
      .eq('conversation_id', req.params.convId)
      .eq('user_id', req.userId)
      .maybeSingle()
    if (!participant) return res.status(403).json({ error: 'Not a participant' })

    const { data: message, error } = await supabase
      .from('dm_messages')
      .insert({
        conversation_id: req.params.convId,
        sender_id: req.userId,
        content: content.trim(),
        reply_to_id: reply_to_id || null,
      })
      .select(DM_MSG_SELECT)
      .single()

    if (error) throw error

    // Update conversation updated_at
    await supabase.from('dm_conversations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', req.params.convId)

    res.status(201).json({ message })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to send message' })
  }
})

// PUT /api/dms/:convId/messages/:msgId
router.put('/:convId/messages/:msgId', authenticate, async (req, res) => {
  try {
    const { content } = z.object({ content: z.string().min(1).max(2000) }).parse(req.body)

    const { data: msg } = await supabase
      .from('dm_messages').select('sender_id').eq('id', req.params.msgId).maybeSingle()
    if (!msg) return res.status(404).json({ error: 'Message not found' })
    if (msg.sender_id !== req.userId) return res.status(403).json({ error: 'Not your message' })

    const { data, error } = await supabase
      .from('dm_messages')
      .update({ content: content.trim(), is_edited: true })
      .eq('id', req.params.msgId)
      .select(DM_MSG_SELECT)
      .single()

    if (error) throw error
    res.json({ message: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to edit message' })
  }
})

// DELETE /api/dms/:convId/messages/:msgId
router.delete('/:convId/messages/:msgId', authenticate, async (req, res) => {
  try {
    const { data: msg } = await supabase
      .from('dm_messages').select('sender_id').eq('id', req.params.msgId).maybeSingle()
    if (!msg) return res.status(404).json({ error: 'Message not found' })
    if (msg.sender_id !== req.userId) return res.status(403).json({ error: 'Not your message' })

    await supabase.from('dm_messages')
      .update({ is_deleted: true, content: '[deleted]' })
      .eq('id', req.params.msgId)

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete message' })
  }
})

// POST /api/dms/:convId/read — mark as read
router.post('/:convId/read', authenticate, async (req, res) => {
  try {
    await supabase.from('dm_participants')
      .update({ last_read_at: new Date().toISOString() })
      .eq('conversation_id', req.params.convId)
      .eq('user_id', req.userId)

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to mark as read' })
  }
})

export default router
