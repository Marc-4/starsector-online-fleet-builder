import * as pako from "pako"
import type { fleetEntry, officer, officerType, ship, shipStats } from "#/types"
import { getShipStats } from "./csvParser"
import {
  HULL_IDS,
  HULLMOD_IDS,
  NAME_IDS,
  PERSONALITY_IDS,
  PORTRAIT_IDS,
  SKILL_IDS,
  WEAPON_IDS,
  WING_IDS
} from "./fleetDicts"
import { newFleetId } from "./id"

type EntryPayload = { h: string; c?: number; v?: number; cr?: number; n?: string; w?: Record<string, string>; fg?: string[]; hm?: string[]; sm?: string[] }
type PayloadV1 = { v: 1; f: string[] }
type PayloadV2 = { v: 2; f: EntryPayload[] }
type Payload = PayloadV1 | PayloadV2

export type DecodedEntry = { hullId: string; capacitors: number; vents: number; cr: number; customName: string; weapons: Record<string, string>; fighters: string[]; hullmods: string[]; smods: string[]; assignedOfficerIndex?: number }
/** Officer without its session id; ids are regenerated on hydrate. */
export type DecodedOfficer = Omit<officer, "id">
export type DecodedFleet = {
  entries: DecodedEntry[]
  officers: DecodedOfficer[]
  captain: DecodedOfficer | null
  /** Index into `entries` of the fleet captain's ship (flagship). */
  flagshipIndex: number | null
}
export type HydratedFleet = {
  fleet: fleetEntry[]
  officers: officer[]
  captain: officer | null
  flagshipId?: string
}

const DEFAULT_CR = 70

function toBase64Url(bytes: Uint8Array): string {
  let bin = ""
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function fromBase64Url(s: string): Uint8Array {
  let b64 = s.replace(/-/g, "+").replace(/_/g, "/")
  const pad = b64.length % 4
  if (pad) b64 += "=".repeat(4 - pad)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function deflateHash(bytes: Uint8Array): string {
  return toBase64Url(pako.deflate(bytes, { level: 9 }))
}

// ---------------------------------------------------------------------------
// v2 (legacy encoder, kept for measurement; decoders still read v1/v2 links)
// ---------------------------------------------------------------------------

export function encodeFleetToHashV2(fleet: fleetEntry[]): string {
  const payload: PayloadV2 = {
    v: 2,
    f: fleet.map((e) => ({
      h: e.ship.meta.hullId,
      ...(e.capacitors ? { c: e.capacitors } : {}),
      ...(e.vents ? { v: e.vents } : {}),
      ...(e.cr !== undefined && e.cr !== DEFAULT_CR ? { cr: e.cr } : {}),
      n: e.customName || undefined,
      w:
        e.weapons && Object.keys(e.weapons).length > 0 ? e.weapons : undefined,
      fg: e.fighters?.some(Boolean) ? e.fighters : undefined,
      hm: e.hullmods && e.hullmods.length > 0 ? e.hullmods : undefined,
      sm: e.smods && e.smods.length > 0 ? e.smods : undefined,
    })),
  }
  return deflateHash(new TextEncoder().encode(JSON.stringify(payload)))
}

// ---------------------------------------------------------------------------
// v3: binary payload, dictionary indexes + slot numbers, then deflate.
// Layout: [0x03][shipCount varint][entries...]
// entry: [flags][hullRef][caps?][vents?][cr?][name?][weapons?]
// flags: 0x01 name, 0x02 cr!=70, 0x04 caps/vents, 0x08 weapons
// hullRef/weaponRef: varint table index; index == table length -> raw string
//   (varint utf8-length + bytes). weapons: varint count + [slot][weaponRef].
// slot: 1 byte "WS NNN" number, or 0xFF followed by a raw slot id string.
// weapons: varint count, then either sparse [slot][weaponRef] pairs,
// or  when slots are contiguous (FLAG_DENSE) — [startSlot][weaponRef...].
// ---------------------------------------------------------------------------

const V3_TAG = 0x03
// v4 = officer roster + per-ship commander index + fleet captain, then the
// exact v3 ship block. Layout:
// [0x04][officerCount][officers...][v3 ship block][officerIdx+1 per ship]
// [captain? 0/1][captain...]
const V4_TAG = 0x04
// v5 = same container as v4, with a compact officer payload:
// head byte packs type(2) + gender(1) + level(4), names are dictionary refs,
// and elite skills are a bitmask over the taken skills.
const V5_TAG = 0x05
type OfficerEncoding = 4 | 5
const OFFICER_TYPE_ORDER: officerType[] = ["officer", "captain", "ai-core"]
const MAX_OFFICERS = 64
const MAX_SKILLS_PER_OFFICER = 32
const SLOT_RAW_SENTINEL = 0xff
const FLAG_NAME = 0x01
const FLAG_CR = 0x02
const FLAG_FLUX = 0x04
const FLAG_WEAPONS = 0x08
const FLAG_DENSE_WEAPONS = 0x10
const FLAG_FIGHTERS = 0x20
const FLAG_HULLMODS = 0x40
const FLAG_SMODS = 0x80
const MAX_FIGHTER_BAYS = 32
const MAX_HULLMODS_PER_SHIP = 32
const MAX_SMODS_PER_SHIP = 3

// Upper bounds against corrupt input
const MAX_SHIPS = 512
const MAX_WEAPONS_PER_SHIP = 256
const MAX_STR_BYTES = 1 << 20

const hullIndex = new Map(HULL_IDS.map((id, i) => [id, i]))
const weaponIndex = new Map(WEAPON_IDS.map((id, i) => [id, i]))
const wingIndex = new Map(WING_IDS.map((id, i) => [id, i]))
const hullmodIndex = new Map(HULLMOD_IDS.map((id, i) => [id, i]))
const skillIndex = new Map(SKILL_IDS.map((id, i) => [id, i]))
const portraitIndex = new Map(PORTRAIT_IDS.map((id, i) => [id, i]))
const personalityIndex = new Map(PERSONALITY_IDS.map((id, i) => [id, i]))
const nameIndex = new Map(NAME_IDS.map((id, i) => [id, i]))
const textEncoder = new TextEncoder()

function writeVarint(out: number[], v: number): void {
  v >>>= 0
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80)
    v >>>= 7
  }
  out.push(v)
}

function writeString(out: number[], s: string): void {
  const bytes = textEncoder.encode(s)
  writeVarint(out, bytes.length)
  for (const b of bytes) out.push(b)
}

// Table index, or table length + inline string when unknown (modded ids).
function writeRef(out: number[], index: Map<string, number>, tableLength: number, value: string): void {
  const idx = index.get(value)
  if (idx === undefined) {
    writeVarint(out, tableLength)
    writeString(out, value)
  } else {
    writeVarint(out, idx)
  }
}

function slotIdToNum(slotId: string): number {
  const m = /^WS (\d{1,3})$/.exec(slotId)
  if (!m) return -1
  const n = Number(m[1])
  return n >= SLOT_RAW_SENTINEL ? -1 : n
}

function slotNumToId(n: number): string {
  return `WS ${String(n).padStart(3, "0")}`
}

function clampInt(v: unknown, fallback: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : fallback
  return Math.max(0, Math.min(255, n))
}

class V3Reader {
  pos = 0
  constructor(private bytes: Uint8Array) {}

  u8(): number {
    if (this.pos >= this.bytes.length) throw new Error("v3: truncated")
    return this.bytes[this.pos++]
  }

  varint(): number {
    let shift = 0
    let result = 0
    for (let i = 0; i < 5; i++) {
      const b = this.u8()
      result |= (b & 0x7f) << shift
      if ((b & 0x80) === 0) return result >>> 0
      shift += 7
    }
    throw new Error("v3: bad varint")
  }

  raw(length: number): Uint8Array {
    if (length < 0 || length > MAX_STR_BYTES || this.pos + length > this.bytes.length) {
      throw new Error("v3: bad length")
    }
    const start = this.pos
    this.pos += length
    return this.bytes.slice(start, this.pos)
  }

  str(): string {
    return new TextDecoder().decode(this.raw(this.varint()))
  }

  ref(table: string[]): string {
    const idx = this.varint()
    if (idx < table.length) return table[idx]
    if (idx === table.length) {
      const s = this.str()
      if (!s) throw new Error("v3: empty ref")
      return s
    }
    throw new Error("v3: ref out of range")
  }

  get done(): boolean {
    return this.pos === this.bytes.length
  }
}

/** v3 ship block: ship count followed by every entry. Shared with v4. */
function encodeShipBlock(out: number[], fleet: fleetEntry[]): void {
  writeVarint(out, fleet.length)
  for (const e of fleet) {
    const capacitors = clampInt(e.capacitors, 0)
    const vents = clampInt(e.vents, 0)
    const cr = clampInt(e.cr, DEFAULT_CR)
    const name = e.customName ?? ""
    const pairs: { num: number; rawSlot: string; weapon: string }[] = []
    for (const [slotId, weaponId] of Object.entries(e.weapons ?? {})) {
      if (typeof weaponId !== "string" || !weaponId) continue
      if (typeof slotId !== "string" || !slotId) continue
      pairs.push({ num: slotIdToNum(slotId), rawSlot: slotId, weapon: weaponId })
    }
    pairs.sort((a, b) => (a.num === b.num ? (a.rawSlot < b.rawSlot ? -1 : 1) : a.num - b.num))
    const dense =
      pairs.length >= 2 &&
      pairs.every((p) => p.num >= 0) &&
      pairs.every((p, i) => i === 0 || p.num === pairs[i - 1].num + 1)

    // Trim trailing empty bays so bay positions survive without bloat
    const rawFighters = (e.fighters ?? []).map((f) => (typeof f === "string" ? f : ""))
    while (rawFighters.length > 0 && !rawFighters[rawFighters.length - 1]) rawFighters.pop()
    const fighters = rawFighters
    const hullmods = (e.hullmods ?? []).filter(
      (h): h is string => typeof h === "string" && !!h
    )
    // S-mods are stored disjoint from hullmods (built-in moves the id over).
    // Tolerate overlap from older/corrupt payloads by preferring smods.
    const smodSet = new Set(
      (e.smods ?? []).filter(
        (h): h is string => typeof h === "string" && !!h
      )
    )
    const smods = [...smodSet]
    const cleanHullmods = hullmods.filter((h) => !smodSet.has(h))
    let flags = 0
    if (name) flags |= FLAG_NAME
    if (cr !== DEFAULT_CR) flags |= FLAG_CR
    if (capacitors !== 0 || vents !== 0) flags |= FLAG_FLUX
    if (pairs.length > 0) flags |= FLAG_WEAPONS
    if (dense) flags |= FLAG_DENSE_WEAPONS
    if (fighters.length > 0) flags |= FLAG_FIGHTERS
    if (cleanHullmods.length > 0) flags |= FLAG_HULLMODS
    if (smods.length > 0) flags |= FLAG_SMODS
    out.push(flags)

    writeRef(out, hullIndex, HULL_IDS.length, e.ship.meta.hullId)
    if (flags & FLAG_FLUX) out.push(capacitors, vents)
    if (flags & FLAG_CR) out.push(cr)
    if (flags & FLAG_NAME) writeString(out, name)
    if (flags & FLAG_WEAPONS) {
      if (dense) {
        out.push(pairs[0].num)
        writeVarint(out, pairs.length)
        for (const p of pairs) writeRef(out, weaponIndex, WEAPON_IDS.length, p.weapon)
      } else {
        writeVarint(out, pairs.length)
        for (const p of pairs) {
          if (p.num < 0) {
            out.push(SLOT_RAW_SENTINEL)
            writeString(out, p.rawSlot)
          } else {
            out.push(p.num)
          }
          writeRef(out, weaponIndex, WEAPON_IDS.length, p.weapon)
        }
      }
    }
    if (flags & FLAG_FIGHTERS) {
      // 0 = empty bay, dictIdx+1 = known wing, WING_IDS.length+1 + string = raw
      writeVarint(out, fighters.length)
      for (const f of fighters) {
        if (!f) {
          writeVarint(out, 0)
          continue
        }
        const idx = wingIndex.get(f)
        if (idx === undefined) {
          writeVarint(out, WING_IDS.length + 1)
          writeString(out, f)
        } else {
          writeVarint(out, idx + 1)
        }
      }
    }
    if (flags & FLAG_HULLMODS) {
      writeVarint(out, cleanHullmods.length)
      for (const h of cleanHullmods) {
        writeRef(out, hullmodIndex, HULLMOD_IDS.length, h)
      }
    }
    if (flags & FLAG_SMODS) {
      writeVarint(out, smods.length)
      for (const h of smods) {
        writeRef(out, hullmodIndex, HULLMOD_IDS.length, h)
      }
    }
  }
}

function uniqueStrings(values: unknown, cap: number): string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const v of values) {
    if (typeof v !== "string" || !v || seen.has(v)) continue
    seen.add(v)
    out.push(v)
    if (out.length >= cap) break
  }
  return out
}

function encodeOfficer(
  out: number[],
  o: officer,
  version: OfficerEncoding
): void {
  const typeIdx = Math.max(0, OFFICER_TYPE_ORDER.indexOf(o.type ?? "officer"))
  const level = clampInt(o.level, 1)
  const typeAndGender = (typeIdx & 0x03) | (o.gender === "f" ? 0x04 : 0)
  if (version === 4) {
    out.push(typeAndGender)
    out.push(level)
  } else {
    // v5: type(2 bits) + gender(1) + level(4)
    out.push(typeAndGender | ((level & 0x0f) << 3))
  }
  writeRef(
    out,
    personalityIndex,
    PERSONALITY_IDS.length,
    o.personality || PERSONALITY_IDS[0] || "steady"
  )
  writeRef(
    out,
    portraitIndex,
    PORTRAIT_IDS.length,
    o.portrait || PORTRAIT_IDS[0] || "portrait_generic.png"
  )
  if (version === 4) {
    writeString(out, o.firstName ?? "")
    writeString(out, o.lastName ?? "")
  } else {
    writeRef(out, nameIndex, NAME_IDS.length, o.firstName || NAME_IDS[0] || "John")
    writeRef(out, nameIndex, NAME_IDS.length, o.lastName || NAME_IDS[0] || "Smith")
  }
  const skills = uniqueStrings(o.skills, MAX_SKILLS_PER_OFFICER)
  writeVarint(out, skills.length)
  for (const s of skills) writeRef(out, skillIndex, SKILL_IDS.length, s)
  const elites = uniqueStrings(o.eliteSkills, MAX_SKILLS_PER_OFFICER).filter(
    (s) => skills.includes(s)
  )
  if (version === 4) {
    writeVarint(out, elites.length)
    for (const s of elites) writeRef(out, skillIndex, SKILL_IDS.length, s)
  } else {
    // v5: elite skills are a bitmask over `skills`
    const mask = new Uint8Array(Math.ceil(skills.length / 8))
    for (const s of elites) {
      const i = skills.indexOf(s)
      if (i >= 0) mask[i >> 3] |= 1 << (i & 7)
    }
    for (const b of mask) out.push(b)
  }
}

function encodeFleetPayload(
  version: OfficerEncoding,
  fleet: fleetEntry[],
  officers: officer[],
  captain: officer | null,
  flagshipId?: string
): Uint8Array {
  const out: number[] = [version === 4 ? V4_TAG : V5_TAG]
  writeVarint(out, officers.length)
  for (const o of officers) encodeOfficer(out, o, version)
  encodeShipBlock(out, fleet)
  const indexById = new Map(officers.map((o, i) => [o.id, i]))
  for (const e of fleet) {
    const idx = e.assignedOfficerId ? indexById.get(e.assignedOfficerId) : undefined
    writeVarint(out, idx === undefined ? 0 : idx + 1)
  }
  if (captain) {
    out.push(1)
    encodeOfficer(out, captain, version)
  } else {
    out.push(0)
  }
  const flagshipIndex = flagshipId
    ? fleet.findIndex((e) => e.id === flagshipId)
    : -1
  writeVarint(out, flagshipIndex >= 0 ? flagshipIndex + 1 : 0)
  return Uint8Array.from(out)
}

function decodeShipBlock(r: V3Reader): DecodedEntry[] {
  const count = r.varint()
  if (count > MAX_SHIPS) throw new Error("v3: too many ships")
  const out: DecodedEntry[] = []
  for (let i = 0; i < count; i++) {
    const flags = r.u8()
    if (flags & ~0xff) throw new Error("v3: bad flags")
    if (flags & FLAG_DENSE_WEAPONS && !(flags & FLAG_WEAPONS)) throw new Error("v3: bad flags")
    const hullId = r.ref(HULL_IDS)
    let capacitors = 0
    let vents = 0
    if (flags & FLAG_FLUX) {
      capacitors = r.u8()
      vents = r.u8()
    }
    const cr = flags & FLAG_CR ? Math.min(r.u8(), 100) : DEFAULT_CR
    const customName = flags & FLAG_NAME ? r.str() : ""
    const weapons: Record<string, string> = {}
    if (flags & FLAG_WEAPONS) {
      const dense = (flags & FLAG_DENSE_WEAPONS) !== 0
      let slot = -1
      if (dense) {
        slot = r.u8()
        if (slot === SLOT_RAW_SENTINEL) throw new Error("v3: bad dense slot")
      }
      const n = r.varint()
      if (n === 0 || n > MAX_WEAPONS_PER_SHIP) throw new Error("v3: bad weapon count")
      if (dense && slot + n > SLOT_RAW_SENTINEL) throw new Error("v3: bad dense range")
      for (let k = 0; k < n; k++) {
        let slotId: string
        if (dense) {
          slotId = slotNumToId(slot + k)
        } else {
          const slotByte = r.u8()
          slotId = slotByte === SLOT_RAW_SENTINEL ? r.str() : slotNumToId(slotByte)
        }
        const weaponId = r.ref(WEAPON_IDS)
        if (slotId && weaponId) weapons[slotId] = weaponId
      }
    }
    const fighters: string[] = []
    if (flags & FLAG_FIGHTERS) {
      const n = r.varint()
      if (n === 0 || n > MAX_FIGHTER_BAYS) throw new Error("v3: bad fighter count")
      for (let k = 0; k < n; k++) {
        const v = r.varint()
        if (v === 0) fighters.push("")
        else if (v <= WING_IDS.length) fighters.push(WING_IDS[v - 1])
        else if (v === WING_IDS.length + 1) fighters.push(r.str())
        else throw new Error("v3: bad wing ref")
      }
    }
    const hullmods: string[] = []
    if (flags & FLAG_HULLMODS) {
      const n = r.varint()
      if (n === 0 || n > MAX_HULLMODS_PER_SHIP) throw new Error("v3: bad hullmod count")
      for (let k = 0; k < n; k++) hullmods.push(r.ref(HULLMOD_IDS))
    }
    const smods: string[] = []
    if (flags & FLAG_SMODS) {
      const n = r.varint()
      if (n === 0 || n > MAX_SMODS_PER_SHIP) throw new Error("v3: bad smod count")
      for (let k = 0; k < n; k++) smods.push(r.ref(HULLMOD_IDS))
    }
    out.push({ hullId, capacitors, vents, cr, customName, weapons, fighters, hullmods, smods })
  }
  return out
}

function decodeV3(bytes: Uint8Array): DecodedEntry[] {
  const r = new V3Reader(bytes)
  if (r.u8() !== V3_TAG) throw new Error("v3: bad tag")
  const entries = decodeShipBlock(r)
  if (!r.done) throw new Error("v3: trailing bytes")
  return entries
}

function decodeOfficer(r: V3Reader, version: OfficerEncoding): DecodedOfficer {
  const head = r.u8()
  const type = OFFICER_TYPE_ORDER[head & 0x03] ?? "officer"
  const gender = head & 0x04 ? "f" : "m"
  const level =
    version === 4
      ? Math.min(Math.max(1, r.u8()), 15)
      : Math.min(Math.max(1, (head >> 3) & 0x0f), 15)
  const personality = r.ref(PERSONALITY_IDS)
  const portrait = r.ref(PORTRAIT_IDS)
  const firstName = version === 4 ? r.str() : r.ref(NAME_IDS)
  const lastName = version === 4 ? r.str() : r.ref(NAME_IDS)
  const skillCount = r.varint()
  if (skillCount > MAX_SKILLS_PER_OFFICER)
    throw new Error(`v${version}: too many skills`)
  const skills: string[] = []
  for (let i = 0; i < skillCount; i++) skills.push(r.ref(SKILL_IDS))
  const eliteSkills: string[] = []
  if (version === 4) {
    const eliteCount = r.varint()
    if (eliteCount > MAX_SKILLS_PER_OFFICER)
      throw new Error("v4: too many elite skills")
    for (let i = 0; i < eliteCount; i++) {
      const id = r.ref(SKILL_IDS)
      if (skills.includes(id) && !eliteSkills.includes(id)) eliteSkills.push(id)
    }
  } else {
    // v5: elite bitmask over `skills`
    const maskBytes = Math.ceil(skillCount / 8)
    const mask: number[] = []
    for (let i = 0; i < maskBytes; i++) mask.push(r.u8())
    for (let i = 0; i < skillCount; i++) {
      if (mask[i >> 3] & (1 << (i & 7))) eliteSkills.push(skills[i])
    }
  }
  return {
    firstName,
    lastName,
    gender,
    portrait,
    personality,
    type,
    level,
    skills,
    eliteSkills
  }
}

function decodeFleetPayload(
  bytes: Uint8Array,
  version: OfficerEncoding
): DecodedFleet {
  const r = new V3Reader(bytes)
  const tag = version === 4 ? V4_TAG : V5_TAG
  if (r.u8() !== tag) throw new Error(`v${version}: bad tag`)
  const officerCount = r.varint()
  if (officerCount > MAX_OFFICERS)
    throw new Error(`v${version}: too many officers`)
  const officers: DecodedOfficer[] = []
  for (let i = 0; i < officerCount; i++)
    officers.push(decodeOfficer(r, version))
  const entries = decodeShipBlock(r)
  for (const entry of entries) {
    const idx = r.varint()
    if (idx > 0 && idx <= officers.length) entry.assignedOfficerIndex = idx - 1
  }
  const hasCaptain = r.u8()
  if (hasCaptain > 1) throw new Error(`v${version}: bad captain flag`)
  const captain = hasCaptain === 1 ? decodeOfficer(r, version) : null
  // Flagship index was added after the first v4 links; decode it only when
  // present so older links keep working.
  let flagshipIndex: number | null = null
  if (!r.done) {
    const idx = r.varint()
    if (idx > 0 && idx <= entries.length) flagshipIndex = idx - 1
  }
  if (!r.done) throw new Error(`v${version}: trailing bytes`)
  return { entries, officers, captain, flagshipIndex }
}

export function encodeFleetToHash(
  fleet: fleetEntry[],
  officers: officer[] = [],
  captain: officer | null = null,
  flagshipId?: string
): string {
  return deflateHash(
    encodeFleetPayload(5, fleet, officers, captain, flagshipId)
  )
}

/** Legacy v4 encoder (unoptimized officer payload), kept for compat tests. */
export function encodeFleetToHashV4(
  fleet: fleetEntry[],
  officers: officer[] = [],
  captain: officer | null = null,
  flagshipId?: string
): string {
  return deflateHash(
    encodeFleetPayload(4, fleet, officers, captain, flagshipId)
  )
}

/** Legacy v3 encoder (ships only), kept for backward-compat tests/benchmarks. */
export function encodeFleetToHashV3(fleet: fleetEntry[]): string {
  const out: number[] = [V3_TAG]
  encodeShipBlock(out, fleet)
  return deflateHash(Uint8Array.from(out))
}

export function decodeFleetIds(hash: string): string[] | null {
  const entries = decodeFleetEntries(hash)
  return entries ? entries.map((e) => e.hullId) : null
}

export function decodeFleetEntries(hash: string): DecodedEntry[] | null {
  return decodeFleet(hash)?.entries ?? null
}

export function decodeFleet(hash: string): DecodedFleet | null {
  try {
    let raw = hash.trim()
    if (raw.startsWith("#")) raw = raw.slice(1)
    if (raw.startsWith("fleet=")) raw = raw.slice(6)
    if (!raw) return null
    const bytes = fromBase64Url(raw)
    const inflated = pako.inflate(bytes)
    if (inflated.length >= 2 && inflated[0] === V3_TAG)
      return {
        entries: decodeV3(inflated),
        officers: [],
        captain: null,
        flagshipIndex: null
      }
    if (inflated.length >= 2 && inflated[0] === V4_TAG)
      return decodeFleetPayload(inflated, 4)
    if (inflated.length >= 2 && inflated[0] === V5_TAG)
      return decodeFleetPayload(inflated, 5)
    const json = new TextDecoder().decode(inflated)
    const parsed = JSON.parse(json) as Payload
    if (parsed.v === 2 && Array.isArray(parsed.f)) {
      // v2: array of objects
      const out: DecodedEntry[] = []
      for (const e of parsed.f as EntryPayload[]) {
        if (typeof e?.h !== "string") continue
        out.push({
          hullId: e.h,
          capacitors: typeof e.c === "number" ? e.c : 0,
          vents: typeof e.v === "number" ? e.v : 0,
          cr: typeof e.cr === "number" ? e.cr : 70,
          customName: typeof e.n === "string" ? e.n : "",
          weapons: sanitizeWeapons(e.w),
          fighters: sanitizeFighters(e.fg),
          hullmods: sanitizeHullmods(e.hm),
          smods: sanitizeSmods(e.sm),
        })
      }
      return { entries: out, officers: [], captain: null, flagshipIndex: null }
    }
    if (parsed.v === 1 && Array.isArray((parsed as PayloadV1).f)) {
      // v1 backward compat: only hullIds
      const entries = (parsed as PayloadV1).f
        .filter((x) => typeof x === "string")
        .map((hullId) => ({ hullId, capacitors: 0, vents: 0, cr: 70, customName: "", weapons: {}, fighters: [], hullmods: [], smods: [] }))
      return { entries, officers: [], captain: null, flagshipIndex: null }
    }
    return null
  } catch {
    return null
  }
}

export function hydrateFleet(
  ids: string[] | DecodedEntry[],
  allShips: ship[],
  allStats: shipStats[],
  roster: DecodedOfficer[] = [],
  captain: DecodedOfficer | null = null,
  flagshipIndex: number | null = null
): HydratedFleet {
  const entries: DecodedEntry[] =
    ids.length === 0
      ? []
      : typeof ids[0] === "string"
        ? (ids as string[]).map((hullId) => ({ hullId, capacitors: 0, vents: 0, cr: 70, customName: "", weapons: {}, fighters: [], hullmods: [], smods: [] }))
        : (ids as DecodedEntry[])
  const shipById = new Map(allShips.map((s) => [s.hullId, s]))
  const officers: officer[] = roster.map((o) => ({ ...o, id: crypto.randomUUID() }))
  // An officer can only command one ship; drop duplicate references from
  // hand-edited or corrupt links rather than cloning the officer.
  const usedOfficerIndexes = new Set<number>()
  const out: fleetEntry[] = []
  // Entries with unknown hulls are skipped, so map input index -> new id
  // before resolving the flagship index.
  const idByInputIndex = new Map<number, string>()
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const { hullId, capacitors, vents, cr, customName, weapons, fighters, hullmods, smods } = entry
    const meta = shipById.get(hullId)
    if (!meta) {
      console.warn(`hydrateFleet: unknown hullId ${hullId}`)
      continue
    }
    const stats = getShipStats({ ship: meta, shipStats: allStats })
    if (!stats) {
      console.warn(`hydrateFleet: missing stats for ${hullId}`)
      continue
    }
    const cleanSmods = sanitizeSmods(smods)
    const smodSet = new Set(cleanSmods)
    const cleanHullmods = sanitizeHullmods(hullmods).filter(
      (h) => !smodSet.has(h)
    )
    let assignedOfficerId: string | undefined
    const officerIndex = entry.assignedOfficerIndex
    if (
      officerIndex !== undefined &&
      officerIndex >= 0 &&
      officerIndex < officers.length &&
      !usedOfficerIndexes.has(officerIndex)
    ) {
      usedOfficerIndexes.add(officerIndex)
      assignedOfficerId = officers[officerIndex].id
    }
    const id = newFleetId()
    idByInputIndex.set(i, id)
    out.push({
      id,
      ship: { meta, stats },
      cr,
      capacitors,
      vents,
      customName,
      weapons,
      fighters,
      hullmods: cleanHullmods,
      smods: cleanSmods,
      ...(assignedOfficerId ? { assignedOfficerId } : {})
    })
  }
  const flagshipId =
    flagshipIndex != null ? idByInputIndex.get(flagshipIndex) : undefined
  return {
    fleet: out,
    officers,
    captain: captain ? { ...captain, id: crypto.randomUUID() } : null,
    ...(flagshipId ? { flagshipId } : {})
  }
}

function sanitizeFighters(fg: unknown): string[] {
  if (!Array.isArray(fg)) return []
  const out = fg.slice(0, MAX_FIGHTER_BAYS).map((x) => (typeof x === "string" ? x : ""))
  while (out.length > 0 && !out[out.length - 1]) out.pop()
  return out
}

function sanitizeHullmods(hm: unknown): string[] {
  if (!Array.isArray(hm)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const x of hm.slice(0, MAX_HULLMODS_PER_SHIP)) {
    if (typeof x !== "string" || !x || seen.has(x)) continue
    seen.add(x)
    out.push(x)
  }
  return out
}

function sanitizeSmods(sm: unknown): string[] {
  if (!Array.isArray(sm)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const x of sm.slice(0, MAX_SMODS_PER_SHIP)) {
    if (typeof x !== "string" || !x || seen.has(x)) continue
    seen.add(x)
    out.push(x)
  }
  return out
}

function sanitizeWeapons(w: unknown): Record<string, string> {
  if (typeof w !== "object" || w === null) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(w as Record<string, unknown>)) {
    if (typeof k === "string" && typeof v === "string") out[k] = v
  }
  return out
}
