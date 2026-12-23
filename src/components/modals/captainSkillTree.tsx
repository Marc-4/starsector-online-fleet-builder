import { Fragment, useEffect, useState } from "react"
import { createPortal } from "react-dom"
import {
  CAPTAIN_TIER_LADDERS,
  captainSkillRung,
  maxSkillsForOfficer,
  resolveSkillIconUrl
} from "#/lib/officerParser"
import { highlightNumbers } from "#/lib/textColoring"
import type {
  officer,
  officerSkillMeta,
  skillEffectDescriptions
} from "#/types"

const NUMBER_CLASS = "text-yellow-300"
const TOOLTIP_MAX_WIDTH = 512
const VIEWPORT_MARGIN = 8

const APTITUDE_ORDER = [
  "combat",
  "leadership",
  "technology",
  "industry"
] as const

const APTITUDE_STYLE: Record<
  string,
  { label: string; text: string; takenRing: string }
> = {
  combat: {
    label: "Combat",
    text: "text-red-300",
    takenRing: "border-red-400"
  },
  leadership: {
    label: "Leadership",
    text: "text-green-300",
    takenRing: "border-green-400"
  },
  technology: {
    label: "Technology",
    text: "text-sky-300",
    takenRing: "border-sky-400"
  },
  industry: {
    label: "Industry",
    text: "text-yellow-300",
    takenRing: "border-yellow-400"
  },
  other: {
    label: "Other",
    text: "text-cyan-300",
    takenRing: "border-cyan-400"
  }
}

/** Effect lines from the generated skill data, falling back to the CSV blurb. */
function SkillEffects({
  skill,
  effectById
}: {
  skill: officerSkillMeta
  effectById: Record<string, skillEffectDescriptions>
}) {
  const effects = effectById[skill.id]
  if (!effects) {
    return (
      <p className="mt-1 text-sm text-cyan-100/80 whitespace-pre-line leading-relaxed">
        {highlightNumbers(skill.description, { numberClass: NUMBER_CLASS })}
      </p>
    )
  }
  return (
    <div className="mt-1 text-sm text-cyan-100/80 leading-relaxed">
      {effects.base.map((line) => (
        <p key={line} className="whitespace-pre-line">
          ⯈ {highlightNumbers(line, { numberClass: NUMBER_CLASS })}
        </p>
      ))}
      {effects.elite.map((line) => (
        <p key={line} className="whitespace-pre-line text-amber-200/80">
          ⯈ ★ {highlightNumbers(line, { numberClass: NUMBER_CLASS })}
        </p>
      ))}
    </div>
  )
}

type HoveredSkill = {
  skill: officerSkillMeta
  rect: { left: number; top: number; width: number; height: number }
}

export default function CaptainSkillTree({
  skills,
  draft,
  skillError,
  tierBlockReason,
  aptitudeOf,
  aptitudeIcon,
  canElite,
  eliteMax,
  effectById,
  onToggleSkill
}: {
  skills: officerSkillMeta[]
  draft: officer
  skillError: string | null
  tierBlockReason: (skill: officerSkillMeta) => string | null
  aptitudeOf: (id: string) => string | undefined
  aptitudeIcon: (aptitude: string) => string | null
  /** Whether a skill has an elite effect and can be promoted to elite. */
  canElite: (id: string) => boolean
  /** Max elite skills, or null for unlimited (captains). */
  eliteMax: number | null
  /** Gameplay effect lines per skill (falls back to the CSV description). */
  effectById: Record<string, skillEffectDescriptions>
  onToggleSkill: (skill: officerSkillMeta) => void
}) {
  const [hovered, setHovered] = useState<HoveredSkill | null>(null)

  // The tooltip is pinned to the viewport, so close it when the page or the
  // modal's scroll container moves under it.
  useEffect(() => {
    if (!hovered) return
    const close = () => setHovered(null)
    window.addEventListener("scroll", close, true)
    window.addEventListener("resize", close)
    return () => {
      window.removeEventListener("scroll", close, true)
      window.removeEventListener("resize", close)
    }
  }, [hovered])

  const showTooltip = (skill: officerSkillMeta, el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    setHovered({
      skill,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height }
    })
  }

  // Skills whose .skill def hasn't loaded yet (or has no aptitude) fall
  // into "Other" so they never silently vanish from the tree.
  const ungrouped = skills.filter((s) => {
    const apt = aptitudeOf(s.id)?.toLowerCase()
    return !apt || !(APTITUDE_ORDER as readonly string[]).includes(apt)
  })
  const rows = [
    ...APTITUDE_ORDER.map((apt) => ({
      apt,
      skills: skills
        .filter((s) => aptitudeOf(s.id)?.toLowerCase() === apt)
        .sort(
          (a, b) => (a.tier ?? 0) - (b.tier ?? 0) || a.name.localeCompare(b.name)
        )
    })),
    ...(ungrouped.length > 0 ? [{ apt: "other", skills: ungrouped }] : [])
  ]

  // Tooltip lives in a portal so the modal's scroll container can't clip it.
  const renderTooltip = () => {
    if (!hovered || typeof document === "undefined") return null
    const { skill, rect } = hovered
    const width = Math.min(
      TOOLTIP_MAX_WIDTH,
      window.innerWidth - VIEWPORT_MARGIN * 2
    )
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.left + rect.width / 2 - width / 2),
      window.innerWidth - width - VIEWPORT_MARGIN
    )
    const spaceAbove = rect.top - VIEWPORT_MARGIN * 2
    const spaceBelow = window.innerHeight - rect.top - rect.height - VIEWPORT_MARGIN * 2
    const below = spaceBelow >= spaceAbove
    const position = below
      ? { top: rect.top + rect.height + VIEWPORT_MARGIN }
      : { bottom: window.innerHeight - rect.top + VIEWPORT_MARGIN }

    const taken = draft.skills.includes(skill.id)
    const elite = draft.eliteSkills.includes(skill.id)
    const tierBlock = tierBlockReason(skill)
    const locked = tierBlock !== null
    const capped =
      !taken && !locked && draft.skills.length >= maxSkillsForOfficer(draft)
    const eliteCapped =
      eliteMax != null &&
      taken &&
      !elite &&
      draft.eliteSkills.length >= eliteMax
    const disabled = capped || (locked && !taken)

    return createPortal(
      <div
        style={{
          left,
          width,
          maxHeight: Math.max(120, below ? spaceBelow : spaceAbove),
          overflowY: "auto",
          ...position
        }}
        className="fixed z-[999] border border-cyan-700 bg-gray-950 p-2 shadow-xl pointer-events-none"
      >
        <p className="text-sm text-cyan-100">{skill.name}</p>
        {tierBlock ? (
          <p className="text-xs text-red-300">{tierBlock}</p>
        ) : elite ? (
          <p className="text-xs text-amber-200/80">Elite — click to remove</p>
        ) : taken ? (
          <p className="text-xs text-cyan-200/60">
            {!canElite(skill.id)
              ? "No elite effect — click to remove"
              : eliteCapped
                ? "Elite full — click to remove"
                : "Click to make elite"}
          </p>
        ) : (
          !disabled && (
            <p className="text-xs text-cyan-200/60">Click to select</p>
          )
        )}
        <SkillEffects skill={skill} effectById={effectById} />
      </div>,
      document.body
    )
  }

  return (
    <div>
      <h3 className="text-cyan-200 text-sm mb-1">
        Skills{" "}
        <span className="text-cyan-200/60">
          ({draft.skills.length}/{maxSkillsForOfficer(draft)})
        </span>
        {" ― "}
        <span className="text-amber-200/80">
          Elite ({draft.eliteSkills.length}
          {eliteMax != null ? `/${eliteMax}` : ""})
        </span>
      </h3>
      {skillError && <p className="text-xs text-red-300 mb-1">{skillError}</p>}
      <div className="flex flex-col gap-3">
        {rows.map(({ apt, skills: row }) => {
          const style = APTITUDE_STYLE[apt]
          const icon = aptitudeIcon(apt)
          // Group the aptitude's skills into visual tier rungs,
          // separated by a gap.
          const ladder = CAPTAIN_TIER_LADDERS[apt]
          const groups: { rung: number; skills: officerSkillMeta[] }[] =
            ladder
              ? ladder.tiers.map((_, rung) => ({
                  rung,
                  skills: row.filter(
                    (s) => captainSkillRung(apt, s.tier) === rung
                  )
                }))
              : [{ rung: 0, skills: row }]
          const renderSkill = (skill: officerSkillMeta) => {
            const taken = draft.skills.includes(skill.id)
            const elite = draft.eliteSkills.includes(skill.id)
            const tierBlock = tierBlockReason(skill)
            const locked = tierBlock !== null
            const capped =
              !taken &&
              !locked &&
              draft.skills.length >= maxSkillsForOfficer(draft)
            const disabled = capped || (locked && !taken)
            const skillIcon = resolveSkillIconUrl(skill.icon)
            const isHovered = hovered?.skill.id === skill.id
            // Unattainable skills are dimmed rather than desaturated:
            // unavailable 25%, available 75%, picked 100% + aptitude border.
            const brightness = taken
              ? "brightness-100"
              : disabled
                ? "brightness-25"
                : isHovered
                  ? "brightness-100"
                  : "brightness-75"
            return (
              <div key={skill.id} className="relative">
                <button
                  type="button"
                  // aria-disabled instead of disabled: a disabled button
                  // swallows hover/focus, which would hide the effect tooltip
                  // for unattainable skills.
                  aria-disabled={disabled}
                  title={skill.name}
                  onClick={() => {
                    if (disabled) return
                    onToggleSkill(skill)
                  }}
                  onMouseEnter={(e) => showTooltip(skill, e.currentTarget)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={(e) => showTooltip(skill, e.currentTarget)}
                  onBlur={() => setHovered(null)}
                  className={`relative block h-14 w-14 border-2 p-0.5 touch-manipulation ${
                    taken ? style.takenRing : "border-transparent hover:border-cyan-700"
                  } ${brightness} ${disabled && !taken ? "cursor-not-allowed" : "cursor-pointer"}`}
                >
                  {skillIcon ? (
                    <img
                      src={skillIcon}
                      alt={skill.name}
                      draggable={false}
                      loading="lazy"
                      className="h-full w-full object-contain pointer-events-none"
                    />
                  ) : (
                    <span className="block h-full w-full border border-cyan-800 bg-cyan-900/30" />
                  )}
                  {elite && (
                    <span className="absolute -top-1 -right-1 text-amber-300 text-sm leading-none drop-shadow-[0_0_2px_black]">
                      ★
                    </span>
                  )}
                </button>
              </div>
            )
          }
          return (
            <div key={apt}>
              <div className="flex gap-2 items-start">
                <div className="flex flex-col items-center gap-1 w-16 shrink-0">
                  {icon ? (
                    <img
                      src={icon}
                      alt={style.label}
                      draggable={false}
                      className="h-14 w-14 object-contain"
                    />
                  ) : (
                    <span className="h-14 w-14 border border-cyan-800 bg-cyan-900/30" />
                  )}
                  <span className={`text-xs ${style.text}`}>{style.label}</span>
                </div>
                <div className="flex flex-1 flex-wrap gap-1.5 min-w-0 items-center">
                  {groups.map((g) => (
                    <Fragment key={g.rung}>
                      {g.rung > 0 && <span className="w-4 shrink-0" />}
                      {g.skills.map((s) => renderSkill(s))}
                    </Fragment>
                  ))}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {renderTooltip()}
    </div>
  )
}
