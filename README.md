# ☁️ Ningi API — Backend Setup Guide

Complete step-by-step guide to get Ningi's backend running from zero.
**Zero cost** — uses Supabase free tier + Render free tier.

---

## What You're Building

```
Chrome Extension  ──REST──▶  Express API (Render)  ──▶  Supabase PostgreSQL
Chrome Extension  ──WSS───▶  Supabase Realtime (direct)
Express API       ──────────▶  Claude Haiku (AI summaries, on-demand)
```

---

## Prerequisites

- Node.js 18+ installed
- Git installed
- A Gmail account (for email)
- Accounts needed: Supabase, Render, Anthropic (all free)

---

## STEP 1 — Create Supabase Project

1. Go to **[supabase.com](https://supabase.com)** → Sign up (free)
2. Click **New Project**
3. Fill in:
   - **Name**: `ningi`
   - **Database Password**: Generate a strong one, **save it**
   - **Region**: Pick the closest to you (e.g. Singapore for India)
4. Wait ~2 minutes for the project to spin up

### 1a. Copy Your API Keys

Go to: **Project Settings → API**

Copy these three values into a notepad:

```
SUPABASE_URL            → https://xxxxxxxxxxxx.supabase.co
SUPABASE_ANON_KEY       → eyJhbGci... (long key)
SUPABASE_SERVICE_ROLE_KEY → eyJhbGci... (different long key)
```

⚠️ **NEVER put SERVICE_ROLE_KEY in your Chrome extension.** Server-only.

---

## STEP 2 — Run the Database Schema

1. In Supabase Dashboard → **SQL Editor** → **New Query**
2. Copy the contents of `sql/schema.sql`
3. Paste it in and click **Run** (green button)
4. You should see "Success. No rows returned."
5. Create another **New Query**
6. Copy the contents of `sql/functions.sql`
7. Paste and **Run**

✅ Check: Go to **Table Editor** — you should see 18+ tables listed.

### 2a. Enable Realtime (important!)

1. Go to: **Database → Replication**
2. Under **"Supabase Realtime"**, make sure these tables have the toggle ON:
   - `messages`
   - `message_reactions`
   - `room_presence`
   - `dm_messages`
   - `group_messages`

---

## STEP 3 — Create Supabase Storage Bucket

1. Go to: **Storage** in left sidebar
2. Click **New Bucket**
3. Name it: `avatars`
4. Check **Public bucket** ✓
5. Click **Create bucket**

---

## STEP 4 — Set Up the Express API Locally

### 4a. Clone and install

```bash
# In your terminal:
cd ningi-api
npm install
```

### 4b. Create your .env file

```bash
cp .env.example .env
```

Open `.env` in your editor and fill in:

```env
# From Step 1a:
SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
SUPABASE_ANON_KEY=eyJhbGci...
SUPABASE_SERVICE_ROLE_KEY=eyJhbGci...

# Generate a secure JWT secret:
# Run: node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
JWT_SECRET=8fb6c1cea813c2a3ba33b1f2ab1282e53b277d4084de9f6d3eac55f8d7c9558755660eff204c3ef2861a1574c54e4560a71ebf4781c368aac3b73e12d0c79f74

# Your Gmail + App Password (see Step 5 below)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=vara.aaruru@gmail.com
SMTP_PASS=yxkr exul qwop xyus

# From Anthropic console (see Step 6 below)
ANTHROPIC_API_KEY=sk-ant-...

# For development:
NODE_ENV=development
PORT=3001
APP_URL=http://localhost:3001
FRONTEND_URL=http://localhost:5173
```

### 4c. Run locally

```bash
npm run dev
```

You should see:

```
☁️  Ningi API running
━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🌐  http://localhost:3001
🏥  http://localhost:3001/health
```

Test it: Open http://localhost:3001/health — should return `{"status":"ok"}`

---

## STEP 5 — Set Up Gmail for Emails

> You need this for email verification and password reset links.

1. Go to **myaccount.google.com**
2. Security → **2-Step Verification** (enable if not already)
3. Security → Search "App passwords" → click it
4. Select app: **Mail**, Select device: **Other** → name it "Ningi"
5. Google gives you a 16-character password like: `xxxx xxxx xxxx xxxx`
6. Put it in your `.env` as `SMTP_PASS`

---

## STEP 6 — Get Anthropic API Key (for AI summaries)

1. Go to **[console.anthropic.com](https://console.anthropic.com)**
2. Sign up / Log in
3. Go to **API Keys** → **Create Key**
4. Copy it into `.env` as `ANTHROPIC_API_KEY`

> 💡 Haiku is extremely cheap. 1000 room summaries ≈ $0.05. You start with free credits.

---

## STEP 7 — Deploy to Render (free hosting)

### 7a. Push code to GitHub

```bash
cd ningi-api
git init
git add .
git commit -m "Initial Ningi API"
# Create a new repo on github.com, then:
git remote add origin https://github.com/YOUR_USERNAME/ningi-api.git
git push -u origin main
```

Make sure `.gitignore` has `.env` in it! (the project includes one)

### 7b. Deploy on Render

1. Go to **[render.com](https://render.com)** → Sign up (free)
2. Click **New** → **Web Service**
3. Connect your GitHub repo
4. Configure:
   - **Name**: `ningi-api`
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free

5. Click **Advanced** → **Add Environment Variables**
   Add ALL the variables from your `.env` file (one by one)
   Change `NODE_ENV` to `production`
   Change `APP_URL` to your Render URL (e.g. `https://ningi-api.onrender.com`)

6. Click **Create Web Service**
7. Wait ~3 minutes for first deploy

✅ Test: Visit `https://ningi-api.onrender.com/health`

### 7c. Keep Render alive (FREE fix for spin-down)

Render free tier spins down after 15 min of inactivity (30s cold start).
Fix with **UptimeRobot** (free, pings every 5 min):

1. Go to **[uptimerobot.com](https://uptimerobot.com)** → Free signup
2. **Add New Monitor**:
   - Type: **HTTP(s)**
   - URL: `https://ningi-api.onrender.com/health`
   - Interval: **5 minutes**
3. Save — your server will never sleep again ✅

---

## STEP 8 — Connect the Chrome Extension to the API

In your extension's `.env` (or Vite config), add:

```env
VITE_API_URL=https://ningi-api.onrender.com
VITE_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGci...  ← ANON key only, never service role
```

In your extension code:

```javascript
// REST API calls
const API_URL = import.meta.env.VITE_API_URL;

// Supabase Realtime (direct from extension)
import { createClient } from "@supabase/supabase-js";
const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);
```

---

## API Quick Reference

| Method | Endpoint                 | Description             |
| ------ | ------------------------ | ----------------------- |
| POST   | /api/auth/register       | Register new user       |
| POST   | /api/auth/login          | Login                   |
| POST   | /api/auth/google         | Google OAuth            |
| POST   | /api/auth/refresh        | Refresh access token    |
| POST   | /api/rooms/resolve       | Get/create room for URL |
| GET    | /api/rooms/:id/messages  | Chat history            |
| POST   | /api/rooms/:id/messages  | Send message            |
| POST   | /api/rooms/:id/summarize | Generate AI summary     |
| GET    | /api/collections         | My collections          |
| GET    | /api/dms                 | My DM conversations     |
| GET    | /api/groups              | My groups               |

Full API spec: see the interactive spec artifact.

---

## Realtime (Chrome Extension)

```javascript
// Subscribe to a Sky Room
const channel = supabase
  .channel(`room:${roomId}`)
  .on(
    "postgres_changes",
    {
      event: "INSERT",
      schema: "public",
      table: "messages",
      filter: `room_id=eq.${roomId}`,
    },
    (payload) => {
      // New message → add to UI
      addMessage(payload.new);
    },
  )
  .on("presence", { event: "sync" }, () => {
    // Online users updated
    updatePresence(channel.presenceState());
  })
  .subscribe(async (status) => {
    if (status === "SUBSCRIBED") {
      await channel.track({ user_id, username });
    }
  });

// Cleanup when leaving page
window.addEventListener("beforeunload", () => supabase.removeChannel(channel));
```

---

## Troubleshooting

**"Missing SUPABASE_URL" on startup**
→ Make sure your `.env` file is in the root of `ningi-api/`, not inside `src/`

**CORS errors from extension**
→ Add your extension ID to the `origin` array in `server.js`:

```javascript
origin: ['chrome-extension://YOUR_EXTENSION_ID', ...]
```

**Realtime not working**
→ Check Supabase Dashboard → Database → Replication → toggle tables ON

**Emails not sending**
→ Make sure you're using an App Password, not your regular Gmail password

**Render cold start (first request slow)**
→ UptimeRobot ping (Step 7c) fixes this

---

## Free Tier Limits (what to watch)

| Service           | Limit           | Notes                         |
| ----------------- | --------------- | ----------------------------- |
| Supabase DB       | 500MB           | ~10M messages before worrying |
| Supabase Realtime | 200 connections | Per project, not per room     |
| Render            | Unlimited reqs  | But 512MB RAM                 |
| Anthropic         | $5 free credit  | ~20,000 room summaries        |

---

## What's Next

1. ✅ Backend running locally
2. ✅ Deployed to Render
3. 🔜 Connect extension auth to `/api/auth/*`
4. 🔜 Wire up `rooms/resolve` when extension loads
5. 🔜 Subscribe to Supabase Realtime channels
6. 🔜 Display messages from `/api/rooms/:id/messages`
