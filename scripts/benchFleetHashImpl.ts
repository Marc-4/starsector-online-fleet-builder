// Bench: v2 vs v3 fleet hash lengths + round-trip / backward-compat checks.
// Executed via scripts/bench-fleet-hash.mjs (vite ssrLoadModule). Run: npm run bench:hash
import * as pako from "pako"
import {
  decodeFleet,
  decodeFleetEntries,
  encodeFleetToHash,
  encodeFleetToHashV2,
  encodeFleetToHashV4,
  type DecodedEntry
} from "../src/lib/fleetCodec"
import type { fleetEntry, officer } from "../src/types"

function toBase64Url(bytes: Uint8Array): string {
  let bin = ""
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function mkEntry(
  hullId: string,
  opts: { capacitors?: number; vents?: number; cr?: number; customName?: string; weapons?: Record<string, string>; fighters?: string[]; hullmods?: string[]; smods?: string[] } = {}
): fleetEntry {
  return {
    id: `bench-${hullId}`,
    ship: { meta: { hullId } as fleetEntry["ship"]["meta"], stats: {} as fleetEntry["ship"]["stats"] },
    cr: opts.cr ?? 70,
    capacitors: opts.capacitors ?? 0,
    vents: opts.vents ?? 0,
    customName: opts.customName ?? "",
    weapons: opts.weapons ?? {},
    fighters: opts.fighters ?? [],
    hullmods: opts.hullmods ?? [],
    smods: opts.smods ?? []
  }
}

const HULLMODS = ["heavyarmor", "blast_doors", "auxiliarythrusters", "targetingunit", "expanded_missile_racks", "hardenedshieldemitter", "stabilizedshieldemitter", "fluxcoil", "armoredweapons", "safetyoverrides", "comp_armor", "degraded_engines", "ill_advised"]

function mkHullmods(i: number, n: number): string[] {
  const out: string[] = []
  for (let k = 0; k < n; k++) out.push(HULLMODS[(i + k) % HULLMODS.length])
  return out
}

const WINGS = ["broadsword_wing", "longbow_wing", "dagger_wing", "piranha_wing", "thunder_wing", "gladius_wing", "wasp_wing", "talon_wing", "xyphos_wing", "spark_wing"]

function mkFighters(i: number, bays: number): string[] {
  const out: string[] = []
  for (let b = 0; b < bays; b++) {
    // leave some bays empty to exercise sparse/empty-bay encoding
    if ((i + b) % 4 === 3) out.push("")
    else out.push(WINGS[(i + b) % WINGS.length])
  }
  return out
}

const LONG_WEAPONS: Record<string, string> = {
  "WS 001": "tachyonlance",
  "WS 002": "tachyonlance",
  "WS 003": "squallmlrs",
  "WS 004": "squallmlrs",
  "WS 005": "heirloom",
  "WS 006": "heirloom",
  "WS 007": "devastator",
  "WS 008": "devastator",
  "WS 009": "hurricane",
  "WS 010": "hurricane",
  "WS 011": "ionpulser",
  "WS 012": "harpoonpod",
  "WS 013": "gravitonbeam",
  "WS 014": "gorgonpod",
  "WS 015": "cryoblaster",
  "WS 016": "cryoblaster",
  "WS 017": "ionpulser",
  "WS 018": "harpoonpod",
  "WS 019": "gravitonbeam",
  "WS 020": "locust"
}

function norm(e: DecodedEntry) {
  const fighters = [...(e.fighters ?? [])]
  while (fighters.length > 0 && !fighters[fighters.length - 1]) fighters.pop()
  // Mirror sanitizeHullmods: dedupe, preserve order, then sort for comparison.
  const hullmods = [...new Set(e.hullmods ?? [])].sort()
  const smods = [...new Set(e.smods ?? [])].sort()
  return { ...e, weapons: Object.fromEntries(Object.entries(e.weapons).sort(([a], [b]) => (a < b ? -1 : 1))), fighters, hullmods, smods }
}

function checkRoundTrip(label: string, fleet: fleetEntry[]): { v2: number; v3: number } {
  const v2 = encodeFleetToHashV2(fleet)
  const v3 = encodeFleetToHash(fleet)
  const back = decodeFleetEntries(`#fleet=${v3}`)
  const expected = fleet.map((e) =>
    norm({ hullId: e.ship.meta.hullId, capacitors: e.capacitors, vents: e.vents, cr: e.cr, customName: e.customName, weapons: e.weapons ?? {}, fighters: [...(e.fighters ?? [])], hullmods: [...(e.hullmods ?? [])], smods: [...(e.smods ?? [])] })
  )
  const actual = (back ?? []).map(norm)
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(`${ok ? "PASS" : "FAIL"} round-trip ${label} (v2 ${v2.length} chars, v3 ${v3.length} chars)`)
  if (!ok) {
    console.log("  expected:", JSON.stringify(expected).slice(0, 300))
    console.log("  actual:  ", JSON.stringify(actual).slice(0, 300))
    process.exitCode = 1
  }
  return { v2: v2.length, v3: v3.length }
}

const SKILLS = ["helmsmanship","combat_endurance","impact_mitigation","field_modulation","point_defense","target_analysis","ballistic_mastery","systems_expertise","missile_specialization","gunnery_implants","energy_weapon_mastery","ordnance_expert","polarized_armor","damage_control","wolfpack_tactics"]
const FIRSTS = ["Arcturus","Dawn","Lindsay","Istanu","Balze","Siddhartha","Cassandra","Maximilian"]
const LASTS = ["Sideris","Given-to-god","Balmat","Evdemar","Vance","Karr","Okafor","Reyes"]

function mkOfficer(i: number, type: officer["type"], skillCount: number): officer {
  const skills = Array.from({ length: skillCount }, (_, k) => SKILLS[(i + k) % SKILLS.length])
  return {
    id: `bench-${type}-${i}`,
    // unique first/last pairs so compression can't cheat by repeating names
    firstName: FIRSTS[i % FIRSTS.length],
    lastName: LASTS[Math.floor(i / FIRSTS.length) % LASTS.length],
    gender: i % 2 ? "f" : "m",
    portrait: ["portrait_hegemony01.png","portrait_pirate12.png","portrait_corporate05.png","portrait_ai2b.png"][i % 4],
    personality: ["steady","aggressive","cautious","reckless"][i % 4],
    type,
    level: type === "captain" ? 15 : type === "ai-core" ? 9 : 6,
    skills,
    eliteSkills: skills.slice(0, type === "captain" ? 4 : 1)
  }
}

function checkOfficerSize(label: string, fleet: fleetEntry[], officers: officer[], captain: officer | null): { v4: number; v5: number } {
  const v4 = encodeFleetToHashV4(fleet, officers, captain, fleet[0]?.id)
  const v5 = encodeFleetToHash(fleet, officers, captain, fleet[0]?.id)
  const decoded = decodeFleet(`#fleet=${v5}`)
  const ok =
    decoded !== null &&
    decoded.officers.length === officers.length &&
    (captain === null) === (decoded.captain === null) &&
    decoded.flagshipIndex === 0
  console.log(`${ok ? "PASS" : "FAIL"} officer round-trip ${label} (v4 ${v4.length} chars, v5 ${v5.length} chars)`)
  if (!ok) process.exitCode = 1
  return { v4: v4.length, v5: v5.length }
}

export async function run(): Promise<void> {
  // worst case: 30 DIFFERENT fitted hulls with distinct names/loadouts
  // (identical ships deflate well; diversity is what blows URLs up)
  const hulls = ["paragon", "onslaught", "conquest", "odyssey", "astral", "legion", "pegasus", "retribution", "invictus", "eagle", "champion", "falcon", "gryphon", "heron", "mora", "apogee", "aurora", "doom", "eradicator", "hammerhead", "sunder", "medusa", "shrike", "wolf", "lasher", "kite", "omen", "tempest", "hyperion", "afflictor"]
  const guns = ["tachyonlance", "squallmlrs", "hurricane", "locust", "devastator", "hellbore", "hephag", "mjolnir", "stormneedler", "mark9", "gravitonbeam", "ionpulser", "cryoblaster", "harpoonpod", "gorgonpod", "atropos", "reaper", "railgun", "arbalest", "lightneedler"]
  const worst: fleetEntry[] = hulls.map((hullId, i) => {
    const weapons: Record<string, string> = {}
    const nslots = 5 + (i % 16)
    for (let s = 1; s <= nslots; s++) weapons[`WS ${String(s).padStart(3, "0")}`] = guns[(i + s) % guns.length]
    return mkEntry(hullId, {
      capacitors: 5 + ((i * 7) % 40),
      vents: 5 + ((i * 11) % 40),
      cr: 60 + ((i * 13) % 41),
      customName: `ISS ${hullId} ${i + 1} “knife-fight”`,
      weapons,
      fighters: mkFighters(i, i % 7),
      hullmods: mkHullmods(i, i % 5)
    })
  })
  // typical: mixed fleet, partial fits
  const typical: fleetEntry[] = [
    mkEntry("paragon", { capacitors: 20, vents: 15, weapons: { "WS 001": "tachyonlance", "WS 003": "squallmlrs" }, hullmods: ["targetingunit", "heavyarmor"] }),
    mkEntry("eagle", { capacitors: 10, cr: 85, customName: "ISS Eagle", weapons: { "WS 001": "heavymauler", "WS 005": "arbalest" }, hullmods: ["blast_doors"] }),
    mkEntry("hammerhead", { vents: 10, weapons: { "WS 002": "railgun" } }),
    mkEntry("lasher", {}),
    mkEntry("kite", { customName: "scout" }),
    mkEntry("condor", { cr: 60, weapons: { "WS 001": "longbow" }, fighters: ["broadsword_wing", ""] }),
    mkEntry("astral", { capacitors: 12, vents: 12, cr: 100, customName: "ISS Carrier", weapons: LONG_WEAPONS, fighters: ["longbow_wing", "dagger_wing", "piranha_wing", "thunder_wing", "", "gladius_wing"] }),
    mkEntry("onslaught", { capacitors: 40, vents: 30, weapons: { "WS 001": "hellbore", "WS 010": "flak" } })
  ]
  // minimal: 30 bare frigates (defaults omitted)
  const minimal: fleetEntry[] = Array.from({ length: 30 }, () => mkEntry("lasher"))
  // edge: unknown modded ids + non-WS slot + empty name
  const edge: fleetEntry[] = [
    mkEntry("my_modded_hull", { capacitors: 5, customName: "Müller’s Pride ☄", weapons: { "WS 001": "my_modded_gun", "CUSTOM_SLOT_A": "lightmg" }, fighters: ["my_modded_wing", "", "broadsword_wing"], hullmods: ["my_modded_hullmod", "heavyarmor", "heavyarmor"] }),
    mkEntry("eagle", { cr: 0, weapons: {} })
  ]
  // hullmods: mod-heavy stress case (d-mods, dupes, unknown ids)
  const modded: fleetEntry[] = [
    mkEntry("onslaught", { hullmods: [...HULLMODS] }),
    mkEntry("lasher", { hullmods: ["comp_armor", "comp_armor", "degraded_engines"] }),
    mkEntry("my_modded_hull", { hullmods: ["my_modded_hullmod", "targetingunit"] }),
    mkEntry("eagle", {})
  ]
  // smods: built-in moves stay disjoint and round-trip
  const smodded: fleetEntry[] = [
    mkEntry("paragon", { hullmods: ["targetingunit"], smods: ["heavyarmor", "blast_doors"] }),
    mkEntry("eagle", { smods: ["blast_doors", "auxiliarythrusters", "targetingunit"] }),
    mkEntry("lasher", {})
  ]
  // carriers: fighter-heavy stress case (full bays, trailing empties, modded wing)
  const carriers: fleetEntry[] = [
    mkEntry("astral", { fighters: ["longbow_wing", "dagger_wing", "piranha_wing", "thunder_wing", "gladius_wing", "wasp_wing"] }),
    mkEntry("heron", { fighters: ["broadsword_wing", "broadsword_wing", ""] }),
    mkEntry("mora", { fighters: ["xyphos_wing", "spark_wing"] }),
    mkEntry("legion", { fighters: ["my_modded_wing", "", "", "talon_wing"] })
  ]

  const w = checkRoundTrip("worst-case 30 diverse fitted ships", worst)
  const t = checkRoundTrip("typical 8-ship fleet", typical)
  const m = checkRoundTrip("minimal 30x bare lasher", minimal)
  const e = checkRoundTrip("modded/edge", edge)
  const c = checkRoundTrip("carrier 4-ship fighter-heavy", carriers)
  const h = checkRoundTrip("hullmod-heavy 4-ship", modded)
  const s = checkRoundTrip("smod 3-ship", smodded)

  // officers: full roster + captain, then the maximum roster
  const captain = mkOfficer(0, "captain", 15)
  const fullOfficers = [
    ...Array.from({ length: 8 }, (_, i) => mkOfficer(i, "officer", 5)),
    mkOfficer(0, "ai-core", 9)
  ]
  const maxOfficers = [
    ...Array.from({ length: 10 }, (_, i) => mkOfficer(i, "officer", 6)),
    ...Array.from({ length: 15 }, (_, i) => mkOfficer(i, "ai-core", 9))
  ]
  const fullOfficerLen = checkOfficerSize("30 ships + 9 officers + captain", worst, fullOfficers, captain)
  const maxOfficerLen = checkOfficerSize("30 ships + max roster + captain", worst, maxOfficers, captain)

  const empty = encodeFleetToHash([])
  const emptyBack = decodeFleetEntries(empty)
  console.log(`${Array.isArray(emptyBack) && emptyBack.length === 0 ? "PASS" : "FAIL"} round-trip empty fleet (${empty.length} chars)`)

  // backward compat: hand-built v1 + old-style v2 payloads (full keys, default level)
  const v1hash = toBase64Url(pako.deflate(JSON.stringify({ v: 1, f: ["paragon", "eagle"] })))
  const v1 = decodeFleetEntries(v1hash)
  console.log(`${v1?.length === 2 && v1[0].hullId === "paragon" ? "PASS" : "FAIL"} decode v1 link`)
  const v2hash = toBase64Url(
    pako.deflate(JSON.stringify({ v: 2, f: [{ h: "eagle", c: 10, v: 5, cr: 85, n: "Old", w: { "WS 001": "railgun" } }] }))
  )
  const v2 = decodeFleetEntries(v2hash)
  const v2ok = v2?.length === 1 && v2[0].hullId === "eagle" && v2[0].capacitors === 10 && v2[0].customName === "Old"
  console.log(`${v2ok ? "PASS" : "FAIL"} decode legacy v2 link`)
  console.log(`${decodeFleetEntries("###") === null ? "PASS" : "FAIL"} decode garbage -> null`)

  console.log("\n--- lengths (URL chars) ---")
  for (const [label, r] of [["worst", w], ["typical", t], ["minimal", m], ["edge", e], ["carriers", c], ["hullmods", h], ["smods", s]] as const) {
    const pct = Math.round((1 - r.v3 / r.v2) * 100)
    console.log(`${label}: v2=${r.v2} v3=${r.v3} (-${pct}%)`)
  }
  console.log(`officers full: v4=${fullOfficerLen.v4} v5=${fullOfficerLen.v5}`)
  console.log(`officers max:  v4=${maxOfficerLen.v4} v5=${maxOfficerLen.v5}`)
}
