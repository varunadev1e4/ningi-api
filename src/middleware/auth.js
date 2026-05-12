import jwt from 'jsonwebtoken'
import { supabase } from '../services/supabase.js'

/**
 * Verifies the Bearer JWT in the Authorization header.
 * Attaches req.user (profile) and req.authId (auth_users.id) to the request.
 */
export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authorization header missing or malformed' })
    }

    const token = authHeader.slice(7)
    let decoded
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET)
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({ error: 'Token expired', code: 'TOKEN_EXPIRED' })
      }
      return res.status(401).json({ error: 'Invalid token' })
    }

    // Load user profile
    const { data: user, error } = await supabase
      .from('users')
      .select('id, auth_id, username, display_name, avatar_url, is_admin, is_verified, profile_visibility')
      .eq('auth_id', decoded.userId)
      .single()

    if (error || !user) {
      return res.status(401).json({ error: 'User not found' })
    }

    req.user   = user
    req.userId = user.id        // users.id (profile ID)
    req.authId = decoded.userId // auth_users.id
    next()
  } catch (err) {
    console.error('Auth middleware error:', err)
    return res.status(500).json({ error: 'Authentication error' })
  }
}

/**
 * Requires the user to be a Ningi admin.
 * Must be used AFTER authenticate().
 */
export function requireAdmin(req, res, next) {
  if (!req.user?.is_admin) {
    return res.status(403).json({ error: 'Admin access required' })
  }
  next()
}

/**
 * Checks if the user is banned from a room (or globally).
 * Attaches req.ban if banned.
 */
export async function checkBan(req, res, next) {
  try {
    const roomId = req.params.roomId || null
    const now = new Date().toISOString()

    let query = supabase
      .from('bans')
      .select('id, reason, expires_at')
      .eq('user_id', req.userId)
      .or(`expires_at.is.null,expires_at.gt.${now}`)

    if (roomId) {
      query = query.or(`room_id.eq.${roomId},room_id.is.null`)
    } else {
      query = query.is('room_id', null)
    }

    const { data: bans } = await query.limit(1)

    if (bans && bans.length > 0) {
      return res.status(403).json({
        error: 'You are banned',
        reason: bans[0].reason,
        expires_at: bans[0].expires_at,
      })
    }

    next()
  } catch (err) {
    next() // Don't block on ban check errors
  }
}
