import { describe, expect, it } from "vitest"
import type { completeShip, officer } from "#/types"
import { applyOfficerEffects, getOfficerMaxCrBonus } from "./officerEffects"

function ship(hullSize = "CRUISER"): completeShip {
  return {
    meta: { hullSize } as completeShip["meta"],
    stats: {
      "max speed": 100,
      acceleration: 50,
      deceleration: 50,
      "max turn rate": 30,
      "turn acceleration": 20,
      "max flux": 1000,
      "flux dissipation": 100,
      "peak CR sec": 200,
      "CR loss/sec": 10,
      "phase upkeep": 100
    } as completeShip["stats"]
  }
}

function commander(skills: string[], eliteSkills: string[] = []): officer {
  return {
    id: "o",
    firstName: "",
    lastName: "",
    gender: "m",
    portrait: "",
    personality: "steady",
    type: "officer",
    level: 5,
    skills,
    eliteSkills
  }
}

describe("officer effects", () => {
  it("applies Helmsmanship base stats and the elite speed bonus", () => {
    const out = applyOfficerEffects(
      ship(),
      commander(["helmsmanship"], ["helmsmanship"])
    )
    expect(out.stats["max speed"]).toBeCloseTo(100 * 1.15 + 10)
    expect(out.stats.acceleration).toBeCloseTo(75)
    expect(out.stats["turn acceleration"]).toBeCloseTo(40)
  })

  it("does not apply elite effects unless the skill is elite", () => {
    const out = applyOfficerEffects(ship(), commander(["helmsmanship"]))
    expect(out.stats["max speed"]).toBeCloseTo(115)
  })

  it("scales Impact Mitigation elite by hull size", () => {
    const large = applyOfficerEffects(
      ship("CAPITAL_SHIP"),
      commander(["impact_mitigation"], ["impact_mitigation"])
    )
    const small = applyOfficerEffects(
      ship("FRIGATE"),
      commander(["impact_mitigation"], ["impact_mitigation"])
    )
    expect(large.stats.acceleration).toBeCloseTo(75)
    expect(small.stats.acceleration).toBeCloseTo(62.5)
  })

  it("adds percent modifiers from different skills", () => {
    const out = applyOfficerEffects(
      ship("CAPITAL_SHIP"),
      commander(["helmsmanship", "impact_mitigation"], ["impact_mitigation"])
    )
    // +50% (Helmsmanship) and +50% (Impact Mitigation elite) = +100%
    expect(out.stats.acceleration).toBeCloseTo(100)
  })

  it("multiplies phase upkeep with Field Modulation", () => {
    const out = applyOfficerEffects(ship(), commander(["field_modulation"]))
    expect(out.stats["phase upkeep"]).toBeCloseTo(75)
  })

  it("adds max CR from Combat Endurance only", () => {
    expect(getOfficerMaxCrBonus(commander(["combat_endurance"]))).toBe(15)
    expect(getOfficerMaxCrBonus(commander(["helmsmanship"]))).toBe(0)
    expect(getOfficerMaxCrBonus(undefined)).toBe(0)
  })

  it("leaves the ship untouched without an officer", () => {
    const base = ship()
    expect(applyOfficerEffects(base, undefined)).toBe(base)
  })
})
