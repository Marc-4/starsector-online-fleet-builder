/**
 * Fleet shortener: stores compressed fleet hashes and redirects short codes
 * back to the app (`APP_URL/#fleet=<hash>`).
 *
 * Deployed as a Cloudflare Worker with a KV namespace bound as `FLEETS`.
 * The KV surface used here is declared locally so the file typechecks without
 * pulling in @cloudflare/workers-types.
 */
interface KVNamespace {
  get(key: string): Promise<string | null>
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ): Promise<void>
}

export interface Env {
  FLEETS: KVNamespace
  /** Full app base URL, e.g. https://user.github.io/starsector-online-fleet-builder */
  APP_URL: string
  /** Origin allowed to call the API (the GitHub Pages origin). */
  ALLOWED_ORIGIN?: string
  /** Optional retention for stored fleets, in seconds (KV minimum 60). */
  FLEET_TTL_SECONDS?: string
}

const MAX_HASH_LENGTH = 16 * 1024
const MAX_BODY_BYTES = MAX_HASH_LENGTH + 1024
const CODE_ALPHABET =
  "23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"
const CODE_LENGTH = 8
const KEY_PREFIX = "fleet:"

function appBase(env: Env): string {
  return (env.APP_URL || "").replace(/\/+$/, "")
}

function corsHeaders(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  }
}

function json(body: unknown, status: number, env: Env): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(env) }
  })
}

function originAllowed(request: Request, env: Env): boolean {
  const origin = request.headers.get("Origin")
  // No Origin (curl, server-side) or no allow-list configured: allow.
  return !origin || !env.ALLOWED_ORIGIN || origin === env.ALLOWED_ORIGIN
}

function newCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH)
  crypto.getRandomValues(bytes)
  let out = ""
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length]
  return out
}

/**
 * Cheap sanity check: base64url that decodes to a valid zlib stream header
 * (all app payloads - binary or legacy JSON - are deflated before encoding).
 * Decompressing untrusted input here would risk a zip bomb for no gain.
 */
function looksLikeFleetHash(hash: string): boolean {
  if (hash.length === 0 || hash.length > MAX_HASH_LENGTH) return false
  if (!/^[A-Za-z0-9_-]+$/.test(hash)) return false
  try {
    let b64 = hash.replace(/-/g, "+").replace(/_/g, "/")
    const pad = b64.length % 4
    if (pad === 1) return false
    if (pad) b64 += "=".repeat(4 - pad)
    const bin = atob(b64)
    if (bin.length < 2) return false
    const cmf = bin.charCodeAt(0)
    const flg = bin.charCodeAt(1)
    // CMF 0x78 = deflate, 32K window; the header checksum must be valid.
    return cmf === 0x78 && (cmf * 256 + flg) % 31 === 0
  } catch {
    return false
  }
}

async function createShortLink(request: Request, env: Env): Promise<Response> {
  if (!originAllowed(request, env))
    return json({ error: "origin not allowed" }, 403, env)
  if (!appBase(env)) return json({ error: "APP_URL not configured" }, 500, env)
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES)
    return json({ error: "fleet too large" }, 413, env)
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return json({ error: "invalid JSON" }, 400, env)
  }
  const rawHash =
    typeof body === "object" && body !== null && "hash" in body
      ? (body as { hash?: unknown }).hash
      : undefined
  if (typeof rawHash !== "string")
    return json({ error: "missing hash" }, 400, env)
  let hash = rawHash.trim()
  if (hash.startsWith("#")) hash = hash.slice(1)
  if (hash.startsWith("fleet=")) hash = hash.slice(6)
  if (!looksLikeFleetHash(hash))
    return json({ error: "invalid fleet hash" }, 400, env)

  const ttl = Number(env.FLEET_TTL_SECONDS)
  const options =
    Number.isFinite(ttl) && ttl >= 60
      ? { expirationTtl: Math.floor(ttl) }
      : undefined

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode()
    if (await env.FLEETS.get(KEY_PREFIX + code)) continue
    await env.FLEETS.put(KEY_PREFIX + code, hash, options)
    return json(
      { code, url: `${new URL(request.url).origin}/f/${code}` },
      200,
      env
    )
  }
  return json({ error: "could not allocate code" }, 500, env)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(env) })
    }
    if (url.pathname === "/api/fleets" && request.method === "POST") {
      return createShortLink(request, env)
    }
    if (url.pathname === "/api/health") {
      return json({ ok: true }, 200, env)
    }
    const redirect = /^\/f\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname)
    if (redirect && request.method === "GET") {
      const hash = await env.FLEETS.get(KEY_PREFIX + redirect[1])
      if (!hash) return new Response("Short link not found", { status: 404 })
      if (!appBase(env))
        return new Response("APP_URL not configured", { status: 500 })
      return Response.redirect(`${appBase(env)}/#fleet=${hash}`, 302)
    }
    return new Response("Not found", { status: 404 })
  }
}
