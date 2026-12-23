import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { useWeaponMountInfo } from "#/hooks/useWeaponMountInfo"
import { getEffectiveWeaponOp } from "#/hullModData"
import {
  getAllHullMods,
  getAllShipStats,
  getAllWeaponStats,
  getAllWingStats,
  getHullModCost
} from "#/lib/csvParser"
import {
  decodeFleet,
  encodeFleetToHash,
  hydrateFleet
} from "#/lib/fleetCodec"
import { getMaxCapsVents } from "#/lib/fluxLimits"
import {
  type officerCaps,
  officerCapsFromCaptain,
  officerPoolCap,
  officerPoolOf
} from "#/lib/officerParser"
import { getAllShips } from "#/lib/shipParser"
import type {
  fleetDoc,
  fleetEntry,
  hullMod,
  officer,
  weaponStats,
  wingStats
} from "#/types"
import AddShipButton from "./addShipBtn"
import ActiveShipPanel from "./data_screen/activeShipPanel"
import OfficerPortrait from "./data_screen/officerPortrait"
import FleetStats from "./fleetStats"
import OfficerSelectionModal from "./modals/officerSelectionModal"
import OfficerRosterPanel from "./officerRosterPanel"
import SidebarShipTile from "./SidebarShipTile"
import ShareFleetButton from "./shareFleetBtn"
import Spinner from "./spinner"

const GRID_SIZE = 25
const HULL_SIZE_ORDER: Record<string, number> = {
  CAPITAL_SHIP: 0,
  CRUISER: 1,
  DESTROYER: 2,
  FRIGATE: 3,
  FIGHTER: 4
}

const EMPTY_DOC: fleetDoc = { fleet: [], officers: [], captain: null }

/** Cap check shared by the roster and the officer modal (defense in depth). */
function officerFitsPool(
  officers: officer[],
  draft: officer,
  caps: officerCaps
): boolean {
  if (draft.type === "captain") return true
  const existing = officers.find((o) => o.id === draft.id)
  const pool = officerPoolOf(draft.type)
  if (existing && officerPoolOf(existing.type) === pool) return true
  const used = officers.filter(
    (o) => o.type !== "captain" && officerPoolOf(o.type) === pool
  ).length
  return used < officerPoolCap(pool, caps)
}

export default function Screen({ children }: { children?: ReactNode }) {
  const gridRef = useRef<HTMLDivElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const [grid, setGrid] = useState<{ rows: number; cols: number } | null>(null)
  const [bgImage, setBgImage] = useState("")
  const [bgLoaded, setBgLoaded] = useState(false)
  const ready = bgLoaded && grid
  const [doc, setDoc] = useState<fleetDoc>(EMPTY_DOC)
  const { fleet, officers, captain, flagshipId } = doc
  const [activeTileId, setActiveTileId] = useState<string>()
  const [showCaptain, setShowCaptain] = useState(false)
  const [rosterEditor, setRosterEditor] = useState<{
    officer: officer | null
  } | null>(null)
  const prevFleetLenRef = useRef(0)

  /** Officer caps granted by the captain's skills. */
  const caps = useMemo(() => officerCapsFromCaptain(captain), [captain])
  const activeTile = useMemo(
    () => fleet.find((e) => e.id === activeTileId),
    [fleet, activeTileId]
  )
  const activeOfficer = useMemo(
    () =>
      activeTile?.assignedOfficerId
        ? officers.find((o) => o.id === activeTile.assignedOfficerId)
        : undefined,
    [activeTile, officers]
  )
  const flagship = useMemo(
    () => fleet.find((e) => e.id === flagshipId),
    [fleet, flagshipId]
  )

  useEffect(() => {
    if (
      !activeTileId &&
      fleet.length > 0 &&
      prevFleetLenRef.current === 0
    ) {
      setActiveTileId(fleet[0].id)
    } else if (
      activeTileId &&
      !fleet.some((e) => e.id === activeTileId)
    ) {
      setActiveTileId(undefined)
    }
    prevFleetLenRef.current = fleet.length
  }, [fleet, activeTileId])

  // Keep the active ship visible in the fleet rail (horizontal on mobile,
  // vertical on desktop) without jumping the whole page.
  useEffect(() => {
    if (!activeTileId) return
    railRef.current
      ?.querySelector(`[data-ship-id="${activeTileId}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [activeTileId])

  const sortedFleet = useMemo(
    () =>
      [...fleet].sort((a, b) => {
        const ao = HULL_SIZE_ORDER[a.ship.meta.hullSize] ?? 99
        const bo = HULL_SIZE_ORDER[b.ship.meta.hullSize] ?? 99
        if (ao !== bo) return ao - bo
        return a.ship.meta.hullName.localeCompare(b.ship.meta.hullName)
      }),
    [fleet]
  )

  const [allWeaponStats, setAllWeaponStats] = useState<weaponStats[]>([])
  const [allWingStats, setAllWingStats] = useState<wingStats[]>([])
  const [hullModById, setHullModById] = useState<Map<string, hullMod>>(new Map())

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [weapons, wings, mods] = await Promise.all([
        getAllWeaponStats(),
        getAllWingStats(),
        getAllHullMods()
      ])
      if (cancelled) return
      setAllWeaponStats(weapons)
      setAllWingStats(wings)
      setHullModById(new Map(mods.map((h) => [h.id, h])))
    })()
    return () => {
      cancelled = true
    }
  }, [])
  const opById = useMemo(
    () => new Map(allWeaponStats.map((s) => [s.id, Number(s.OPs)])),
    [allWeaponStats]
  )
  const wingOpById = useMemo(
    () => new Map(allWingStats.map((s) => [s.id, Number(s["op cost"])])),
    [allWingStats]
  )
  const mountInfo = useWeaponMountInfo()
  const weaponsOpOf = (
    weapons?: Record<string, string>,
    entry?: Pick<fleetEntry, "hullmods" | "smods" | "ship">
  ) =>
    Object.values(weapons ?? {}).reduce((sum, wid) => {
      const op = opById.get(wid)
      const base = Number.isFinite(op) ? (op as number) : 0
      const info = mountInfo.get(wid)
      if (!info || !entry) return sum + base
      return (
        sum +
        getEffectiveWeaponOp(
          base,
          [
            ...(entry.ship.meta.builtInMods ?? []),
            ...(entry.hullmods ?? []),
            ...(entry.smods ?? [])
          ],
          { weaponId: wid, size: info.size, mountType: info.mountType }
        )
      )
    }, 0)
  const fightersOpOf = (fighters?: string[]) =>
    (fighters ?? []).reduce((sum, wingId) => {
      if (!wingId) return sum
      const op = wingOpById.get(wingId)
      return sum + (Number.isFinite(op) ? (op as number) : 0)
    }, 0)
  // S-mods cost 0 OP, so only regular installs count toward hullmod OP.
  const hullmodsOpOf = (hullmods?: string[], hullSize?: string) =>
    (hullmods ?? []).reduce((sum, id) => {
      const mod = hullModById.get(id)
      return sum + (mod ? getHullModCost(mod, hullSize) : 0)
    }, 0)

  const syncHash = (next: fleetDoc) => {
    const empty =
      next.fleet.length === 0 &&
      next.officers.length === 0 &&
      next.captain === null &&
      !next.flagshipId
    if (empty) {
      history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      )
      return
    }
    const hash = encodeFleetToHash(
      next.fleet,
      next.officers,
      next.captain,
      next.flagshipId
    )
    // use replaceState to avoid triggering hashchange which would re-hydrate
    // with new random ids and break activeTile identity
    history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}#fleet=${hash}`
    )
  }

  /** Single mutation path: every doc change re-encodes the URL hash. */
  const updateDoc = (fn: (prev: fleetDoc) => fleetDoc) => {
    setDoc((prev) => {
      const next = fn(prev)
      if (next === prev) return prev
      syncHash(next)
      return next
    })
  }

  const removeOne = (id: string) => {
    updateDoc((prev) => {
      if (!prev.fleet.some((e) => e.id === id)) return prev
      return {
        ...prev,
        fleet: prev.fleet.filter((e) => e.id !== id),
        flagshipId: prev.flagshipId === id ? undefined : prev.flagshipId
      }
    })
    setActiveTileId((prev) => (prev === id ? undefined : prev))
  }

  useEffect(() => {
    let onHash: (() => void) | null = null
    let cancelled = false
    void (async () => {
      const [ships, stats] = await Promise.all([
        getAllShips(),
        getAllShipStats()
      ])
      if (cancelled) return
      const decodeIntoDoc = (hash: string) => {
        const decoded = decodeFleet(hash)
        if (!decoded) return setDoc(EMPTY_DOC)
        const hydrated = hydrateFleet(
          decoded.entries,
          ships,
          stats,
          decoded.officers,
          decoded.captain,
          decoded.flagshipIndex
        )
        setDoc({
          fleet: hydrated.fleet,
          officers: hydrated.officers,
          captain: hydrated.captain,
          flagshipId: hydrated.flagshipId
        })
      }
      if (window.location.hash) decodeIntoDoc(window.location.hash)
      onHash = () => decodeIntoDoc(window.location.hash)
      window.addEventListener("hashchange", onHash)
    })()
    return () => {
      cancelled = true
      if (onHash) window.removeEventListener("hashchange", onHash)
    }
  }, [])
  useEffect(() => {
    const img = `background${Math.floor(Math.random() * 9)}.webp`
    setBgLoaded(false)
    setBgImage(img)
    const pre = new Image()
    pre.onload = () => setBgLoaded(true)
    pre.onerror = () => setBgLoaded(true)
    pre.src = `bgs/${img}`
  }, [])

  //biome-ignore lint: we are NOT putting updateGrid in the dependency array.
  useEffect(() => {
    updateGrid()
    window.addEventListener("resize", updateGrid)
    return () => window.removeEventListener("resize", updateGrid)
  }, [])

  const onTileClick = (entry: fleetEntry) => {
    setActiveTileId((prev) => (prev === entry.id ? undefined : entry.id))
  }

  const updateEntry = (
    id: string,
    patch: Partial<
      Pick<
        fleetEntry,
        | "capacitors"
        | "vents"
        | "cr"
        | "customName"
        | "weapons"
        | "fighters"
        | "hullmods"
        | "smods"
        | "assignedOfficerId"
      >
    >
  ) => {
    updateDoc((prev) => ({
      ...prev,
      fleet: prev.fleet.map((e) => (e.id === id ? { ...e, ...patch } : e))
    }))
  }

  const adjustFluxStat = (kind: "capacitors" | "vents", step: number) => {
    if (!activeTile) return
    const id = activeTile.id
    updateDoc((prev) => {
      const idx = prev.fleet.findIndex((p) => p.id === id)
      if (idx === -1) return prev
      const entry = prev.fleet[idx]
      const max = getMaxCapsVents(entry.ship.meta.hullSize)
      const current = kind === "capacitors" ? entry.capacitors : entry.vents
      const next = Math.max(0, Math.min(max, current + step))
      if (next === current) return prev
      const availableOp = entry.ship.stats["ordnance points"]
      const otherFlux =
        kind === "capacitors" ? entry.vents : entry.capacitors
      const loadoutOp =
        weaponsOpOf(entry.weapons, entry) +
        fightersOpOf(entry.fighters) +
        hullmodsOpOf(entry.hullmods, entry.ship.meta.hullSize)
      const clamped =
        step > 0
          ? Math.min(next, availableOp - otherFlux - loadoutOp)
          : next
      if (clamped <= current) return prev
      const fleetNext = [...prev.fleet]
      fleetNext[idx] = { ...entry, [kind]: clamped }
      return { ...prev, fleet: fleetNext }
    })
  }
  const onCapacitorsIncrement = (e?: React.MouseEvent) =>
    adjustFluxStat("capacitors", e?.shiftKey ? 5 : 1)
  const onCapacitorsDecrement = (e?: React.MouseEvent) =>
    adjustFluxStat("capacitors", e?.shiftKey ? -5 : -1)
  const onVentsIncrement = (e?: React.MouseEvent) =>
    adjustFluxStat("vents", e?.shiftKey ? 5 : 1)
  const onVentsDecrement = (e?: React.MouseEvent) =>
    adjustFluxStat("vents", e?.shiftKey ? -5 : -1)

  const onCustomNameChange = (value: string) => {
    if (!activeTile) return
    updateEntry(activeTile.id, { customName: value })
  }

  const onWeaponsChange = (weapons: Record<string, string>) => {
    if (!activeTile) return
    updateEntry(activeTile.id, { weapons })
  }
  const onFightersChange = (fighters: string[]) => {
    if (!activeTile) return
    updateEntry(activeTile.id, { fighters })
  }
  const onHullmodsChange = (hullmods: string[]) => {
    if (!activeTile) return
    updateEntry(activeTile.id, { hullmods })
  }
  const onSmodsChange = (smods: string[]) => {
    if (!activeTile) return
    updateEntry(activeTile.id, { smods })
  }

  /** Save a commander for a ship, moving it off any other ship. */
  const saveShipOfficer = (shipId: string, draft: officer) => {
    updateDoc((prev) => {
      if (!officerFitsPool(prev.officers, draft, caps)) return prev
      const exists = prev.officers.some((o) => o.id === draft.id)
      const officersNext = exists
        ? prev.officers.map((o) => (o.id === draft.id ? draft : o))
        : [...prev.officers, draft]
      const fleetNext = prev.fleet.map((e) => {
        if (e.id === shipId) return { ...e, assignedOfficerId: draft.id }
        if (e.assignedOfficerId === draft.id)
          return { ...e, assignedOfficerId: undefined }
        return e
      })
      // The captain is the flagship's officer; a regular officer replaces them.
      return {
        ...prev,
        officers: officersNext,
        fleet: fleetNext,
        flagshipId: prev.flagshipId === shipId ? undefined : prev.flagshipId
      }
    })
  }
  const unassignShipOfficer = (shipId: string) => {
    updateEntry(shipId, { assignedOfficerId: undefined })
  }
  const saveRosterOfficer = (draft: officer) => {
    updateDoc((prev) => {
      if (!officerFitsPool(prev.officers, draft, caps)) return prev
      const exists = prev.officers.some((o) => o.id === draft.id)
      return {
        ...prev,
        officers: exists
          ? prev.officers.map((o) => (o.id === draft.id ? draft : o))
          : [...prev.officers, draft]
      }
    })
  }
  const deleteOfficer = (officerId: string) => {
    updateDoc((prev) => ({
      ...prev,
      officers: prev.officers.filter((o) => o.id !== officerId),
      fleet: prev.fleet.map((e) =>
        e.assignedOfficerId === officerId
          ? { ...e, assignedOfficerId: undefined }
          : e
      )
    }))
  }
  /** Take an officer off their ship but keep them in the roster. */
  const unassignOfficer = (officerId: string) => {
    updateDoc((prev) => ({
      ...prev,
      fleet: prev.fleet.map((e) =>
        e.assignedOfficerId === officerId
          ? { ...e, assignedOfficerId: undefined }
          : e
      )
    }))
  }
  const saveCaptain = (next: officer | null) => {
    updateDoc((prev) => ({
      ...prev,
      captain: next,
      // A removed captain can't command a flagship.
      flagshipId: next ? prev.flagshipId : undefined
    }))
  }
  /** Assign the captain to a ship as its officer (or clear with undefined). */
  const saveFlagship = (shipId: string | undefined) => {
    updateDoc((prev) => {
      const valid = !!shipId && prev.fleet.some((e) => e.id === shipId)
      return {
        ...prev,
        flagshipId: valid ? shipId : undefined,
        // The captain occupies the officer slot of the ship they command.
        fleet: valid
          ? prev.fleet.map((e) =>
              e.id === shipId ? { ...e, assignedOfficerId: undefined } : e
            )
          : prev.fleet
      }
    })
  }
  const removeRosterEditorOfficer = () => {
    if (!rosterEditor?.officer) return
    deleteOfficer(rosterEditor.officer.id)
    setRosterEditor(null)
  }

  const onStrip = () => {
    if (!activeTile) return
    updateEntry(activeTile.id, {
      weapons: {},
      fighters: [],
      hullmods: [],
      smods: [],
      capacitors: 0,
      vents: 0
    })
  }
  const updateGrid = () => {
    if (!gridRef.current) return
    const { height, width } = gridRef.current.getBoundingClientRect()
    const rows = Math.floor(height / GRID_SIZE)
    const cols = Math.floor(width / GRID_SIZE)
    setGrid({ rows, cols })
  }
  const renderGrid = () => {
    const gridItems = []
    if (grid !== null) {
      for (let i = 0; i <= grid.cols; i++) {
        gridItems.push(
          <div
            key={`v-${i}`}
            className="absolute top-0 h-full w-0.5 opacity-10 bg-blue-300"
            style={{ left: `${i * GRID_SIZE}px` }}
          ></div>
        )
      }
      for (let i = 0; i <= grid.rows; i++) {
        gridItems.push(
          <div
            key={`h-${i}`}
            className="absolute left-0 h-0.5 w-full opacity-10 bg-blue-300"
            style={{ top: `${i * GRID_SIZE}px` }}
          ></div>
        )
      }
    }

    return gridItems
  }

  return (
    <div
      className="relative flex h-dvh w-full flex-col gap-2 bg-gray-950 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-4 lg:flex-row lg:gap-0 lg:p-6"
      style={bgImage ? { backgroundImage: `url(bgs/${bgImage})` } : undefined}
    >
      {!ready && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-gray-950">
          <Spinner />
        </div>
      )}
      {/* Mobile commander bar: captain, officer roster and fleet summary */}
      <div className="flex flex-col gap-1 lg:hidden">
        <div className="flex items-stretch gap-1.5">
          <div className="flex h-11 shrink-0 items-center border border-cyan-900 bg-gray-950/70">
            <OfficerPortrait
              compact
              officer={captain}
              onClick={() => setShowCaptain(true)}
            />
            <button
              type="button"
              onClick={() => setShowCaptain(true)}
              className="min-w-0 max-w-28 self-stretch pl-1.5 pr-2 text-left touch-manipulation"
            >
              <span className="block truncate text-[11px] text-cyan-100">
                {captain
                  ? `${captain.firstName} ${captain.lastName}`
                  : "Fleet captain"}
              </span>
              <span className="block truncate text-[9px] text-cyan-200/60">
                {captain ? `Lv ${captain.level}` : "Assign"}
                {flagship ? ` · ★ ${flagship.ship.meta.hullName}` : ""}
              </span>
            </button>
          </div>
          <div className="min-w-0 flex-1">
            <OfficerRosterPanel
              compact
              officers={officers}
              fleet={fleet}
              caps={caps}
              onEdit={(o) => setRosterEditor({ officer: o })}
              onCreate={() => setRosterEditor({ officer: null })}
              onDelete={deleteOfficer}
              onUnassign={unassignOfficer}
            />
          </div>
        </div>
        <div className="flex items-stretch gap-1">
          <div className="min-w-0 flex-1">
            <FleetStats fleet={fleet} officers={officers} compact />
          </div>
          <ShareFleetButton compact />
        </div>
      </div>
      <div
        ref={railRef}
        className="flex shrink-0 snap-x snap-mandatory items-stretch gap-2 overflow-x-auto overflow-y-hidden pb-1 lg:h-full
          lg:w-[15%] lg:max-2xl:w-[17%] lg:max-xl:w-[19%] lg:max-lg:w-[21%]
          lg:snap-none lg:flex-col lg:gap-0 lg:overflow-x-hidden lg:overflow-y-auto lg:bg-gray-950/70 lg:pb-0"
      >
        <div className="hidden shrink-0 lg:block lg:w-full">
          <div className="flex flex-col items-center gap-1 py-2">
            <span className="text-xs text-cyan-200/70">Fleet captain</span>
            <OfficerPortrait
              officer={captain}
              onClick={() => setShowCaptain(true)}
            />
            {captain && (
              <span className="text-xs text-cyan-100 text-center">
                {captain.firstName} {captain.lastName} · {captain.level}
              </span>
            )}
          </div>
          <OfficerRosterPanel
            officers={officers}
            fleet={fleet}
            caps={caps}
            onEdit={(o) => setRosterEditor({ officer: o })}
            onCreate={() => setRosterEditor({ officer: null })}
            onDelete={deleteOfficer}
            onUnassign={unassignOfficer}
          />
          <FleetStats fleet={fleet} officers={officers} />
          <div className="px-2 pb-2">
            <ShareFleetButton />
          </div>
        </div>
        {sortedFleet.map((entry) => (
          <div
            key={entry.id}
            data-ship-id={entry.id}
            className="w-24 shrink-0 snap-start sm:w-28 lg:w-full lg:shrink"
          >
            <SidebarShipTile
              onClick={onTileClick}
              active={activeTileId === entry.id}
              entry={entry}
              flagship={entry.id === flagshipId}
              officer={
                entry.assignedOfficerId
                  ? officers.find((o) => o.id === entry.assignedOfficerId)
                  : undefined
              }
              removeOne={removeOne}
            />
          </div>
        ))}
        <div className="w-24 shrink-0 snap-start sm:w-28 lg:w-full lg:shrink-0">
          <AddShipButton />
        </div>
      </div>
      <div
        ref={gridRef}
        id="grid"
        className="relative min-h-0 flex-1 overflow-y-auto bg-gray-950/50 font-semibold text-lg bg-cover text-blue-200 lg:h-full lg:overflow-hidden"
      >
        <div
          id="screen"
          className="absolute inset-0 z-0 opacity-20 bg-[#49dbff]"
        ></div>
        {renderGrid()}
        <div className="relative z-10 w-full min-h-full">
          {showCaptain && (
            <OfficerSelectionModal
              captainMode
              officer={captain}
              caps={caps}
              onClose={() => setShowCaptain(false)}
              onSave={(officer) => {
                saveCaptain(officer)
                setShowCaptain(false)
              }}
              onRemove={() => {
                saveCaptain(null)
                setShowCaptain(false)
              }}
            />
          )}
          {rosterEditor && (
            <OfficerSelectionModal
              officer={rosterEditor.officer}
              roster={officers}
              caps={caps}
              onClose={() => setRosterEditor(null)}
              onSave={(officer) => {
                saveRosterOfficer(officer)
                setRosterEditor(null)
              }}
              onRemove={
                rosterEditor.officer ? removeRosterEditorOfficer : undefined
              }
            />
          )}
          {activeTile && (
            <ActiveShipPanel
              activeTile={activeTile}
              officer={activeOfficer}
              roster={officers}
              captain={captain}
              isFlagship={activeTile.id === flagshipId}
              onAssignCaptain={() => saveFlagship(activeTile.id)}
              onUnassignCaptain={() => saveFlagship(undefined)}
              caps={caps}
              onCapacitorsIncrement={onCapacitorsIncrement}
              onCapacitorsDecrement={onCapacitorsDecrement}
              onVentsIncrement={onVentsIncrement}
              onVentsDecrement={onVentsDecrement}
              onCustomNameChange={onCustomNameChange}
              onWeaponsChange={onWeaponsChange}
              onFightersChange={onFightersChange}
              onHullmodsChange={onHullmodsChange}
              onSmodsChange={onSmodsChange}
              onOfficerSave={(o) => saveShipOfficer(activeTile.id, o)}
              onOfficerRemove={() => unassignShipOfficer(activeTile.id)}
              onStrip={onStrip}
            />
          )}
          {children}
        </div>
        <div className="ss-fine-pointer-only pointer-events-none absolute bottom-6 right-3 text-right text-xs font-normal text-blue-200/70 leading-tight">
          <p>right click to remove weapon/fighter</p>
          <p>shift + click to place the previously placed weapon/fighter</p>
        </div>
      </div>
    </div>
  )
}
