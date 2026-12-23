# Starsector Online Fleet Builder
React SPA for creating starsector fleets: assign weapons, hullmods, fighters, and officers.

## Done

- unmodified game data parsing
- add ships to fleet
- allocate vents & capacitors
- share whole fleet via url (ships, loadouts, officer roster, captain)
- view ship details
- render weapon slots
- add weapons
- view weapon details
- add fighters
- view fighter details
- view hullmod details 
- add hullmods to ships
- build in hullmods
- vertical layout support
- fleet wide stats (nav/ecm rating, max burn level, etc.)
- fleet-level officer roster with captain, officer and AI-core types
- assign officers to ships (one commander per ship, 8 officers + 8 AI cores)
- customize officer skills (officer skill list, captain skill tree with tiering)
- officer skill effects on displayed ship stats (see `lib/officerEffects`)

## In Progress (in order of importance)

- autofit variants
- shortcuts

## Share links

Fleets travel in the URL hash (`#fleet=...`). For shorter links, `shortener/`
contains an optional Cloudflare Worker + KV service that stores the hash and
serves `/f/<code>` redirects; see [shortener/README.md](shortener/README.md).
Set `VITE_SHORTENER_URL` to the deployed shortener origin at build time - the
Share button shortens through it and falls back to the full link when unset or
unreachable.

## Roadmap

- customize weapon groups
- export fleet into a processable format
- modded ships support

## Development setup
- run these in order
  - `npm install`
  - `npm run generate:manifest`
  - `npm run generate:dicts`
  - `npm run dev`
- visit `localhost:3000` in browser
- `npm test` runs the unit tests (fleet codec round-trip, officer parsing
  and officer skill effects)

## Component architecture

State lives in `Screen` (`src/components/screen.tsx`). It owns the
`fleetEntry[]` fleet plus the `activeTile`, and every mutation flows back
through it and into the URL hash.

```
routes → Screen ─┬─ sidebar: SidebarShipTile[] + AddShipButton
                 │                │                    │
                 │                │                    └─ ShipSelectionModal ─┐
                 │                │                                           │
                 │                └─ onTileClick / removeOne                  ▼
                 │                                          decode → merge → hydrate → encode
                 ├─ ActiveShipPanel (activeTile + callbacks)
                 │     ├─ useLoadoutOp ── derived OP, modded stats, wouldExceed* guards
                 │     ├─ StatCluster ── caps/vents hold-to-repeat ─┐
                 │     ├─ ShipDisplay ── slots ── WeaponSelectionModal
                 │     ├─ FighterBay column ── FighterSelectionModal
                 │     ├─ HullmodRoster ── HullmodSelectionModal
                 │     ├─ ShipInfoCard / ShipName / ZoomControls / Strip btn
                 │     └─ hover tooltips (Weapon / Fighter / Hullmod)
                 └─ URL hash param ── fleetCodec
```

## Data propagatation

1. **User acts** in a component (e.g. mounts a weapon, adds vents/caps, picks a hullmod).
2. **Guard first**: the component checks a `wouldExceed*` guard /
   `disabled` flag from `useLoadoutOp`, so illegal states dont dispatch.
3. **Callback up**: the component calls its `onXChange` prop (`onWeaponsChange`,
   `onFightersChange`, `onHullmodsChange`, caps/vents handlers), owned by
   `Screen`.
4. **Setters** patch the entry in both `fleet` and
   `activeTile`, then `syncHash(next)` re-encodes the fleet into url param
   `#fleet=…` via `encodeFleetToHash`.
5. **Re-render down**: new `activeTile` → `useLoadoutOp` recomputes spent OP,
   modded stats, guards → `StatCluster`, roster, bays, sidebar tile all
   reflect the new state.

## Data parsers

- `lib/shipParser` / `weaponParser` / `projectileParser`
  -  raw `.ship` / `.skin` / `.wpn` / `.proj` files (+ generated manifests).
- `lib/csvParser`
  - `ship_data` / `weapon_data` / `wing_data` / `hull_mods` stats, selectability, OP costs, mount compatibility context
  - hullmod installability (`isHullModSelectable`, `getHullModInapplicability`).
- `lib/officerParser`
  - officer names/personalities, skill metadata, `.skill` definitions and type caps
  - `public/data/characters/skills/skill_descriptions.json` holds the gameplay effect text shown in the skill list/tree. It is generated from the game's skill Java sources with `node scripts/generate-skill-descriptions.mjs <skills-src-dir>` (only needed when the game data is updated).

### Game Data
_Files_

- data/hullmods/hull_mods.csv - public/data/hull_mods.csv
- data/hulls/ship_data.csv + data/hulls/wing_data.csv - public/data
- data/weapons/weapon_data.csv - public/data
- data/hulls (.ship/.skin) - public/data/ships + public/data/skins
- data/weapons (.wpn/.proj) - public/data/weapons + public/data/proj
- generated *-manifest.json - public/data (via `npm run generate:manifest`)

_Images_ 

- grahpics/hullmods - public/hullmods (converted to .webp)
- graphics/missiles - public/missiles (converted to .webp)
- graphics/ships - public/ships (converted to .webp)
- grapics/weapons - public/weapons (stays as pngs)
