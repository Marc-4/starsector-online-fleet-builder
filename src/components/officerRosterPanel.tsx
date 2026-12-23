import {
  AI_CORE_FLEET_CAP,
  BASE_OFFICER_CAPS,
  OFFICER_FLEET_CAP,
  type officerCaps,
  resolvePortraitUrl
} from "#/lib/officerParser"
import type { fleetEntry, officer } from "#/types"

/**
 * Fleet-level officer roster. Officers live here, not on ships; ships only
 * hold an `assignedOfficerId`. Both layouts render the same list.
 */
export default function OfficerRosterPanel({
  officers,
  fleet,
  onEdit,
  onCreate,
  onDelete,
  caps = BASE_OFFICER_CAPS,
  compact = false
}: {
  officers: officer[]
  fleet: fleetEntry[]
  onEdit: (officer: officer) => void
  onCreate: () => void
  onDelete: (officerId: string) => void
  /** Fleet-wide caps granted by the captain's skills. */
  caps?: officerCaps
  compact?: boolean
}) {
  const assignedHull = (officerId: string) =>
    fleet.find((e) => e.assignedOfficerId === officerId)?.ship.meta.hullName
  const humans = officers.filter((o) => o.type !== "ai-core").length
  const cores = officers.filter((o) => o.type === "ai-core").length

  const header = (
    <div className="flex items-baseline justify-between gap-2 px-2">
      <span className="text-sm text-cyan-200/70">
        Officers {humans}/{OFFICER_FLEET_CAP + caps.officerSlots} · AI{" "}
        {cores}/{AI_CORE_FLEET_CAP}
      </span>
      <button
        type="button"
        onClick={onCreate}
        title="New officer"
        className="cursor-pointer rounded border border-cyan-800 px-3 py-0 text-lg text-cyan-100 hover:border-cyan-500 touch-manipulation"
      >
        +
      </button>
    </div>
  )

  if (compact) {
    return (
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
        <button
          type="button"
          onClick={onCreate}
          title="New officer"
          className="shrink-0 rounded border border-cyan-800 px-2 py-1 text-xs text-cyan-100 touch-manipulation"
        >
          + Officer
        </button>
        {officers.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => onEdit(o)}
            title={`${o.firstName} ${o.lastName} (${o.level})`}
            className="relative shrink-0 border border-cyan-800 bg-gray-950 touch-manipulation"
          >
            <img
              src={resolvePortraitUrl(o.portrait)}
              alt={`${o.firstName} ${o.lastName}`}
              draggable={false}
              className="h-8 w-8 object-cover"
            />
            {assignedHull(o.id) && (
              <span className="absolute inset-x-0 bottom-0 truncate bg-cyan-950/80 px-0.5 text-[8px] text-cyan-100">
                {assignedHull(o.id)}
              </span>
            )}
          </button>
        ))}
      </div>
    )
  }

  return (
    <section aria-label="Officer roster" className="w-full px-1 py-2">
      {header}
      <div className="mt-1 flex flex-col gap-1">
        {officers.length === 0 && (
          <p className="px-2 text-md text-cyan-200/50">
            No officers yet.
          </p>
        )}
        {officers.map((o) => (
          <div
            key={o.id}
            className="flex items-center gap-2 mr-2 border border-cyan-900/60 bg-gray-950/60 px-1 py-0.5"
          >
            <button
              type="button"
              onClick={() => onEdit(o)}
              title="Edit officer"
              className="shrink-0 cursor-pointer touch-manipulation"
            >
              <img
                src={resolvePortraitUrl(o.portrait)}
                alt={`${o.firstName} ${o.lastName}`}
                draggable={false}
                className="h-9 w-9 object-cover"
              />
            </button>
            <button
              type="button"
              onClick={() => onEdit(o)}
              className="min-w-0 flex-1 cursor-pointer text-left touch-manipulation"
            >
              <span className="block truncate text-xs text-cyan-100">
                {o.firstName} {o.lastName}
                {o.type === "ai-core" ? " · AI" : ""}
              </span>
              <span className="block truncate text-[10px] text-cyan-200/60">
                Lv {o.level} · {assignedHull(o.id) ?? "Unassigned"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onDelete(o.id)}
              title="Dismiss officer"
              className="shrink-0 cursor-pointer px-1 text-xs text-cyan-200/60 hover:text-red-300 touch-manipulation"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
