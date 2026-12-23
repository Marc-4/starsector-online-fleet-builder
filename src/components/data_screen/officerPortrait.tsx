import { resolvePortraitUrl } from "#/lib/officerParser"
import type { officer } from "#/types"

export default function OfficerPortrait({
  officer,
  onClick,
  compact = false,
  flagship = false,
  onRightClick
}: {
  officer?: officer | null
  onClick?: () => void
  /** Small touch-sized variant (mobile commander bar). */
  compact?: boolean
  /** Fleet captain's ship: show a flagship star. */
  flagship?: boolean
  /** Right-click shortcut (unassign the commander). */
  onRightClick?: () => void
}) {
  const title = flagship
    ? `Flagship — ${officer?.firstName ?? ""} ${officer?.lastName ?? ""} (fleet captain)`
    : officer
      ? `${officer.firstName} ${officer.lastName} — click to edit`
      : "Assign officer"
  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={(e) => {
        if (!onRightClick) return
        e.preventDefault()
        onRightClick()
      }}
      title={onRightClick ? `${title} · right-click to unassign` : title}
      className={`relative ${compact ? "h-11 w-11 border-0" : "h-30 w-30 border"} border-cyan-800 bg-gray-950 cursor-pointer touch-manipulation hover:border-cyan-600 overflow-hidden block p-0`}
    >
      {flagship && (
        <span
          role="img"
          aria-label="Fleet flagship"
          className="absolute right-0.5 top-0.5 z-10 text-sm leading-none text-amber-300 drop-shadow-[0_0_3px_black]"
        >
          ★
        </span>
      )}
      {officer ? (
        <img
          src={resolvePortraitUrl(officer.portrait)}
          alt={`${officer.firstName} ${officer.lastName}`}
          draggable={false}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-[10px] text-cyan-200/50">
          {compact ? "+" : "No officer"}
        </span>
      )}
    </button>
  )
}
