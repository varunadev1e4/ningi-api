import { Router } from 'express'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { authenticate } from '../middleware/auth.js'
import { messageLimiter } from '../middleware/rateLimit.js'

const router = Router()

const GROUP_MSG_SELECT = `
  id, content, reply_to_id, is_edited, is_deleted, created_at,
  sender:sender_id (id, username, display_name, avatar_url),
  reply:reply_to_id (id, content, is_deleted, sender:sender_id (username))
`

async function assertMember(groupId, userId, minRole = null) {
  const { data } = await supabase
    .from('group_members').select('role').eq('group_id', groupId).eq('user_id', userId).maybeSingle()
  if (!data) return null
  if (minRole === 'admin' && data.role !== 'admin') return null
  return data
}

// GET /api/groups — my groups
router.get('/', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('group_members')
      .select('role, joined_at, groups:group_id(id, name, description, avatar_url, member_count, updated_at)')
      .eq('user_id', req.userId)
      .order('joined_at', { ascending: false })

    if (error) throw error
    res.json({ groups: data?.map(d => ({ ...d.groups, my_role: d.role })) || [] })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get groups' })
  }
})

// POST /api/groups
router.post('/', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      name:        z.string().min(1).max(100),
      description: z.string().max(500).optional(),
      is_public:   z.boolean().default(false),
    })
    const body = schema.parse(req.body)

    const { data: group, error } = await supabase
      .from('groups')
      .insert({ ...body, created_by: req.userId, member_count: 1 })
      .select().single()
    if (error) throw error

    // Add creator as admin
    await supabase.from('group_members').insert({
      group_id: group.id, user_id: req.userId, role: 'admin',
    })

    res.status(201).json({ group: { ...group, my_role: 'admin' } })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to create group' })
  }
})

// GET /api/groups/:groupId
router.get('/:groupId', authenticate, async (req, res) => {
  try {
    const member = await assertMember(req.params.groupId, req.userId)
    if (!member) {
      // Check if public
      const { data: group } = await supabase
        .from('groups').select('*').eq('id', req.params.groupId).eq('is_public', true).maybeSingle()
      if (!group) return res.status(404).json({ error: 'Group not found or private' })
      return res.json({ group })
    }

    const { data: group } = await supabase
      .from('groups').select('*').eq('id', req.params.groupId).single()
    if (!group) return res.status(404).json({ error: 'Group not found' })

    res.json({ group: { ...group, my_role: member.role } })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get group' })
  }
})

// PUT /api/groups/:groupId
router.put('/:groupId', authenticate, async (req, res) => {
  try {
    const member = await assertMember(req.params.groupId, req.userId, 'admin')
    if (!member) return res.status(403).json({ error: 'Admin access required' })

    const schema = z.object({
      name:        z.string().min(1).max(100).optional(),
      description: z.string().max(500).optional(),
      is_public:   z.boolean().optional(),
    })
    const updates = schema.parse(req.body)

    const { data, error } = await supabase
      .from('groups').update(updates).eq('id', req.params.groupId).select().single()
    if (error) throw error
    res.json({ group: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to update group' })
  }
})

// DELETE /api/groups/:groupId
router.delete('/:groupId', authenticate, async (req, res) => {
  try {
    const member = await assertMember(req.params.groupId, req.userId, 'admin')
    if (!member) return res.status(403).json({ error: 'Admin access required' })

    await supabase.from('groups').delete().eq('id', req.params.groupId)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete group' })
  }
})

// GET /api/groups/:groupId/messages
router.get('/:groupId/messages', authenticate, async (req, res) => {
  try {
    if (!await assertMember(req.params.groupId, req.userId)) {
      return res.status(403).json({ error: 'Not a member' })
    }

    const limit = Math.min(parseInt(req.query.limit) || 50, 100)
    const before = req.query.before

    let query = supabase
      .from('group_messages')
      .select(GROUP_MSG_SELECT)
      .eq('group_id', req.params.groupId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (before) query = query.lt('created_at', before)

    const { data, error } = await query
    if (error) throw error
    res.json({ messages: (data || []).reverse(), has_more: data?.length === limit })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get messages' })
  }
})

// POST /api/groups/:groupId/messages
router.post('/:groupId/messages', authenticate, messageLimiter, async (req, res) => {
  try {
    if (!await assertMember(req.params.groupId, req.userId)) {
      return res.status(403).json({ error: 'Not a member' })
    }

    const schema = z.object({
      content:     z.string().min(1).max(2000),
      reply_to_id: z.string().uuid().optional(),
    })
    const { content, reply_to_id } = schema.parse(req.body)

    const { data: message, error } = await supabase
      .from('group_messages')
      .insert({ group_id: req.params.groupId, sender_id: req.userId, content: content.trim(), reply_to_id: reply_to_id || null })
      .select(GROUP_MSG_SELECT).single()

    if (error) throw error

    await supabase.from('groups').update({ updated_at: new Date().toISOString() }).eq('id', req.params.groupId)
    res.status(201).json({ message })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to send message' })
  }
})

// PUT /api/groups/:groupId/messages/:msgId
router.put('/:groupId/messages/:msgId', authenticate, async (req, res) => {
  try {
    const { content } = z.object({ content: z.string().min(1).max(2000) }).parse(req.body)

    const { data: msg } = await supabase
      .from('group_messages').select('sender_id').eq('id', req.params.msgId).maybeSingle()
    if (!msg) return res.status(404).json({ error: 'Message not found' })
    if (msg.sender_id !== req.userId) return res.status(403).json({ error: 'Not your message' })

    const { data, error } = await supabase
      .from('group_messages').update({ content: content.trim(), is_edited: true })
      .eq('id', req.params.msgId).select(GROUP_MSG_SELECT).single()
    if (error) throw error
    res.json({ message: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to edit message' })
  }
})

// DELETE /api/groups/:groupId/messages/:msgId
router.delete('/:groupId/messages/:msgId', authenticate, async (req, res) => {
  try {
    const { data: msg } = await supabase.from('group_messages').select('sender_id').eq('id', req.params.msgId).maybeSingle()
    if (!msg) return res.status(404).json({ error: 'Message not found' })

    const member = await assertMember(req.params.groupId, req.userId)
    const canDelete = msg.sender_id === req.userId || ['admin', 'moderator'].includes(member?.role)
    if (!canDelete) return res.status(403).json({ error: 'Not authorized' })

    await supabase.from('group_messages').update({ is_deleted: true, content: '[deleted]' }).eq('id', req.params.msgId)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete message' })
  }
})

// GET /api/groups/:groupId/members
router.get('/:groupId/members', authenticate, async (req, res) => {
  try {
    if (!await assertMember(req.params.groupId, req.userId)) {
      return res.status(403).json({ error: 'Not a member' })
    }

    const { data, error } = await supabase
      .from('group_members')
      .select('role, joined_at, users:user_id(id, username, display_name, avatar_url)')
      .eq('group_id', req.params.groupId)
      .order('joined_at', { ascending: true })

    if (error) throw error
    res.json({ members: data })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get members' })
  }
})

// POST /api/groups/:groupId/members — invite user
router.post('/:groupId/members', authenticate, async (req, res) => {
  try {
    const myMembership = await assertMember(req.params.groupId, req.userId)
    if (!myMembership || !['admin', 'moderator'].includes(myMembership.role)) {
      return res.status(403).json({ error: 'Admin or moderator required' })
    }

    const { user_id } = z.object({ user_id: z.string().uuid() }).parse(req.body)

    const { error } = await supabase.from('group_members')
      .upsert({ group_id: req.params.groupId, user_id, role: 'member' }, { onConflict: 'group_id,user_id', ignoreDuplicates: true })
    if (error) throw error

    // Update member count
    const { count } = await supabase.from('group_members').select('*', { count: 'exact', head: true }).eq('group_id', req.params.groupId)
    await supabase.from('groups').update({ member_count: count || 0 }).eq('id', req.params.groupId)

    res.json({ success: true })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to add member' })
  }
})

// PUT /api/groups/:groupId/members/:userId — change role
router.put('/:groupId/members/:userId', authenticate, async (req, res) => {
  try {
    if (!await assertMember(req.params.groupId, req.userId, 'admin')) {
      return res.status(403).json({ error: 'Admin access required' })
    }

    const { role } = z.object({ role: z.enum(['admin', 'moderator', 'member']) }).parse(req.body)
    await supabase.from('group_members').update({ role }).eq('group_id', req.params.groupId).eq('user_id', req.params.userId)
    res.json({ success: true })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to update role' })
  }
})

// DELETE /api/groups/:groupId/members/:userId — remove or leave
router.delete('/:groupId/members/:userId', authenticate, async (req, res) => {
  try {
    const isLeavingSelf = req.params.userId === req.userId
    if (!isLeavingSelf) {
      const myMembership = await assertMember(req.params.groupId, req.userId)
      if (!myMembership || !['admin', 'moderator'].includes(myMembership.role)) {
        return res.status(403).json({ error: 'Admin or moderator required' })
      }
    }

    await supabase.from('group_members')
      .delete().eq('group_id', req.params.groupId).eq('user_id', req.params.userId)

    const { count } = await supabase.from('group_members').select('*', { count: 'exact', head: true }).eq('group_id', req.params.groupId)
    await supabase.from('groups').update({ member_count: count || 0 }).eq('id', req.params.groupId)

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove member' })
  }
})

export default router
