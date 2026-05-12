import { Router } from 'express'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { authenticate } from '../middleware/auth.js'

const router = Router()

// GET /api/users/me
router.get('/me', authenticate, async (req, res) => {
  try {
    const { data: profile } = await supabase
      .from('users')
      .select('*')
      .eq('id', req.userId)
      .single()

    const { data: authUser } = await supabase
      .from('auth_users')
      .select('email, is_email_verified, google_id')
      .eq('id', req.authId)
      .single()

    res.json({
      ...profile,
      email: authUser?.email,
      is_email_verified: authUser?.is_email_verified,
      has_google: !!authUser?.google_id,
      has_password: true, // determined by frontend if needed
    })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get profile' })
  }
})

// PUT /api/users/me
router.put('/me', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      display_name:        z.string().min(1).max(100).optional(),
      bio:                 z.string().max(300).optional(),
      profile_visibility:  z.enum(['public', 'friends', 'private']).optional(),
    })

    const updates = schema.parse(req.body)

    const { data: updated, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', req.userId)
      .select()
      .single()

    if (error) throw error
    res.json({ user: updated })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Failed to update profile' })
  }
})

// POST /api/users/me/avatar — upload to Supabase Storage
router.post('/me/avatar', authenticate, async (req, res) => {
  try {
    const { base64, mime_type } = req.body
    if (!base64 || !mime_type) return res.status(400).json({ error: 'base64 and mime_type required' })

    const ext = mime_type.split('/')[1] || 'jpg'
    const path = `avatars/${req.userId}.${ext}`
    const buffer = Buffer.from(base64, 'base64')

    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(path, buffer, {
        contentType: mime_type,
        upsert: true,
      })

    if (uploadError) throw uploadError

    const { data: { publicUrl } } = supabase.storage
      .from('avatars')
      .getPublicUrl(path)

    await supabase.from('users').update({ avatar_url: publicUrl }).eq('id', req.userId)

    res.json({ avatar_url: publicUrl })
  } catch (err) {
    console.error('Avatar upload error:', err)
    res.status(500).json({ error: 'Avatar upload failed' })
  }
})

// GET /api/users/:username — public profile
router.get('/:username', async (req, res) => {
  try {
    const { data: user } = await supabase
      .from('users')
      .select('id, username, display_name, avatar_url, bio, profile_visibility, created_at')
      .eq('username', req.params.username)
      .neq('profile_visibility', 'private')
      .maybeSingle()

    if (!user) return res.status(404).json({ error: 'User not found' })
    res.json({ user })
  } catch (err) {
    res.status(500).json({ error: 'Failed to get user' })
  }
})

export default router
