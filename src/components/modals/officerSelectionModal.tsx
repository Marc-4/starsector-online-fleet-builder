import { useEffect, useRef, useState } from "react"
import {
  BASE_OFFICER_CAPS,
  canPickSkill,
  captainTierBlockReason,
  commanderTypeError,
  createOfficer,
  getAllOfficerSkillMeta,
  getAllPersonalities,
  getAllSkillEffectDescriptions,
  getOfficerSkillDef,
  getPickableCaptainSkills,
  getPickableOfficerSkills,
  isAutomatedShip,
  maxEliteSkillsForType,
  maxLevelForType,
  maxSkillsForOfficer,
  maxSkillsForType,
  normalizeOfficerType,
  type officerCaps,
  officerPoolCap,
  officerPoolOf,
  randomAiPortrait,
  randomOfficerName,
  randomPortrait,
  resolvePortraitUrl,
  resolveSkillIconUrl
} from "#/lib/officerParser"
import type {
  completeShip,
  officer,
  officerPersonality,
  officerSkillMeta,
  officerType,
  skillEffectDescriptions
} from "#/types"
import CommonButton from "../commonBtn"
import CaptainSkillTree from "./captainSkillTree"
import OfficerPortraitSelectionModal from "./officerPortraitSelectionModal"
import OfficerSkillList from "./officerSkillList"

/** Roster-slot check: does adding/changing this draft exceed a pool cap? */
function poolLimitError(
  draft: officer,
  roster: officer[],
  caps: officerCaps = BASE_OFFICER_CAPS
): string | null {
  if (draft.type === "captain") return null
  const existing = roster.find((o) => o.id === draft.id)
  const pool = officerPoolOf(draft.type)
  if (existing && officerPoolOf(existing.type) === pool) return null
  const used = roster.filter(
    (o) => o.type !== "captain" && officerPoolOf(o.type) === pool
  ).length
  const cap = officerPoolCap(pool, caps)
  if (used < cap) return null
  return `${pool === "ai" ? "AI core" : "Officer"} limit reached (${cap})`
}

export default function OfficerSelectionModal({
  officer: initialOfficer,
  roster = [],
  ship,
  caps = BASE_OFFICER_CAPS,
  pickExisting = false,
  captain,
  isFlagship = false,
  onAssignCaptain,
  onUnassignCaptain,
  onClose,
  onSave,
  onRemove,
  captainMode
}: {
  officer?: officer | null
  /** Fleet roster, for assigning an existing officer instead of creating one. */
  roster?: officer[]
  /** Ship the officer would command; automated ships only take AI cores. */
  ship?: completeShip
  /** Fleet-wide caps granted by the captain's skills. */
  caps?: officerCaps
  /** Offer roster officers to assign (ship editor) instead of always creating. */
  pickExisting?: boolean
  /** Fleet captain, assignable to this ship as its commander (flagship). */
  captain?: officer | null
  isFlagship?: boolean
  onAssignCaptain?: () => void
  onUnassignCaptain?: () => void
  onClose: () => void
  onSave: (officer: officer) => void
  onRemove?: () => void
  /** Fleet captain editor: type locked to captain, full skill pool + tiering. */
  captainMode?: boolean
}) {
  const [draft, setDraft] = useState<officer | null>(
    initialOfficer
      ? {
          ...initialOfficer,
          type: captainMode ? "captain" : initialOfficer.type
        }
      : null
  )
  const [showPicker, setShowPicker] = useState(
    pickExisting && !initialOfficer && !captainMode && roster.length > 0
  )
  const [personalities, setPersonalities] = useState<officerPersonality[]>([])
  const [skills, setSkills] = useState<officerSkillMeta[]>([])
  const [captainSkills, setCaptainSkills] = useState<officerSkillMeta[]>([])
  const [metaById, setMetaById] = useState<Map<string, officerSkillMeta>>(
    new Map()
  )
  const [aptitudeById, setAptitudeById] = useState<Map<string, string>>(
    new Map()
  )
  // Skills whose .skill def has an elite effect (PILOTED_SHIP personal
  // skills). Only these can be promoted to elite.
  const [eliteCapableIds, setEliteCapableIds] = useState<Set<string>>(
    new Set()
  )
  const [effectById, setEffectById] = useState<
    Record<string, skillEffectDescriptions>
  >({})
  const [isLoading, setIsLoading] = useState(true)
  const [showPortraitPicker, setShowPortraitPicker] = useState(false)
  const [skillError, setSkillError] = useState<string | null>(null)

  const automated = ship ? isAutomatedShip(ship) : false
  // The draft is created once; re-running the data effect (e.g. when the
  // roster length changes) must not clobber the officer being edited.
  const createdDraftRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setIsLoading(true)
      try {
        const [pers, pickable, captainPickable, metas, effects] =
          await Promise.all([
            getAllPersonalities(),
            getPickableOfficerSkills(),
            getPickableCaptainSkills(),
            getAllOfficerSkillMeta(),
            getAllSkillEffectDescriptions()
          ])
        if (cancelled) return
        setPersonalities(pers)
        setEffectById(effects)
        const byTier = (a: officerSkillMeta, b: officerSkillMeta) =>
          (a.tier ?? 0) - (b.tier ?? 0) || a.name.localeCompare(b.name)
        setSkills(pickable.sort(byTier))
        setCaptainSkills(captainPickable.sort(byTier))
        setMetaById(new Map(metas.map((m) => [m.id, m])))
        const defs = await Promise.all(
          captainPickable.map((s) => getOfficerSkillDef(s.id))
        )
        if (cancelled) return
        const aptitudes = new Map<string, string>()
        const eliteCapable = new Set<string>()
        captainPickable.forEach((s, i) => {
          const gov = defs[i]?.governingAptitude
          if (gov) aptitudes.set(s.id, gov)
          if (defs[i]?.elite) eliteCapable.add(s.id)
        })
        setAptitudeById(aptitudes)
        setEliteCapableIds(eliteCapable)
        if (!initialOfficer && !createdDraftRef.current) {
          if (captainMode || !pickExisting || roster.length === 0) {
            createdDraftRef.current = true
            const next = await createOfficer({
              type: captainMode ? "captain" : automated ? "ai-core" : "officer"
            })
            if (cancelled) return
            setDraft(
              automated
                ? {
                    ...next,
                    firstName: "AI",
                    lastName: "Core",
                    portrait: randomAiPortrait(),
                    personality: "reckless"
                  }
                : next
            )
          }
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [initialOfficer, captainMode, automated, pickExisting, roster.length])

  useEffect(() => {
    if (showPortraitPicker) return
    const handler = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose()
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [onClose, showPortraitPicker])

  const rerollNameAndPortrait = async () => {
    if (!draft) return
    // AI cores have no custom name; only their portrait is rerollable.
    if (draft.type === "ai-core") {
      setDraft({ ...draft, portrait: randomAiPortrait() })
      return
    }
    const { first, last, gender } = await randomOfficerName({
      gender: draft.gender
    })
    setDraft({
      ...draft,
      firstName: first,
      lastName: last,
      gender,
      portrait: randomPortrait()
    })
  }

  const changeType = async (type: officerType) => {
    if (!draft || draft.type === type) return
    const previous = draft.type
    let next = normalizeOfficerType(draft, type, caps)
    if (type === "ai-core") {
      next = {
        ...next,
        firstName: "AI",
        lastName: "Core",
        portrait: randomAiPortrait(),
        personality: "reckless"
      }
    } else if (previous === "ai-core") {
      const { first, last, gender } = await randomOfficerName()
      next = {
        ...next,
        firstName: first,
        lastName: last,
        gender,
        portrait: randomPortrait()
      }
    }
    setSkillError(null)
    setDraft(next)
  }

  const setLevel = (level: number) => {
    if (!draft) return
    const nextLevel = Math.max(
      1,
      Math.min(maxLevelForType(draft.type, caps), level)
    )
    const cap = Math.min(nextLevel, maxSkillsForType(draft.type, caps))
    const nextSkills = draft.skills.slice(0, cap)
    setDraft({
      ...draft,
      level: nextLevel,
      skills: nextSkills,
      eliteSkills: draft.eliteSkills.filter((s) => nextSkills.includes(s))
    })
  }

  const toggleSkill = async (skill: officerSkillMeta) => {
    if (!draft) return
    setSkillError(null)
    // Captain tree click-cycle: select -> elite -> deselect.
    // Only elite-capable skills (ones with an elite effect) promote;
    // a second click on other skills removes them. Captains may elite
    // as many skills as they want.
    if (draft.type === "captain" && draft.skills.includes(skill.id)) {
      if (draft.eliteSkills.includes(skill.id)) {
        setDraft({
          ...draft,
          skills: draft.skills.filter((s) => s !== skill.id),
          eliteSkills: draft.eliteSkills.filter((s) => s !== skill.id)
        })
        return
      }
      if (!eliteCapableIds.has(skill.id)) {
        setDraft({
          ...draft,
          skills: draft.skills.filter((s) => s !== skill.id)
        })
        return
      }
      toggleElite(skill.id)
      return
    }
    if (draft.skills.includes(skill.id)) {
      setDraft({
        ...draft,
        skills: draft.skills.filter((s) => s !== skill.id),
        eliteSkills: draft.eliteSkills.filter((s) => s !== skill.id)
      })
      return
    }
    const reason = await canPickSkill(draft, skill, caps)
    if (reason) {
      setSkillError(reason)
      return
    }
    setDraft({ ...draft, skills: [...draft.skills, skill.id] })
  }

  const toggleElite = (skillId: string) => {
    if (!draft || !draft.skills.includes(skillId)) return
    if (draft.eliteSkills.includes(skillId)) {
      setSkillError(null)
      setDraft({
        ...draft,
        eliteSkills: draft.eliteSkills.filter((s) => s !== skillId)
      })
      return
    }
    // Captains can elite as many skills as they want; officers are capped
    // (Officer Training / Cybernetic Augmentation raise the cap).
    const eliteCap = maxEliteSkillsForType(draft.type, caps)
    if (Number.isFinite(eliteCap) && draft.eliteSkills.length >= eliteCap) {
      setSkillError(
        `Officers can only have ${eliteCap} elite skill${eliteCap === 1 ? "" : "s"}`
      )
      return
    }
    setDraft({ ...draft, eliteSkills: [...draft.eliteSkills, skillId] })
  }

  const chooseExisting = (o: officer) => {
    setDraft({ ...o })
    setShowPicker(false)
    setSkillError(null)
  }

  const newOfficer = async () => {
    const next = await createOfficer({
      type: automated ? "ai-core" : "officer"
    })
    setDraft(
      automated
        ? {
            ...next,
            firstName: "AI",
            lastName: "Core",
            portrait: randomAiPortrait(),
            personality: "reckless"
          }
        : next
    )
    setShowPicker(false)
    setSkillError(null)
  }

  const isCaptain = draft?.type === "captain"
  const visibleSkills = isCaptain ? captainSkills : skills
  const tierBlockReason = (skill: officerSkillMeta): string | null => {
    if (!isCaptain || !draft) return null
    return captainTierBlockReason({
      takenIds: draft.skills,
      skill,
      metaById,
      aptitudeOf: (id) => aptitudeById.get(id)
    })
  }
  const aptitudeIcon = (aptitude: string): string | null => {
    const apt = aptitude.toLowerCase()
    if (!["combat", "leadership", "technology", "industry"].includes(apt))
      return null
    const meta = metaById.get(`aptitude_${apt}`)
    const fromMeta = resolveSkillIconUrl(meta?.icon)
    if (fromMeta) return fromMeta
    // Aptitude rows live in aptitude_data.csv, not skill_data.csv, so fall
    // back to the category icons shipped under public/skills/.
    return `skills/category_${apt}.webp`
  }
  const typeOptions: officerType[] = captainMode
    ? ["captain"]
    : automated
      ? draft && draft.type !== "ai-core"
        ? [draft.type, "ai-core"]
        : ["ai-core"]
      : ["officer", "ai-core"]

  const saveError = draft
    ? commanderTypeError(draft.type, ship) ?? poolLimitError(draft, roster, caps)
    : null

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-30 bg-gray-950/60 cursor-default"
      />
      <div className="fixed inset-0 z-40 flex w-[95%] sm:w-[90%] lg:w-[55%] mx-auto max-h-[92dvh] my-auto justify-center overflow-y-auto py-2 pointer-events-none">
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Officer selection"
          className="relative z-40 flex items-center w-fit h-fit justify-center pointer-events-none bg-gray-950"
        >
          <div className="flex w-full z-40 flex-col gap-2 p-1 border border-cyan-200 pointer-events-auto shadow-xl max-h-[88dvh]">
            <div className="flex m-1 mb-0 p-1 pb-0 gap-1 justify-between items-start">
              <h2 className="text-cyan-200 text-sm">
                {captainMode
                  ? "Fleet captain"
                  : initialOfficer
                    ? "Edit officer"
                    : "New officer"}
              </h2>
              <CommonButton
                text="x"
                onClick={() => onClose()}
                clipPath={false}
                className="cursor-pointer rounded-xs w-7 h-7 px-2 font-bold hover:brightness-110 text-xl text-cyan-200 flex items-center justify-center shrink-0"
              />
            </div>

            <div className="w-full flex-1 flex flex-col gap-3 p-2 max-h-[62dvh] lg:max-h-[70dvh] overflow-y-auto overscroll-contain">
              {!captainMode && captain && (
                <div className="flex items-center gap-2 border border-amber-300/40 bg-amber-950/10 px-2 py-1">
                  <img
                    src={resolvePortraitUrl(captain.portrait)}
                    alt=""
                    draggable={false}
                    className="h-9 w-9 shrink-0 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs text-amber-200">
                      ★ Fleet captain: {captain.firstName} {captain.lastName}
                    </p>
                    <p className="text-[10px] text-cyan-200/60">
                      {isFlagship
                        ? "Commands this ship as its officer (flagship)"
                        : "Can command this ship as its officer"}
                    </p>
                  </div>
                  {(isFlagship ? onUnassignCaptain : onAssignCaptain) && (
                    <CommonButton
                      text={isFlagship ? "Unassign" : "Assign"}
                      clipPath={false}
                      onClick={() => {
                        if (isFlagship) onUnassignCaptain?.()
                        else onAssignCaptain?.()
                        onClose()
                      }}
                      className="py-0.5 text-xs"
                    />
                  )}
                </div>
              )}
              {isLoading ? (
                <p className="text-cyan-200/60 text-sm text-center py-8 animate-pulse">
                  Loading officer data…
                </p>
              ) : showPicker && !draft ? (
                <div className="flex flex-col gap-2">
                  <p className="text-cyan-200 text-sm">
                    Assign an existing officer or create a new one.
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
                    {roster.map((o) => {
                      const blocked =
                        automated && o.type !== "ai-core"
                      return (
                        <button
                          key={o.id}
                          type="button"
                          disabled={blocked}
                          title={
                            blocked
                              ? "Automated ships require an AI core commander"
                              : `${o.firstName} ${o.lastName}`
                          }
                          onClick={() => chooseExisting(o)}
                          className={`flex items-center gap-2 border px-2 py-1 text-left ${blocked ? "cursor-not-allowed opacity-40 border-cyan-900" : "cursor-pointer border-cyan-900 hover:border-cyan-500"}`}
                        >
                          <img
                            src={resolvePortraitUrl(o.portrait)}
                            alt=""
                            draggable={false}
                            className="h-10 w-10 shrink-0 object-cover"
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-xs text-cyan-100">
                              {o.firstName} {o.lastName}
                            </span>
                            <span className="block text-[10px] text-cyan-200/60">
                              Lv {o.level} ·{" "}
                              {o.type === "ai-core" ? "AI core" : "Officer"}
                            </span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  <CommonButton
                    text="New officer"
                    clipPath={false}
                    onClick={() => void newOfficer()}
                    className="py-1 self-start"
                  />
                </div>
              ) : !draft ? (
                <p className="text-cyan-200/60 text-sm text-center py-8 animate-pulse">
                  Preparing officer…
                </p>
              ) : (
                <>
                  <div className="flex gap-3 items-start">
                    <button
                      type="button"
                      title="Change portrait"
                      onClick={() => setShowPortraitPicker(true)}
                      className="shrink-0 border border-cyan-800 bg-cyan-900/30 hover:border-cyan-500 p-0 cursor-pointer"
                    >
                      <img
                        src={resolvePortraitUrl(draft.portrait)}
                        alt={`${draft.firstName} ${draft.lastName}`}
                        draggable={false}
                        className="h-24 w-24 object-cover pointer-events-none"
                      />
                    </button>
                    <div className="flex flex-col gap-2 flex-1 min-w-0">
                      {draft.type === "ai-core" ? (
                        <p className="text-sm text-cyan-100">AI Core</p>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <label className="min-w-0">
                            <span className="block text-[10px] uppercase tracking-wide text-cyan-200/60">
                              First name
                            </span>
                            <input
                              type="text"
                              maxLength={10}
                              value={draft.firstName}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  firstName: e.currentTarget.value.slice(0, 20)
                                })
                              }
                              className="w-full border border-cyan-800 bg-transparent px-2 py-1 text-sm text-cyan-100 outline-none focus:border-cyan-400"
                            />
                          </label>
                          <label className="min-w-0">
                            <span className="block text-[10px] uppercase tracking-wide text-cyan-200/60">
                              Last name
                            </span>
                            <input
                              type="text"
                              maxLength={10}
                              value={draft.lastName}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  lastName: e.currentTarget.value.slice(0, 20)
                                })
                              }
                              className="w-full border border-cyan-800 bg-transparent px-2 py-1 text-sm text-cyan-100 outline-none focus:border-cyan-400"
                            />
                          </label>
                        </div>
                      )}
                      {typeOptions.length > 1 && (
                        <div className="flex gap-2 items-center">
                          <span className="text-xs text-cyan-200/70">Type</span>
                          {typeOptions.map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => void changeType(t)}
                              className={`rounded cursor-pointer border px-2 py-0.5 text-xs ${draft.type === t ? "border-cyan-800 bg-cyan-900/40 text-cyan-100" : "border-cyan-900 bg-gray-950 text-cyan-200"}`}
                            >
                              {t === "ai-core"
                                ? "AI core"
                                : t[0].toUpperCase() + t.slice(1)}
                            </button>
                          ))}
                        </div>
                      )}
                      {automated && (
                        <p className="text-xs text-amber-200/80">
                          Automated ship: AI core commanders only.
                        </p>
                      )}
                      <div className="flex gap-2 items-center">
                        <span className="text-xs text-cyan-200/70">Level</span>
                        <CommonButton
                          text="-"
                          clipPath={false}
                          onClick={() => setLevel(draft.level - 1)}
                          className="px-2 py-0"
                        />
                        <span className="text-sm text-cyan-100 w-6 text-center">
                          {draft.level}
                        </span>
                        <CommonButton
                          text="+"
                          clipPath={false}
                          onClick={() => setLevel(draft.level + 1)}
                          className="px-2 py-0"
                        />
                        <span className="text-xs text-cyan-200/70 ml-2">
                          Skills {draft.skills.length}/
                          {maxSkillsForOfficer(draft, caps)}
                        </span>
                      </div>
                      <div>
                        <CommonButton
                          text="Reroll"
                          clipPath={false}
                          onClick={() => void rerollNameAndPortrait()}
                          className="py-0.5 text-xs self-start"
                        />
                      </div>
                    </div>
                  </div>

                  {pickExisting && roster.length > 0 && (
                    <details className="border border-cyan-900/60 px-2 py-1">
                      <summary className="cursor-pointer text-xs text-cyan-200/70">
                        Assign an existing officer
                      </summary>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {roster.map((o) => {
                          const blocked = automated && o.type !== "ai-core"
                          return (
                            <button
                              key={o.id}
                              type="button"
                              disabled={blocked}
                              title={
                                blocked
                                  ? "Automated ships require an AI core commander"
                                  : `${o.firstName} ${o.lastName}`
                              }
                              onClick={() => chooseExisting(o)}
                              className={`flex items-center gap-1 border px-1 py-0.5 ${blocked ? "cursor-not-allowed opacity-40 border-cyan-900" : "cursor-pointer border-cyan-900 hover:border-cyan-500"}`}
                            >
                              <img
                                src={resolvePortraitUrl(o.portrait)}
                                alt=""
                                draggable={false}
                                className="h-8 w-8 object-cover"
                              />
                              <span className="max-w-24 truncate text-[10px] text-cyan-100">
                                {o.firstName} {o.lastName}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </details>
                  )}

                  {!captainMode && draft.type !== "ai-core" && (
                    <div>
                      <h3 className="text-cyan-200 text-sm mb-1">
                        Personality
                      </h3>
                      <div className="flex flex-wrap gap-1">
                        {personalities.map((per) => (
                          <button
                            key={per.id}
                            type="button"
                            title={per.desc}
                            onClick={() =>
                              setDraft({ ...draft, personality: per.id })
                            }
                            className={`rounded cursor-pointer border px-2 py-1 text-xs touch-manipulation ${draft.personality === per.id ? "border-cyan-800 bg-cyan-800/50 text-cyan-100" : "border-cyan-900 bg-gray-950 text-cyan-200"}`}
                          >
                            {per.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {isCaptain ? (
                    <CaptainSkillTree
                      skills={visibleSkills}
                      draft={draft}
                      skillError={skillError}
                      tierBlockReason={tierBlockReason}
                      aptitudeOf={(id) => aptitudeById.get(id)}
                      aptitudeIcon={aptitudeIcon}
                      canElite={(id) => eliteCapableIds.has(id)}
                      eliteMax={null}
                      effectById={effectById}
                      onToggleSkill={(skill) => void toggleSkill(skill)}
                    />
                  ) : (
                    <OfficerSkillList
                      skills={visibleSkills}
                      draft={draft}
                      caps={caps}
                      skillError={skillError}
                      effectById={effectById}
                      onToggleSkill={(skill) => void toggleSkill(skill)}
                      onToggleElite={toggleElite}
                    />
                  )}
                </>
              )}
            </div>

            <div className="flex flex-col gap-1 p-2 pt-0">
              {saveError && (
                <p className="text-xs text-red-300 text-right">{saveError}</p>
              )}
              <div className="flex gap-2">
                <CommonButton
                  text="Save officer"
                  disabled={!draft || !!saveError}
                  onClick={() => {
                    if (draft && !saveError) onSave(draft)
                  }}
                  className={`py-1 flex-1 ${!draft || saveError ? "opacity-40 cursor-not-allowed" : ""}`}
                />
                {initialOfficer && (
                  <CommonButton
                    text="Remove"
                    clipPath={false}
                    onClick={() => onRemove?.()}
                    className="py-1"
                  />
                )}
                <CommonButton
                  text="Cancel"
                  clipPath={false}
                  onClick={onClose}
                  className="py-1"
                />
              </div>
            </div>
            {showPortraitPicker && draft && (
              <OfficerPortraitSelectionModal
                current={draft.portrait}
                onClose={() => setShowPortraitPicker(false)}
                onSelect={(file) => setDraft({ ...draft, portrait: file })}
              />
            )}
          </div>
        </div>
      </div>
    </>
  )
}
