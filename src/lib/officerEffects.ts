import type { completeShip, officer, shipStats } from "#/types"

/**
 * Ship-stat effects of officer skills.
 *
 * Values are transcribed from the vanilla skill sources
 * (`com.fs.starfarer.api.impl.campaign.skills.*`) and only cover skills whose
 * effects map onto stats this refit screen displays. Combat effects that need
 * a live battle (weapon damage, range, fighters, ECM…) are intentionally out
 * of scope. `base` applies once the skill is taken; `elite` applies on top
 * when the skill is also elite.
 *
 * NOTE: skill effect values are tied to a Starsector version. Re-check them
 * when the game data under `public/data` is updated.
 */

/** `max CR` lives outside shipStats (it is chained in hullModData). */
export type OfficerStatKey = keyof shipStats | "max CR"
export type OfficerEffectOp = "flat" | "percent" | "mult"
/** Hull-size gate: `large` = cruiser/capital, `small` = frigate/destroyer. */
export type OfficerEffectWhen = "large" | "small"

export type OfficerEffect = {
  stat: OfficerStatKey
  op: OfficerEffectOp
  value: number
  when?: OfficerEffectWhen
}

export type OfficerSkillEffect = {
  base?: OfficerEffect[]
  elite?: OfficerEffect[]
}

export const OFFICER_SKILL_EFFECTS: Record<string, OfficerSkillEffect> = {
  // Helmsmanship: +50% maneuverability, +15% top speed; elite +10 top speed.
  helmsmanship: {
    base: [
      { stat: "acceleration", op: "percent", value: 50 },
      { stat: "deceleration", op: "percent", value: 50 },
      { stat: "turn acceleration", op: "percent", value: 100 },
      { stat: "max turn rate", op: "percent", value: 50 },
      { stat: "max speed", op: "percent", value: 15 }
    ],
    elite: [{ stat: "max speed", op: "flat", value: 10 }]
  },
  // Combat Endurance: +60s peak time, -25% CR degradation, +15% max CR.
  combat_endurance: {
    base: [
      { stat: "peak CR sec", op: "flat", value: 60 },
      { stat: "CR loss/sec", op: "mult", value: 0.75 },
      { stat: "max CR", op: "flat", value: 15 }
    ]
  },
  // Field Modulation: -25% phase cloak upkeep.
  field_modulation: {
    base: [{ stat: "phase upkeep", op: "mult", value: 0.75 }]
  },
  // Impact Mitigation (elite): +50% maneuverability for cruisers/capitals,
  // +25% for frigates/destroyers.
  impact_mitigation: {
    elite: [
      { stat: "acceleration", op: "percent", value: 50, when: "large" },
      { stat: "deceleration", op: "percent", value: 50, when: "large" },
      { stat: "turn acceleration", op: "percent", value: 100, when: "large" },
      { stat: "max turn rate", op: "percent", value: 50, when: "large" },
      { stat: "acceleration", op: "percent", value: 25, when: "small" },
      { stat: "deceleration", op: "percent", value: 25, when: "small" },
      { stat: "turn acceleration", op: "percent", value: 50, when: "small" },
      { stat: "max turn rate", op: "percent", value: 25, when: "small" }
    ]
  }
}

function matchesHullSize(
  when: OfficerEffectWhen | undefined,
  hullSize: string | undefined
): boolean {
  if (!when) return true
  const large = hullSize === "CRUISER" || hullSize === "CAPITAL_SHIP"
  const small = hullSize === "FRIGATE" || hullSize === "DESTROYER"
  return when === "large" ? large : small
}

/** Every effect an officer contributes, base + elite, gated by hull size. */
export function getOfficerEffects(
  officer: officer | null | undefined,
  hullSize?: string
): OfficerEffect[] {
  if (!officer) return []
  const out: OfficerEffect[] = []
  for (const skillId of officer.skills) {
    const def = OFFICER_SKILL_EFFECTS[skillId]
    if (!def) continue
    out.push(...(def.base ?? []))
    if (officer.eliteSkills.includes(skillId)) out.push(...(def.elite ?? []))
  }
  return out.filter((e) => matchesHullSize(e.when, hullSize))
}

/**
 * Combine effects exactly like the game's `MutableStat.recompute()`:
 * `(base + base * percent / 100 + flat) * mult`, with percent modifiers
 * summing and multipliers multiplying.
 */
function applyEffects(base: number, effects: OfficerEffect[]): number {
  let flat = 0
  let percent = 0
  let mult = 1
  for (const effect of effects) {
    if (effect.op === "flat") flat += effect.value
    else if (effect.op === "percent") percent += effect.value
    else mult *= effect.value
  }
  return (base + (base * percent) / 100 + flat) * mult
}

/** Apply an officer's skill effects on top of hullmod-modified ship stats. */
export function applyOfficerEffects(
  ship: completeShip,
  officer: officer | null | undefined
): completeShip {
  const effects = getOfficerEffects(officer, ship.meta.hullSize)
  if (effects.length === 0) return ship
  const byStat = new Map<string, OfficerEffect[]>()
  for (const effect of effects) {
    if (effect.stat === "max CR") continue
    const list = byStat.get(effect.stat)
    if (list) list.push(effect)
    else byStat.set(effect.stat, [effect])
  }
  const stats = { ...ship.stats } as Record<string, unknown>
  for (const [stat, list] of byStat) {
    const base = Number(stats[stat] ?? 0)
    if (!Number.isFinite(base)) continue
    stats[stat] = applyEffects(base, list)
  }
  return { ...ship, stats: stats as shipStats }
}

/** Max-CR percentage points an officer adds (Combat Endurance). */
export function getOfficerMaxCrBonus(
  officer: officer | null | undefined
): number {
  if (!officer) return 0
  return getOfficerEffects(officer, undefined)
    .filter((e) => e.stat === "max CR" && e.op === "flat")
    .reduce((sum, e) => sum + e.value, 0)
}
