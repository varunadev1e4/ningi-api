import rateLimit from 'express-rate-limit'

const isDev = process.env.NODE_ENV !== 'production'

// General API rate limit
export const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: isDev ? 10000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
})

// Stricter limit for auth endpoints
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 10000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many auth attempts, please try again in 15 minutes.' },
  skipSuccessfulRequests: true,
})

// Message sending limit (anti-spam)
export const messageLimiter = rateLimit({
  windowMs: 60 * 1000,    // 1 minute
  max: isDev ? 10000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Sending too fast, slow down a bit.' },
})

// AI summarization limit (cost control)
export const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: isDev ? 1000 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Summarization limit reached. Try again in an hour.' },
})
