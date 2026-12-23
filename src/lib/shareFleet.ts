/**
 * Share-link helpers. When a shortener origin is configured
 * (`VITE_SHORTENER_URL`, see shortener/), the fleet hash is stored there and
 * the returned short URL is shared; otherwise the full URL is used.
 */
const SHORTENER_URL = (import.meta.env.VITE_SHORTENER_URL ?? "").replace(
  /\/+$/,
  ""
)

/** Fleet payload from a `#fleet=...` hash, or null when there is none. */
export function fleetHashFromLocation(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash
  if (!raw.startsWith("fleet=")) return null
  const payload = raw.slice("fleet=".length)
  return payload || null
}

export type ShareUrlResult = {
  url: string
  /** True when the shortener produced the url. */
  shortened: boolean
}

/**
 * Build the URL to share. Tries the shortener first (when configured) and
 * falls back to `longUrl` on any failure - sharing must never break because
 * the shortener is down.
 */
export async function buildShareUrl(
  hash: string,
  longUrl: string,
  opts: {
    shortenerUrl?: string
    fetchImpl?: typeof fetch
  } = {}
): Promise<ShareUrlResult> {
  const shortener = (opts.shortenerUrl ?? SHORTENER_URL).replace(/\/+$/, "")
  if (!shortener) return { url: longUrl, shortened: false }
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${shortener}/api/fleets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hash })
    })
    if (!res.ok) return { url: longUrl, shortened: false }
    const data = (await res.json()) as { url?: unknown }
    if (typeof data.url === "string" && data.url)
      return { url: data.url, shortened: true }
  } catch {
    // Offline / CORS / bad shortener: fall through to the long link.
  }
  return { url: longUrl, shortened: false }
}
