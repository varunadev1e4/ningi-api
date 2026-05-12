import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import { z } from 'zod'
import { supabase } from '../services/supabase.js'
import { sendVerificationEmail, sendPasswordResetEmail } from '../services/email.js'
import { authLimiter } from '../middleware/rateLimit.js'
import { authenticate } from '../middleware/auth.js'

const router = Router()

// ---- Helpers ----

function generateAccessToken(userId) {
  return jwt.sign({ userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_ACCESS_EXPIRES || '15m',
  })
}

async function generateRefreshToken(authUserId) {
  const rawToken = crypto.randomBytes(64).toString('hex')
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString() // 30 days

  const { error } = await supabase.from('auth_refresh_tokens').insert({
    user_id: authUserId,
    token_hash: tokenHash,
    expires_at: expiresAt,
  })
  if (error) throw error

  return rawToken
}

function sanitizeUser(authUser, profile) {
  return {
    id: profile.id,
    username: profile.username,
    display_name: profile.display_name,
    avatar_url: profile.avatar_url,
    email: authUser.email,
    is_verified: authUser.is_email_verified,
    is_admin: profile.is_admin,
  }
}

// ---- Routes ----

// POST /api/auth/register
router.post('/register', authLimiter, async (req, res) => {
  try {
    const schema = z.object({
      email:    z.string().email(),
      password: z.string().min(8).regex(/[A-Z]/, 'Need uppercase').regex(/[0-9]/, 'Need number'),
      username: z.string().min(3).max(30).regex(/^[a-z0-9_]+$/, 'Lowercase letters, numbers, underscores only'),
      display_name: z.string().min(1).max(100).optional(),
    })

    const { email, password, username, display_name } = schema.parse(req.body)

    // Check email and username uniqueness
    const { data: existingEmail } = await supabase
      .from('auth_users').select('id').eq('email', email.toLowerCase()).maybeSingle()
    if (existingEmail) return res.status(409).json({ error: 'Email already registered' })

    const { data: existingUsername } = await supabase
      .from('users').select('id').eq('username', username).maybeSingle()
    if (existingUsername) return res.status(409).json({ error: 'Username taken' })

    const passwordHash = await bcrypt.hash(password, 12)
    const verificationToken = crypto.randomBytes(32).toString('hex')
    const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()

    // Create auth user
    const { data: authUser, error: authError } = await supabase
      .from('auth_users')
      .insert({
        email: email.toLowerCase(),
        password_hash: passwordHash,
        verification_token: verificationToken,
        verification_token_expires: verificationExpires,
      })
      .select()
      .single()

    if (authError) throw authError

    // Create profile
    const { data: profile, error: profileError } = await supabase
      .from('users')
      .insert({
        auth_id: authUser.id,
        username,
        display_name: display_name || username,
      })
      .select()
      .single()

    if (profileError) throw profileError

    // Send verification email (non-blocking)
    //sendVerificationEmail(email, verificationToken).catch(console.error)

    const accessToken = generateAccessToken(authUser.id)
    const refreshToken = await generateRefreshToken(authUser.id)

    res.status(201).json({
      user: sanitizeUser(authUser, profile),
      access_token: accessToken,
      refresh_token: refreshToken,
    })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.errors[0].message })
    }
    console.error('Register error:', err)
    res.status(500).json({ error: 'Registration failed' })
  }
})

// POST /api/auth/login
router.post('/login', authLimiter, async (req, res) => {
  try {
    const schema = z.object({
      email:    z.string().email(),
      password: z.string().min(1),
    })
    const { email, password } = schema.parse(req.body)

    const { data: authUser } = await supabase
      .from('auth_users')
      .select('*')
      .eq('email', email.toLowerCase())
      .maybeSingle()

    // Timing-safe: always hash even if user not found
    const dummyHash = '$2a$12$dummy.hash.for.timing.safety.only.xxxxxxxxxx'
    const hashToCompare = authUser?.password_hash || dummyHash
    const passwordMatch = await bcrypt.compare(password, hashToCompare)

    if (!authUser || !passwordMatch) {
      return res.status(401).json({ error: 'Invalid email or password' })
    }

    if (!authUser.password_hash) {
      return res.status(400).json({ error: 'This account uses Google Sign-In' })
    }

    const { data: profile } = await supabase
      .from('users').select('*').eq('auth_id', authUser.id).single()

    if (!profile) return res.status(404).json({ error: 'Profile not found' })

    const accessToken = generateAccessToken(authUser.id)
    const refreshToken = await generateRefreshToken(authUser.id)

    res.json({
      user: sanitizeUser(authUser, profile),
      access_token: accessToken,
      refresh_token: refreshToken,
    })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    console.error('Login error:', err)
    res.status(500).json({ error: 'Login failed' })
  }
})

// POST /api/auth/google — exchange Google ID token for Ningi tokens
router.post('/google', authLimiter, async (req, res) => {
  try {
    const schema = z.object({
      google_id:    z.string(),
      email:        z.string().email(),
      display_name: z.string().optional(),
      avatar_url:   z.string().url().optional(),
      username:     z.string().min(3).max(30).regex(/^[a-z0-9_]+$/).optional(),
    })
    const { google_id, email, display_name, avatar_url, username } = schema.parse(req.body)

    // Find or create auth user
    let { data: authUser } = await supabase
      .from('auth_users').select('*').eq('google_id', google_id).maybeSingle()

    if (!authUser) {
      // Try linking by email
      const { data: existingByEmail } = await supabase
        .from('auth_users').select('*').eq('email', email.toLowerCase()).maybeSingle()

      if (existingByEmail) {
        // Link Google to existing account
        const { data: updated } = await supabase
          .from('auth_users')
          .update({ google_id, is_email_verified: true })
          .eq('id', existingByEmail.id)
          .select().single()
        authUser = updated
      } else {
        // New user via Google
        const { data: created, error } = await supabase
          .from('auth_users')
          .insert({ email: email.toLowerCase(), google_id, is_email_verified: true })
          .select().single()
        if (error) throw error
        authUser = created
      }
    }

    // Get or create profile
    let { data: profile } = await supabase
      .from('users').select('*').eq('auth_id', authUser.id).maybeSingle()

    if (!profile) {
      // Need username for new Google users
      let finalUsername = username
      if (!finalUsername) {
        // Auto-generate from email
        const base = email.split('@')[0].replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 25)
        const suffix = Math.floor(Math.random() * 9999)
        finalUsername = `${base}_${suffix}`
      }

      const { data: created, error } = await supabase
        .from('users')
        .insert({
          auth_id: authUser.id,
          username: finalUsername,
          display_name: display_name || finalUsername,
          avatar_url: avatar_url || null,
          is_verified: true,
        })
        .select().single()
      if (error) throw error
      profile = created
    }

    const accessToken = generateAccessToken(authUser.id)
    const refreshToken = await generateRefreshToken(authUser.id)

    res.json({
      user: sanitizeUser(authUser, profile),
      access_token: accessToken,
      refresh_token: refreshToken,
    })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    console.error('Google auth error:', err)
    res.status(500).json({ error: 'Google authentication failed' })
  }
})

// POST /api/auth/refresh
router.post('/refresh', async (req, res) => {
  try {
    const { refresh_token } = req.body
    if (!refresh_token) return res.status(400).json({ error: 'refresh_token required' })

    const tokenHash = crypto.createHash('sha256').update(refresh_token).digest('hex')
    const now = new Date().toISOString()

    const { data: storedToken } = await supabase
      .from('auth_refresh_tokens')
      .select('*, auth_users!inner(id)')
      .eq('token_hash', tokenHash)
      .gt('expires_at', now)
      .maybeSingle()

    if (!storedToken) return res.status(401).json({ error: 'Invalid or expired refresh token' })

    // Rotate: delete old, issue new
    await supabase.from('auth_refresh_tokens').delete().eq('id', storedToken.id)

    const authUserId = storedToken.user_id
    const newAccessToken = generateAccessToken(authUserId)
    const newRefreshToken = await generateRefreshToken(authUserId)

    res.json({ access_token: newAccessToken, refresh_token: newRefreshToken })
  } catch (err) {
    console.error('Refresh error:', err)
    res.status(500).json({ error: 'Token refresh failed' })
  }
})

// POST /api/auth/logout
router.post('/logout', authenticate, async (req, res) => {
  try {
    const { refresh_token, all_devices } = req.body

    if (all_devices) {
      await supabase.from('auth_refresh_tokens').delete().eq('user_id', req.authId)
    } else if (refresh_token) {
      const tokenHash = crypto.createHash('sha256').update(refresh_token).digest('hex')
      await supabase.from('auth_refresh_tokens').delete().eq('token_hash', tokenHash)
    }

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Logout failed' })
  }
})

// GET /api/auth/verify-email?token=...
router.get('/verify-email', async (req, res) => {
  try {
    const { token } = req.query
    if (!token) return res.status(400).json({ error: 'Token required' })

    const now = new Date().toISOString()
    const { data: authUser, error } = await supabase
      .from('auth_users')
      .select('id')
      .eq('verification_token', token)
      .gt('verification_token_expires', now)
      .maybeSingle()

    if (!authUser) return res.status(400).json({ error: 'Invalid or expired verification link' })

    await supabase.from('auth_users').update({
      is_email_verified: true,
      verification_token: null,
      verification_token_expires: null,
    }).eq('id', authUser.id)

    await supabase.from('users').update({ is_verified: true }).eq('auth_id', authUser.id)

    res.json({ success: true, message: 'Email verified successfully' })
  } catch (err) {
    res.status(500).json({ error: 'Verification failed' })
  }
})

// POST /api/auth/forgot-password
router.post('/forgot-password', authLimiter, async (req, res) => {
  try {
    const { email } = z.object({ email: z.string().email() }).parse(req.body)

    const { data: authUser } = await supabase
      .from('auth_users').select('id, email').eq('email', email.toLowerCase()).maybeSingle()

    // Always return success (don't reveal if email exists)
    if (authUser) {
      const resetToken = crypto.randomBytes(32).toString('hex')
      const resetExpires = new Date(Date.now() + 60 * 60 * 1000).toISOString()

      await supabase.from('auth_users').update({
        reset_token: resetToken,
        reset_token_expires: resetExpires,
      }).eq('id', authUser.id)

      sendPasswordResetEmail(authUser.email, resetToken).catch(console.error)
    }

    res.json({ success: true, message: 'If that email exists, a reset link has been sent.' })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Request failed' })
  }
})

// POST /api/auth/reset-password
router.post('/reset-password', authLimiter, async (req, res) => {
  try {
    const schema = z.object({
      token:    z.string(),
      password: z.string().min(8).regex(/[A-Z]/).regex(/[0-9]/),
    })
    const { token, password } = schema.parse(req.body)

    const now = new Date().toISOString()
    const { data: authUser } = await supabase
      .from('auth_users')
      .select('id')
      .eq('reset_token', token)
      .gt('reset_token_expires', now)
      .maybeSingle()

    if (!authUser) return res.status(400).json({ error: 'Invalid or expired reset token' })

    const passwordHash = await bcrypt.hash(password, 12)

    await supabase.from('auth_users').update({
      password_hash: passwordHash,
      reset_token: null,
      reset_token_expires: null,
    }).eq('id', authUser.id)

    // Revoke all refresh tokens for security
    await supabase.from('auth_refresh_tokens').delete().eq('user_id', authUser.id)

    res.json({ success: true, message: 'Password reset successfully. Please log in again.' })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Password reset failed' })
  }
})

// POST /api/auth/change-password (authenticated)
router.post('/change-password', authenticate, async (req, res) => {
  try {
    const schema = z.object({
      current_password: z.string(),
      new_password: z.string().min(8).regex(/[A-Z]/).regex(/[0-9]/),
    })
    const { current_password, new_password } = schema.parse(req.body)

    const { data: authUser } = await supabase
      .from('auth_users').select('password_hash').eq('id', req.authId).single()

    if (!authUser?.password_hash) {
      return res.status(400).json({ error: 'Google sign-in account — no password to change' })
    }

    const isCorrect = await bcrypt.compare(current_password, authUser.password_hash)
    if (!isCorrect) return res.status(401).json({ error: 'Current password is incorrect' })

    const newHash = await bcrypt.hash(new_password, 12)
    await supabase.from('auth_users').update({ password_hash: newHash }).eq('id', req.authId)

    res.json({ success: true })
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message })
    res.status(500).json({ error: 'Password change failed' })
  }
})

export default router
