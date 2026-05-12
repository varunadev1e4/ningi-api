import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'

import { generalLimiter } from './middleware/rateLimit.js'

import authRoutes       from './routes/auth.js'
import usersRoutes      from './routes/users.js'
import roomsRoutes      from './routes/rooms.js'
import messagesRoutes   from './routes/messages.js'
import collectionsRoutes from './routes/collections.js'
import dmsRoutes        from './routes/dms.js'
import groupsRoutes     from './routes/groups.js'
import aiRoutes         from './routes/ai.js'
import moderationRoutes from './routes/moderation.js'
import urlsRoutes       from './routes/urls.js'

const app = express()
const PORT = process.env.PORT || 3001

// ---- Security & Middleware ----
app.use(helmet())
app.use(cors({
  origin: [
    process.env.FRONTEND_URL,           // chrome-extension://...
    'http://localhost:3000',
    'http://localhost:5173',
  ].filter(Boolean),
  credentials: true,
}))
app.use(express.json({ limit: '2mb' }))  // 2mb for base64 avatar uploads
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'))
app.use(generalLimiter)

// ---- Health Check ----
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// ---- Routes ----
app.use('/api/auth',        authRoutes)
app.use('/api/users',       usersRoutes)
app.use('/api/rooms',       roomsRoutes)

// Messages are nested under rooms: /api/rooms/:roomId/messages
app.use('/api/rooms/:roomId/messages', (req, res, next) => {
  req.params.roomId = req.params.roomId  // ensure param is passed
  next()
}, messagesRoutes)

// AI summary endpoints nested under rooms
app.use('/api/rooms/:roomId/summarize', (req, res, next) => { next() }, aiRoutes)
app.use('/api/rooms/:roomId/summary',   (req, res, next) => { next() }, aiRoutes)

app.use('/api/collections', collectionsRoutes)
app.use('/api/dms',         dmsRoutes)
app.use('/api/groups',      groupsRoutes)
app.use('/api',             moderationRoutes)  // /api/reports, /api/moderation/*, /api/rooms/:id/bans
app.use('/api/urls',        urlsRoutes)

// ---- 404 Handler ----
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found` })
})

// ---- Global Error Handler ----
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err)
  res.status(500).json({
    error: process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err.message,
  })
})

// ---- Start ----
app.listen(PORT, () => {
  console.log(`
  ☁️  Ningi API running
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  🌐  http://localhost:${PORT}
  🏥  http://localhost:${PORT}/health
  📦  NODE_ENV: ${process.env.NODE_ENV || 'development'}
  `)
})

export default app
