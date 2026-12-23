import { useEffect, useRef, useState } from "react"
import { buildShareUrl, fleetHashFromLocation } from "#/lib/shareFleet"
import CommonButton from "./commonBtn"

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the execCommand path (non-secure contexts)
  }
  try {
    const area = document.createElement("textarea")
    area.value = text
    area.style.position = "fixed"
    area.style.opacity = "0"
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand("copy")
    area.remove()
    return ok
  } catch {
    return false
  }
}

/** Copies a share link (shortened when the shortener is configured). */
export default function ShareFleetButton({
  compact = false
}: {
  compact?: boolean
}) {
  const [message, setMessage] = useState<string | null>(null)
  const timerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  const flash = (text: string) => {
    setMessage(text)
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setMessage(null), 1800)
  }

  const onClick = async () => {
    const hash = fleetHashFromLocation(window.location.hash)
    if (!hash) {
      flash("Nothing to share")
      return
    }
    const { url, shortened } = await buildShareUrl(hash, window.location.href)
    const ok = await copyText(url)
    flash(ok ? (shortened ? "Short link copied!" : "Link copied") : "Copy failed")
  }

  return (
    <CommonButton
      text={message ?? (compact ? "Share" : "Share fleet")}
      clipPath={false}
      onClick={() => void onClick()}
      className={
        compact ? "h-11 shrink-0 px-2 py-0 text-xs" : "w-full py-1 text-sm"
      }
    />
  )
}
