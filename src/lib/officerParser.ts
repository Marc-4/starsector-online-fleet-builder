import type {
  completeShip,
  officer,
  officerNameEntry,
  officerPersonality,
  officerSkillDef,
  officerSkillMeta,
  officerType,
  skillEffectDescriptions,
} from "#/types"
import { fetchCsvText, parseCsv } from "./csvParser"
import { PORTRAIT_IDS } from "./fleetDicts"

const DATA_BASE = `${import.meta.env.BASE_URL}data/`
const BASE = import.meta.env.BASE_URL || "/"

/** Fallback caps for officer types missing from the tables below. */
export const OFFICER_MAX_LEVEL = 8
export const OFFICER_MAX_SKILLS = 8
/** Vanilla `officerMaxLevel`; Officer Training (captain skill) adds +1. */
export const OFFICER_BASE_MAX_LEVEL = 5
/** Vanilla `officerMaxEliteSkills`; Officer Training adds +1. */
export const OFFICER_BASE_MAX_ELITE_SKILLS = 1
/** Base officer cap (`Stats.OFFICER_MAX`); Officer Management adds +2. */
export const OFFICER_FLEET_CAP = 8
/** AI cores use their own pool, separate from the human officer cap. */
export const AI_CORE_FLEET_CAP = 15
export const OFFICER_TYPE_MAX_LEVEL: Record<officer["type"], number> = {
  captain: 15,
  officer: OFFICER_BASE_MAX_LEVEL,
  // Alpha cores are level 7, Omega cores level 9 in vanilla.
  "ai-core": 9,
}

/**
 * Fleet-wide bonuses from the captain's skills:
 * - Officer Management: +2 officer slots
 * - Officer Training: +1 officer max level, +1 officer elite skill
 * - Cybernetic Augmentation: +1 officer elite skill
 */
export type officerCaps = {
  officerSlots: number
  officerLevel: number
  officerElite: number
}
export const BASE_OFFICER_CAPS: officerCaps = {
  officerSlots: 0,
  officerLevel: 0,
  officerElite: 0,
}
export function officerCapsFromCaptain(
  captain: officer | null | undefined
): officerCaps {
  const skills = new Set(captain?.skills ?? [])
  return {
    officerSlots: skills.has("officer_management") ? 2 : 0,
    officerLevel: skills.has("officer_training") ? 1 : 0,
    officerElite:
      (skills.has("officer_training") ? 1 : 0) +
      (skills.has("cybernetic_augmentation") ? 1 : 0),
  }
}

/** Max level for an officer of the given type (captain skills can raise it). */
export function maxLevelForType(
  type: officer["type"],
  caps: officerCaps = BASE_OFFICER_CAPS
): number {
  const base = OFFICER_TYPE_MAX_LEVEL[type] ?? OFFICER_MAX_LEVEL
  return type === "officer" ? base + caps.officerLevel : base
}
export const OFFICER_TYPE_MAX_SKILLS: Record<officer["type"], number> = {
  captain: 15,
  officer: OFFICER_BASE_MAX_LEVEL,
  "ai-core": 9,
}

/** Max skills for an officer of the given type (matches the level cap). */
export function maxSkillsForType(
  type: officer["type"],
  caps: officerCaps = BASE_OFFICER_CAPS
): number {
  const base = OFFICER_TYPE_MAX_SKILLS[type] ?? OFFICER_MAX_SKILLS
  return type === "officer" ? base + caps.officerLevel : base
}

/** Selectable skill cap: officer level, bounded by the type cap. */
export function maxSkillsForOfficer(
  officer: Pick<officer, "type" | "level">,
  caps: officerCaps = BASE_OFFICER_CAPS
): number {
  return Math.min(
    Math.max(1, officer.level),
    maxSkillsForType(officer.type ?? "officer", caps),
  )
}
export const OFFICER_SKILL_TIERS: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 5, 8: 5,
  9: 5, 10: 5, 11: 5, 12: 5, 13: 5, 14: 5, 15: 5,
}

// .skill files are officer-specific JSON-with-comments (like .wpn/.ship),
// so their fetch + comment-stripping lives here, not in csvParser.
const skillTextCache = new Map<string, Promise<string>>()
function fetchSkillText(id: string): Promise<string> {
  const path = `characters/skills/${id}.skill`
  let pending = skillTextCache.get(path)
  if (!pending) {
    pending = fetch(`${DATA_BASE}${path}`).then((res) => {
      if (!res.ok) throw new Error(`Skill ${id} not found`)
      return res.text()
    })
    pending.catch(() => skillTextCache.delete(path))
    skillTextCache.set(path, pending)
  }
  return pending
}

function stripSkillComments(s: string): string {
  return s
    .split("\n")
    .map((line) => {
      let inStr = false
      for (let i = 0; i < line.length; i++) {
        const c = line[i]
        if (c === '"') inStr = !inStr
        if (c === "#" && !inStr) return line.slice(0, i)
      }
      return line
    })
    .join("\n")
    .replace(/,\s*([}\]])/g, "$1")
}

// ---- personalities ----

let personalitiesCache: Promise<officerPersonality[]> | null = null
export function getAllPersonalities(): Promise<officerPersonality[]> {
  if (!personalitiesCache) {
    personalitiesCache = fetchCsvText("characters/personalities.csv").then((text) =>
      parseCsv<Record<string, unknown>>(text)
        .filter((r) => r.id && !String(r.id).startsWith("#"))
        .map((r) => ({
          id: String(r.id),
          name: String(r.name ?? r.id),
          desc: String(r.desc ?? ""),
        })),
    )
  }
  return personalitiesCache
}

// ---- names ----

let namesCache: Promise<officerNameEntry[]> | null = null
export function getAllNames(): Promise<officerNameEntry[]> {
  if (!namesCache) {
    namesCache = fetchCsvText("characters/person_names.csv").then((text) =>
      parseCsv<officerNameEntry>(text).filter(
        (r) => r.name && !String(r.name).startsWith("#"),
      ),
    )
  }
  return namesCache
}

function pick<T>(arr: T[], rand: () => number = Math.random): T {
  return arr[Math.floor(rand() * arr.length)]
}

/** Random full name for a gender, optionally filtered by category. */
export async function randomOfficerName(opts?: {
  gender?: "m" | "f"
  category?: string
  rand?: () => number
}): Promise<{ first: string; last: string; gender: "m" | "f" }> {
  const rand = opts?.rand ?? Math.random
  const gender = opts?.gender ?? (rand() < 0.5 ? "m" : "f")
  let names = await getAllNames()
  if (opts?.category) names = names.filter((n) => n.category === opts.category)
  const matchGender = (n: officerNameEntry) =>
    !n.gender || n.gender === gender || n.gender.includes(gender)
  const uses = (n: officerNameEntry, u: string) => (n.usage ?? "").includes(u)
  const firsts = names.filter((n) => matchGender(n) && uses(n, "f"))
  const lasts = names.filter((n) => uses(n, "l"))
  const first = firsts.length ? pick(firsts, rand).name : gender === "f" ? "Alex" : "John"
  const last = lasts.length ? pick(lasts, rand).name : "Smith"
  return { first, last, gender }
}

// ---- skills ----

let skillMetaCache: Promise<officerSkillMeta[]> | null = null
export function getAllOfficerSkillMeta(): Promise<officerSkillMeta[]> {
  if (!skillMetaCache) {
    skillMetaCache = fetchCsvText("characters/skills/skill_data.csv").then((text) =>
      parseCsv<Record<string, unknown>>(text)
        .filter((r) => r.id && !String(r.id).startsWith("#"))
        .map((r) => ({
          id: String(r.id),
          name: String(r.name || r.id),
          tier: r.tier == null || r.tier === "" ? null : Number(r.tier),
          description: String(r.description ?? ""),
          icon: r.icon ? String(r.icon) : null,
          tags: r.tags ? String(r.tags) : null,
          combatOfficer:
            String(r["combat officer"] ?? "").toUpperCase() === "TRUE",
        })),
    )
  }
  return skillMetaCache
}

/** Skills an officer can actually pick (combat-officer flagged, not npc_only/deprecated). */
export async function getPickableOfficerSkills(): Promise<officerSkillMeta[]> {
  const all = await getAllOfficerSkillMeta()
  return all.filter((s) => {
    if (!s.combatOfficer) return false
    const tags = (s.tags ?? "").toLowerCase()
    if (tags.includes("npc_only") || tags.includes("deprecated")) return false
    return true
  })
}

/** Captain (player) skill pool: every skill, including non-combat ones.
 *  `aptitude_*` rows are tree icons, not skills. */
export async function getPickableCaptainSkills(): Promise<officerSkillMeta[]> {
  const all = await getAllOfficerSkillMeta()
  return all.filter((s) => {
    if (s.id.startsWith("aptitude_")) return false
    const tags = (s.tags ?? "").toLowerCase()
    if (tags.includes("npc_only") || tags.includes("deprecated")) return false
    return true
  })
}

const skillDefCache = new Map<string, Promise<officerSkillDef | null>>()
/** Quote bare (unquoted) enum values vanilla .skill files use for scope etc.
 *  e.g. `"scope":CUSTOM` -> `"scope":"CUSTOM"`. */
function quoteBareSkillValues(s: string): string {
  return s.replace(
    /("[A-Za-z0-9_]+"(\s*:\s*))(ALL_SHIPS|ALL_COMBAT_SHIPS|PILOTED_SHIP|FLEET|CHARACTER|CUSTOM|SHIP)(?=[\s,\]}]])/g,
    `$1"$3"`,
  )
}

/** Regex fallback so a single unparseable field never hides the whole skill. */
function parseSkillDefFallback(
  id: string,
  raw: string,
): officerSkillDef | null {
  const gov =
    raw.match(/"governingAptitude"\s*:\s*"([^"]+)"/)?.[1] ??
    raw.match(/governingAptitude\s*:\s*"?([A-Za-z0-9_]+)"?/)?.[1] ??
    null
  if (!gov && !raw.includes(id)) return null
  const scope =
    raw.match(/"scope"\s*:\s*"([^"]+)"/)?.[1] ??
    raw.match(/"scope"\s*:\s*([A-Za-z0-9_]+)/)?.[1] ??
    null
  return {
    id,
    governingAptitude: gov,
    elite: /"elite"\s*:\s*true/.test(raw),
    scope,
  } as officerSkillDef
}

export function getOfficerSkillDef(id: string): Promise<officerSkillDef | null> {
  let pending = skillDefCache.get(id)
  if (!pending) {
    pending = fetchSkillText(id)
      .then((raw) => {
        const cleaned = quoteBareSkillValues(stripSkillComments(raw))
        try {
          const parsed = JSON.parse(cleaned) as Record<string, unknown>
          return {
            id: String(parsed.id ?? id),
            governingAptitude: parsed.governingAptitude
              ? String(parsed.governingAptitude)
              : null,
            elite: parsed.elite === true,
            scope: parsed.scope ? String(parsed.scope) : null,
          } as officerSkillDef
        } catch {
          return parseSkillDefFallback(id, raw)
        }
      })
      .catch(() => null)
    skillDefCache.set(id, pending)
  }
  return pending
}

let skillDescriptionsCache: Promise<
  Record<string, skillEffectDescriptions>
> | null = null
/** Gameplay effect lines per skill, generated from the game's skill sources. */
export function getAllSkillEffectDescriptions(): Promise<
  Record<string, skillEffectDescriptions>
> {
  if (!skillDescriptionsCache) {
    skillDescriptionsCache = fetch(
      `${DATA_BASE}characters/skills/skill_descriptions.json`,
    )
      .then((res) => (res.ok ? res.json() : {}))
      .catch(() => ({}))
  }
  return skillDescriptionsCache
}

/** Public URL for a skill icon. CSV stores e.g. `graphics/icons/skills/x.png`, served as webp. */
export function resolveSkillIconUrl(icon: string | null | undefined): string | null {
  const s = (icon ?? "").trim()
  if (!s) return null
  const base = s.split("/").pop() ?? s
  return `skills/${base.replace(/\.png$/i, ".webp")}`
}

// ---- portraits ----

/** Portrait files come from the generated game-data table, refreshed by
 *  `npm run generate:dicts`, so no hand-maintained filename list is needed. */
function portraitGroup(file: string): string {
  const groups: [prefix: string, label: string][] = [
    ["portrait_ai", "AI"],
    ["portrait_hegemony", "Hegemony"],
    ["portrait_diktat", "Diktat"],
    ["portrait_league", "League"],
    ["portrait_luddic", "Luddic"],
    ["portrait_pirate", "Pirates"],
    ["portrait_mercenary", "Mercenary"],
    ["portrait_corporate", "Corporate"],
  ]
  for (const [prefix, label] of groups) {
    if (file.startsWith(prefix)) return label
  }
  return "Standard"
}

export function resolvePortraitUrl(file: string): string {
  const clean = file.replace(/^portraits\//, "")
  return `${BASE}portraits/${clean}`
}

/** Portrait filenames grouped for the picker. Served from `public/portraits/`. */
export function getPortraitChoices(): { file: string; url: string; group: string }[] {
  return PORTRAIT_IDS.filter(
    (file) => !file.startsWith("portrait_generic"),
  ).map((file) => ({
    file,
    group: portraitGroup(file),
    url: resolvePortraitUrl(file),
  }))
}

export function randomPortrait(rand: () => number = Math.random): string {
  return pick(getPortraitChoices(), rand).file
}

// ---- officer factory / validation ----

/** Create a level-1 officer with random name/portrait. Caller adds skills on level-up. */
export async function createOfficer(opts?: {
  gender?: "m" | "f"
  type?: officerType
  rand?: () => number
}): Promise<officer> {
  const rand = opts?.rand ?? Math.random
  const { first, last, gender } = await randomOfficerName({
    gender: opts?.gender,
    rand,
  })
  return {
    id: crypto.randomUUID(),
    firstName: first,
    lastName: last,
    gender,
    portrait: randomPortrait(rand),
    personality: "steady",
    type: opts?.type ?? "officer",
    level: 1,
    eliteSkills: [],
    skills: [],
  }
}

/** Skill tier unlocked at a given level (captain tiering). */
export function skillTierForLevel(level: number): number {
  return OFFICER_SKILL_TIERS[Math.min(Math.max(level, 1), 15)] ?? 1
}

/**
 * Captain tier ladders. Each aptitude groups its CSV tiers into visual
 * rungs (matching the in-game tree); `requires[i]` = skill points needed
 * across all lower rungs to take a skill in rung `i`.
 * One taken skill = one point. Sources: skill_data.csv reqPoints,
 * AptitudeDesc ("top tier requires 4, second top-tier skill +2 lower"),
 * Fractal "Skill Changes, Part 1" (combat 8+2, leadership 6+2+2,
 * technology 2+2+4+2, industry 3+2+3+2).
 */
export const CAPTAIN_TIER_LADDERS: Record<
  string,
  { tiers: number[][]; requires: number[] }
> = {
  combat: { tiers: [[1, 2, 3, 4], [5]], requires: [0, 4] },
  leadership: { tiers: [[1, 2, 3], [4], [5]], requires: [0, 3, 4] },
  technology: { tiers: [[1], [2], [4], [5]], requires: [0, 1, 2, 4] },
  industry: { tiers: [[1], [3], [4], [5]], requires: [0, 1, 2, 4] },
}

/** Extra lower-tier points needed for the 2nd capstone in an aptitude. */
export const CAPTAIN_SECOND_CAPSTONE_EXTRA = 2

/** Rung index of a CSV tier within its aptitude ladder (-1 = not gated). */
export function captainSkillRung(aptitude: string, csvTier: number | null): number {
  const ladder = CAPTAIN_TIER_LADDERS[aptitude.toLowerCase()]
  if (!ladder || csvTier == null) return -1
  return ladder.tiers.findIndex((rung) => rung.includes(csvTier))
}

/** Prerequisite check for a captain skill. Returns a reason when blocked. */
export function captainTierBlockReason(opts: {
  takenIds: string[]
  skill: officerSkillMeta
  metaById: Map<string, officerSkillMeta>
  aptitudeOf: (id: string) => string | undefined
}): string | null {
  const aptitude = opts.aptitudeOf(opts.skill.id)?.toLowerCase()
  if (!aptitude) return null
  const ladder = CAPTAIN_TIER_LADDERS[aptitude]
  if (!ladder) return null
  const rung = captainSkillRung(aptitude, opts.skill.tier)
  if (rung <= 0) return null
  let lower = 0
  let topTaken = 0
  for (const id of opts.takenIds) {
    if (opts.aptitudeOf(id)?.toLowerCase() !== aptitude) continue
    const meta = opts.metaById.get(id)
    if (!meta) continue
    const r = captainSkillRung(aptitude, meta.tier)
    if (r >= 0 && r < rung) lower += 1
    else if (
      r === rung &&
      rung === ladder.tiers.length - 1 &&
      id !== opts.skill.id
    )
      topTaken += 1
  }
  let need = ladder.requires[rung] ?? 0
  // 2nd capstone in the same aptitude costs +2 points in lower tiers
  // (6 lower + 2 capstones = 8 total in the aptitude).
  if (rung === ladder.tiers.length - 1 && topTaken >= 1)
    need += CAPTAIN_SECOND_CAPSTONE_EXTRA
  if (lower < need)
    return `Requires ${need} ${aptitude} ${need === 1 ? "point" : "points"} in lower tiers (${lower}/${need})`
  return null
}

/** Validate a skill pick: known, pickable, not duplicate, under cap.
 *  Captains additionally follow their aptitude tier ladders. */
export async function canPickSkill(
  officer: officer,
  skill: officerSkillMeta,
  caps: officerCaps = BASE_OFFICER_CAPS,
): Promise<string | null> {
  if (officer.skills.includes(skill.id)) return "Skill already taken"
  const maxSkills = maxSkillsForOfficer(officer, caps)
  if (officer.skills.length >= maxSkills) return `Max ${maxSkills} skills`
  const pickable =
    officer.type === "captain"
      ? await getPickableCaptainSkills()
      : await getPickableOfficerSkills()
  if (!pickable.some((s) => s.id === skill.id)) return "Not an officer skill"
  if (officer.type === "captain") {
    const metas = await getAllOfficerSkillMeta()
    const metaById = new Map(metas.map((m) => [m.id, m]))
    const defs = await Promise.all(
      [...officer.skills, skill.id].map((id) => getOfficerSkillDef(id)),
    )
    const aptitudeById = new Map<string, string>()
    ;[...officer.skills, skill.id].forEach((id, i) => {
      const gov = defs[i]?.governingAptitude
      if (gov) aptitudeById.set(id, gov)
    })
    return captainTierBlockReason({
      takenIds: officer.skills,
      skill,
      metaById,
      aptitudeOf: (id) => aptitudeById.get(id),
    })
  }
  return null
}

// ---- type switching / limits ----

/** Elite-skill cap for a commander type (captain skills can raise officers). */
export function maxEliteSkillsForType(
  type: officerType,
  caps: officerCaps = BASE_OFFICER_CAPS
): number {
  if (type === "captain") return Number.POSITIVE_INFINITY
  if (type === "officer") return OFFICER_BASE_MAX_ELITE_SKILLS + caps.officerElite
  return OFFICER_BASE_MAX_ELITE_SKILLS
}

export function getAiPortraits(): string[] {
  return getPortraitChoices()
    .filter((p) => p.group === "AI")
    .map((p) => p.file)
}

export function isAiPortrait(file: string | undefined): boolean {
  return !!file && getAiPortraits().includes(file)
}

export function randomAiPortrait(rand: () => number = Math.random): string {
  const portraits = getAiPortraits()
  return portraits.length ? pick(portraits, rand) : "portrait_ai1.png"
}

/**
 * Clamp a commander to a type's caps: level, skill count and elite count.
 * Keeps elite skills that are no longer taken out of the list. Name, portrait
 * and fixed fields (personality) are left to the caller, which may need async
 * data to reroll them.
 */
export function normalizeOfficerType(
  draft: officer,
  type: officerType,
  caps: officerCaps = BASE_OFFICER_CAPS
): officer {
  const level = Math.min(Math.max(1, draft.level), maxLevelForType(type, caps))
  const cap = Math.min(
    Math.max(1, level),
    maxSkillsForType(type, caps)
  )
  const skills = draft.skills.slice(0, cap)
  const maxElite = maxEliteSkillsForType(type, caps)
  const eliteSkills = draft.eliteSkills
    .filter((s) => skills.includes(s))
    .slice(0, Number.isFinite(maxElite) ? maxElite : undefined)
  return {
    ...draft,
    type,
    level,
    skills,
    eliteSkills,
    ...(type === "ai-core"
      ? { personality: "reckless", firstName: "AI", lastName: "Core" }
      : {}),
  }
}

/** Automated hulls cannot take on human crew, so they need an AI core. */
export function isAutomatedShip(ship: Pick<completeShip, "meta" | "stats">): boolean {
  if ((ship.meta.builtInMods ?? []).includes("automated")) return true
  const tags = Array.isArray(ship.stats.tags) ? ship.stats.tags : []
  return tags.some((t) => String(t).toLowerCase() === "automated")
}

/** Reason a commander type cannot command this ship, or null when allowed. */
export function commanderTypeError(
  type: officerType,
  ship: Pick<completeShip, "meta" | "stats"> | undefined
): string | null {
  if (!ship) return null
  if (type === "captain") return "Captains command the fleet, not a ship"
  if (isAutomatedShip(ship) && type !== "ai-core")
    return "Automated ships require an AI core commander"
  return null
}

/** Roster slots used by a commander: AI cores and humans use separate pools. */
export function officerPoolOf(type: officerType): "ai" | "human" {
  return type === "ai-core" ? "ai" : "human"
}

export function officerPoolCap(
  pool: "ai" | "human",
  caps: officerCaps = BASE_OFFICER_CAPS
): number {
  return pool === "ai" ? AI_CORE_FLEET_CAP : OFFICER_FLEET_CAP + caps.officerSlots
}
