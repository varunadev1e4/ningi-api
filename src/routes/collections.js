import { Router } from 'express'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { authenticate } from '../middleware/auth.js'

const router = Router()

// GET /api/collections — my collections
router.get('/', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('collections')
      .select('*')
      .eq('user_id', req.userId)
      .order('updated_at', { ascending: false })

    if (error) throw error
    res.json({ collections: data })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get collections' })
  }
})

// GET /api/collections/discover — public collections
router.get('/discover', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, 50)
    const { data, error } = await supabase
      .from('collections')
      .select('*, users:user_id(username, display_name, avatar_url)')
      .eq('is_public', true)
      .order('item_count', { ascending: false })
      .limit(limit)

    if (error) throw error
    res.json({ collections: data })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get discover feed' })
  }
})

// POST /api/collections
router.post('/', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      title:       z.string().min(1).max(200),
      description: z.string().max(500).optional(),
      is_public:   z.boolean().default(false),
    })
    const body = schema.parse(req.body)

    const { data, error } = await supabase
      .from('collections')
      .insert({ ...body, user_id: req.userId })
      .select()
      .single()

    if (error) throw error
    res.status(201).json({ collection: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to create collection' })
  }
})

// PUT /api/collections/:id
router.put('/:id', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      title:           z.string().min(1).max(200).optional(),
      description:     z.string().max(500).optional(),
      is_public:       z.boolean().optional(),
      cover_image_url: z.string().url().optional(),
    })
    const updates = schema.parse(req.body)

    const { data: existing } = await supabase
      .from('collections').select('user_id').eq('id', req.params.id).maybeSingle()
    if (!existing) return res.status(404).json({ error: 'Collection not found' })
    if (existing.user_id !== req.userId) return res.status(403).json({ error: 'Not your collection' })

    const { data, error } = await supabase
      .from('collections').update(updates).eq('id', req.params.id).select().single()
    if (error) throw error
    res.json({ collection: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to update collection' })
  }
})

// DELETE /api/collections/:id
router.delete('/:id', authenticate, async (req, res) => {
  try {
    const { data: existing } = await supabase
      .from('collections').select('user_id').eq('id', req.params.id).maybeSingle()
    if (!existing) return res.status(404).json({ error: 'Collection not found' })
    if (existing.user_id !== req.userId) return res.status(403).json({ error: 'Not your collection' })

    await supabase.from('collections').delete().eq('id', req.params.id)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete collection' })
  }
})

// GET /api/collections/:id/items
router.get('/:id/items', authenticate, async (req, res) => {
  try {
    // Verify access (own or public)
    const { data: collection } = await supabase
      .from('collections').select('user_id, is_public').eq('id', req.params.id).maybeSingle()

    if (!collection) return res.status(404).json({ error: 'Collection not found' })
    if (!collection.is_public && collection.user_id !== req.userId) {
      return res.status(403).json({ error: 'Private collection' })
    }

    const { data, error } = await supabase
      .from('collection_items')
      .select('*')
      .eq('collection_id', req.params.id)
      .order('added_at', { ascending: false })

    if (error) throw error
    res.json({ items: data })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get items' })
  }
})

// POST /api/collections/:id/items
router.post('/:id/items', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      url:         z.string().url(),
      title:       z.string().max(500).optional(),
      favicon_url: z.string().url().optional(),
      note:        z.string().max(500).optional(),
      room_id:     z.string().uuid().optional(),
    })
    const item = schema.parse(req.body)

    const { data: collection } = await supabase
      .from('collections').select('user_id').eq('id', req.params.id).maybeSingle()
    if (!collection) return res.status(404).json({ error: 'Collection not found' })
    if (collection.user_id !== req.userId) return res.status(403).json({ error: 'Not your collection' })

    const { data, error } = await supabase
      .from('collection_items')
      .insert({ ...item, collection_id: req.params.id })
      .select()
      .single()

    if (error) throw error

    // Update item count
    await supabase.from('collections')
      .update({ item_count: supabase.raw?.('item_count + 1') || undefined })
      .eq('id', req.params.id)

    res.status(201).json({ item: data })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to add item' })
  }
})

// DELETE /api/collections/:id/items/:itemId
router.delete('/:id/items/:itemId', authenticate, async (req, res) => {
  try {
    const { data: collection } = await supabase
      .from('collections').select('user_id').eq('id', req.params.id).maybeSingle()
    if (!collection) return res.status(404).json({ error: 'Collection not found' })
    if (collection.user_id !== req.userId) return res.status(403).json({ error: 'Not your collection' })

    await supabase.from('collection_items')
      .delete().eq('id', req.params.itemId).eq('collection_id', req.params.id)

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove item' })
  }
})

export default router
