import { describe, expect, it } from "vitest"
import type { fleetEntry, officer } from "#/types"
import {
  decodeFleet,
  encodeFleetToHash,
  encodeFleetToHashV3,
  encodeFleetToHashV4,
  hydrateFleet
} from "./fleetCodec"

function shipEntry(id: string, hullId = "wolf"): fleetEntry {
  return {
    id,
    ship: {
      meta: { hullId } as fleetEntry["ship"]["meta"],
      stats: {} as fleetEntry["ship"]["stats"]
    },
    cr: 70,
    capacitors: 0,
    vents: 0,
    customName: "",
    weapons: {},
    fighters: [],
    hullmods: [],
    smods: []
  }
}

function decodeOk(hash: string) {
  const decoded = decodeFleet(hash)
  if (!decoded) throw new Error("expected the fleet to decode")
  return decoded
}

function officerFixture(overrides: Partial<officer> = {}): officer {
  return {
    id: "o1",
    firstName: "Ada",
    lastName: "Vance",
    gender: "f",
    portrait: "portrait_hegemony01.png",
    personality: "steady",
    type: "officer",
    level: 3,
    eliteSkills: [],
    skills: ["helmsmanship"],
    ...overrides
  }
}

describe("fleet codec v4", () => {
  it("round-trips ships, assignments, roster and captain", () => {
    const captain = officerFixture({
      id: "cap",
      type: "captain",
      firstName: "The",
      lastName: "Captain"
    })
    const commander = officerFixture()
    const fleet = [
      { ...shipEntry("a", "wolf"), assignedOfficerId: commander.id },
      shipEntry("b", "hammerhead")
    ]
    const decoded = decodeFleet(
      encodeFleetToHash(fleet, [commander], captain)
    )
    expect(decoded).not.toBeNull()
    expect(decoded?.entries.map((e) => e.hullId)).toEqual([
      "wolf",
      "hammerhead"
    ])
    expect(decoded?.entries[0].assignedOfficerIndex).toBe(0)
    expect(decoded?.entries[1].assignedOfficerIndex).toBeUndefined()
    expect(decoded?.officers).toHaveLength(1)
    expect(decoded?.officers[0]).toMatchObject({
      firstName: "Ada",
      lastName: "Vance",
      gender: "f",
      portrait: "portrait_hegemony01.png",
      personality: "steady",
      type: "officer",
      level: 3,
      skills: ["helmsmanship"],
      eliteSkills: []
    })
    expect(decoded?.captain).toMatchObject({ firstName: "The", type: "captain" })
  })

  it("keeps elite skills that are also taken", () => {
    const commander = officerFixture({
      skills: ["helmsmanship", "field_modulation"],
      eliteSkills: ["helmsmanship"]
    })
    const decoded = decodeFleet(
      encodeFleetToHash([shipEntry("a")], [commander], null)
    )
    expect(decoded?.officers[0].eliteSkills).toEqual(["helmsmanship"])
  })

  it("round-trips loadout fields alongside officers", () => {
    const fleet = [
      {
        ...shipEntry("a"),
        weapons: { "WS 001": "autopulse" },
        hullmods: ["fluxcoil"],
        smods: ["magazines"],
        fighters: ["broadsword_wing"],
        capacitors: 4,
        vents: 6,
        cr: 55,
        customName: "Test"
      }
    ]
    const decoded = decodeFleet(encodeFleetToHash(fleet, [], null))
    expect(decoded?.entries[0]).toMatchObject({
      capacitors: 4,
      vents: 6,
      cr: 55,
      customName: "Test",
      weapons: { "WS 001": "autopulse" },
      hullmods: ["fluxcoil"],
      smods: ["magazines"],
      fighters: ["broadsword_wing"]
    })
  })

  it("decodes legacy v4 officer links", () => {
    const commander = officerFixture({
      skills: ["helmsmanship", "field_modulation"],
      eliteSkills: ["helmsmanship"]
    })
    const captain = officerFixture({ id: "cap", type: "captain" })
    const decoded = decodeOk(
      encodeFleetToHashV4(
        [{ ...shipEntry("a"), assignedOfficerId: commander.id }],
        [commander],
        captain
      )
    )
    expect(decoded.entries[0].assignedOfficerIndex).toBe(0)
    expect(decoded.officers[0]).toMatchObject({
      firstName: "Ada",
      lastName: "Vance",
      skills: ["helmsmanship", "field_modulation"],
      eliteSkills: ["helmsmanship"]
    })
    expect(decoded.captain?.type).toBe("captain")
  })

  it("round-trips names missing from the dictionary", () => {
    const commander = officerFixture({
      firstName: "Zzyzx",
      lastName: "Q'uart"
    })
    const decoded = decodeOk(
      encodeFleetToHash([shipEntry("a")], [commander], null)
    )
    expect(decoded.officers[0]).toMatchObject({
      firstName: "Zzyzx",
      lastName: "Q'uart"
    })
  })

  it("decodes legacy v3 links (ships only)", () => {
    const decoded = decodeFleet(
      encodeFleetToHashV3([{ ...shipEntry("a"), vents: 5 }])
    )
    expect(decoded).toEqual({
      entries: [expect.objectContaining({ hullId: "wolf", vents: 5 })],
      officers: [],
      captain: null,
      flagshipIndex: null
    })
  })

  it("hydrates the roster and drops duplicate officer assignments", () => {
    const commander = officerFixture()
    const fleet = [
      { ...shipEntry("a", "wolf"), assignedOfficerId: commander.id },
      { ...shipEntry("b", "wolf"), assignedOfficerId: commander.id }
    ]
    const decoded = decodeOk(encodeFleetToHash(fleet, [commander], null))
    const hydrated = hydrateFleet(
      decoded.entries,
      [{ hullId: "wolf" } as never],
      [{ id: "wolf" } as never],
      decoded.officers,
      decoded.captain
    )
    expect(hydrated.officers).toHaveLength(1)
    expect(hydrated.fleet[0].assignedOfficerId).toBe(hydrated.officers[0].id)
    expect(hydrated.fleet[1].assignedOfficerId).toBeUndefined()
  })

  it("hydrates the fleet captain", () => {
    const captain = officerFixture({ type: "captain", firstName: "The" })
    const decoded = decodeOk(
      encodeFleetToHash([shipEntry("a")], [], captain)
    )
    const hydrated = hydrateFleet(
      decoded.entries,
      [{ hullId: "wolf" } as never],
      [{ id: "wolf" } as never],
      decoded.officers,
      decoded.captain
    )
    expect(hydrated.captain?.firstName).toBe("The")
    expect(hydrated.captain?.type).toBe("captain")
  })

  it("round-trips the flagship and resolves it after hydration", () => {
    const fleet = [shipEntry("a", "wolf"), shipEntry("b", "hammerhead")]
    const decoded = decodeOk(
      encodeFleetToHash(fleet, [], null, fleet[1].id)
    )
    expect(decoded.flagshipIndex).toBe(1)
    const hydrated = hydrateFleet(
      decoded.entries,
      [{ hullId: "wolf" }, { hullId: "hammerhead" }] as never,
      [{ id: "wolf" }, { id: "hammerhead" }] as never,
      decoded.officers,
      decoded.captain,
      decoded.flagshipIndex
    )
    expect(hydrated.flagshipId).toBe(hydrated.fleet[1].id)
  })

  it("returns null for garbage", () => {
    expect(decodeFleet("###")).toBeNull()
    expect(decodeFleet("")).toBeNull()
  })
})
