import { describe, expect, it } from "vitest"
import type { completeShip, officer } from "#/types"
import {
  captainSkillRung,
  commanderTypeError,
  isAutomatedShip,
  maxEliteSkillsForType,
  maxLevelForType,
  maxSkillsForOfficer,
  normalizeOfficerType,
  officerCapsFromCaptain,
  officerPoolCap,
  officerPoolOf
} from "./officerParser"

function commander(overrides: Partial<officer> = {}): officer {
  return {
    id: "o",
    firstName: "Ada",
    lastName: "Vance",
    gender: "f",
    portrait: "portrait_hegemony01.png",
    personality: "steady",
    type: "officer",
    level: 3,
    skills: [],
    eliteSkills: [],
    ...overrides
  }
}

function hull(builtInMods: string[] = []): Pick<completeShip, "meta" | "stats"> {
  return {
    meta: { builtInMods } as completeShip["meta"],
    stats: { tags: [] } as unknown as completeShip["stats"]
  }
}

describe("officer type caps", () => {
  it("caps skills at level, bounded by the type cap", () => {
    expect(maxSkillsForOfficer({ type: "officer", level: 3 })).toBe(3)
    expect(maxSkillsForOfficer({ type: "officer", level: 9 })).toBe(5)
    expect(maxSkillsForOfficer({ type: "ai-core", level: 9 })).toBe(9)
  })

  it("pools AI cores separately from human officers", () => {
    expect(officerPoolOf("officer")).toBe("human")
    expect(officerPoolOf("captain")).toBe("human")
    expect(officerPoolOf("ai-core")).toBe("ai")
  })
})

describe("captain skill bonuses to officer caps", () => {
  it("reads officer management, officer training and cybernetic augmentation", () => {
    const caps = officerCapsFromCaptain(
      commander({
        type: "captain",
        skills: [
          "officer_management",
          "officer_training",
          "cybernetic_augmentation"
        ]
      })
    )
    expect(caps).toEqual({ officerSlots: 2, officerLevel: 1, officerElite: 2 })
    expect(maxLevelForType("officer", caps)).toBe(6)
    expect(maxEliteSkillsForType("officer", caps)).toBe(3)
    // Officer Management adds two human slots; AI cores are unaffected.
    expect(officerPoolCap("human", caps)).toBe(officerPoolCap("human") + 2)
    expect(officerPoolCap("ai", caps)).toBe(officerPoolCap("ai"))
  })

  it("uses base caps without those skills", () => {
    const caps = officerCapsFromCaptain(commander({ type: "captain" }))
    expect(maxLevelForType("officer", caps)).toBe(5)
    expect(maxEliteSkillsForType("officer", caps)).toBe(1)
    expect(officerPoolCap("human", caps)).toBe(officerPoolCap("human"))
  })
})

describe("normalizeOfficerType", () => {
  it("trims skills to the new type cap and keeps only valid elites", () => {
    const before = commander({
      type: "captain",
      level: 15,
      skills: ["a", "b", "c", "d", "e", "f"],
      eliteSkills: ["b", "e"]
    })
    const next = normalizeOfficerType(before, "officer")
    expect(next.type).toBe("officer")
    expect(next.level).toBe(5)
    expect(next.skills).toEqual(["a", "b", "c", "d", "e"])
    expect(next.eliteSkills).toEqual(["b"])
  })

  it("locks AI core personality and elite cap", () => {
    const next = normalizeOfficerType(
      commander({ personality: "timid", eliteSkills: ["a", "b"], skills: ["a", "b"] }),
      "ai-core"
    )
    expect(next.personality).toBe("reckless")
    expect(next.eliteSkills).toHaveLength(1)
  })
})

describe("automated ships", () => {
  it("detects automated hulls from built-in mods", () => {
    expect(isAutomatedShip(hull(["automated"]))).toBe(true)
    expect(isAutomatedShip(hull(["heavyarmor"]))).toBe(false)
  })

  it("requires an AI core commander on automated ships", () => {
    expect(commanderTypeError("officer", hull(["automated"]))).toMatch(
      /AI core/
    )
    expect(commanderTypeError("ai-core", hull(["automated"]))).toBeNull()
    expect(commanderTypeError("officer", hull())).toBeNull()
    expect(commanderTypeError("captain", hull())).toMatch(/fleet/)
  })
})

describe("captain tier ladders", () => {
  it("maps CSV tiers to rungs", () => {
    expect(captainSkillRung("combat", 1)).toBe(0)
    expect(captainSkillRung("combat", 5)).toBe(1)
    expect(captainSkillRung("leadership", 5)).toBe(2)
    expect(captainSkillRung("unknown_aptitude", 1)).toBe(-1)
  })
})
