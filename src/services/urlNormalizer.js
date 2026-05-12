/**
 * URL Normalizer Service
 * Converts any URL into a normalized, canonical form used as the room key.
 * Implements the Domain Classification Registry approach.
 *
 * Scope types:
 *  - 'domain'    → reddit.com (all of reddit is one room — rare)
 *  - 'subdomain' → workspace.notion.so (each subdomain is its own room)
 *  - 'path'      → twitter.com/user/status/123 (path-based rooms)
 */

// Sites that use PATH-level scoping (most social/content sites)
const PATH_SCOPED_HOSTS = new Set([
  'twitter.com', 'x.com', 'reddit.com', 'github.com',
  'youtube.com', 'wikipedia.org', 'medium.com', 'substack.com',
  'linkedin.com', 'producthunt.com', 'hackernews.com', 'news.ycombinator.com',
  'dev.to', 'stackoverflow.com', 'docs.google.com', 'drive.google.com',
  'figma.com', 'loom.com', 'vercel.app', 'netlify.app',
])

// Sites that use SUBDOMAIN-level scoping
const SUBDOMAIN_SCOPED_HOSTS = new Set([
  'notion.so', 'substack.com', 'ghost.io', 'webflow.io',
  'sites.google.com', 'gitbook.io',
])

// Query params to KEEP (most should be stripped)
const MEANINGFUL_PARAMS = {
  'youtube.com': ['v'],
  'youtu.be':    [],
  'twitter.com': [],
  'x.com':       [],
}

/**
 * Normalize a URL → { normalized, display, scope_type }
 */
export function normalizeUrl(rawUrl) {
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`)
  }

  // Strip www.
  const hostname = url.hostname.replace(/^www\./, '')

  // Determine scope type
  const scope_type = getScopeType(hostname)

  // Build normalized URL based on scope
  let normalized
  switch (scope_type) {
    case 'domain':
      normalized = hostname
      break

    case 'subdomain':
      // Keep subdomain + path, strip params
      normalized = `${hostname}${cleanPath(url.pathname)}`
      break

    case 'path':
    default: {
      const keptParams = getKeptParams(hostname, url.searchParams)
      const paramStr = keptParams ? `?${keptParams}` : ''
      normalized = `${hostname}${cleanPath(url.pathname)}${paramStr}`
      break
    }
  }

  // Lowercase and trim trailing slash
  normalized = normalized.toLowerCase().replace(/\/$/, '') || hostname

  // Display URL = human-readable without protocol
  const display = `${hostname}${url.pathname === '/' ? '' : url.pathname}`
    .replace(/\/$/, '')

  return { normalized, display, scope_type }
}

function getScopeType(hostname) {
  // Check exact hostname first
  if (SUBDOMAIN_SCOPED_HOSTS.has(hostname)) return 'subdomain'
  if (PATH_SCOPED_HOSTS.has(hostname))      return 'path'

  // Check base domain (e.g. "docs.github.com" → check "github.com")
  const parts = hostname.split('.')
  if (parts.length > 2) {
    const baseDomain = parts.slice(-2).join('.')
    if (SUBDOMAIN_SCOPED_HOSTS.has(baseDomain)) return 'subdomain'
    if (PATH_SCOPED_HOSTS.has(baseDomain))      return 'path'
  }

  // Default: path-scoped for everything else
  return 'path'
}

function cleanPath(pathname) {
  // Remove trailing slashes, normalize multiple slashes
  return pathname.replace(/\/+/g, '/').replace(/\/$/, '') || ''
}

function getKeptParams(hostname, searchParams) {
  const baseDomain = hostname.split('.').slice(-2).join('.')
  const keep = MEANINGFUL_PARAMS[hostname] || MEANINGFUL_PARAMS[baseDomain] || []
  
  const filtered = new URLSearchParams()
  for (const param of keep) {
    if (searchParams.has(param)) {
      filtered.set(param, searchParams.get(param))
    }
  }
  return filtered.toString()
}
