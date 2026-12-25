// The Slayer plans' shared part (plans/slayer-chaeldar.ts, slayer-vannaka.ts, slayer-turael.ts): `slayerPhases(spec)` builds the phases that work a
// task off (restock, fight until the game says it is done, ask the master for the next), from a table of spots.
// The task is read from what the game said (`v.slayer`, lib/slayer.ts); each phase computes its params from it, so a spot is a row of
// data, not a phase. Design: docs/slayer-design.md. The code is in lib/slayer/: spots.ts (the spot tables, ways in, banks and Slayer-shop
// gear), rules.ts (what the view says: task, supplies, spot, losses), phases.ts (the phases).
// Note: lib/slayer/ sits beside lib/slayer.ts, and `'../slayer'` inside the folder resolves to the file (a file wins over a directory), so a lib/slayer/index.ts would be shadowed.
export {
    BAG_OF_SALT,
    type BankId,
    BRIMHAVEN_SPOTS,
    CHAELDAR_SPOTS,
    EARMUFFS,
    FREMENNIK_SPOTS,
    type Gear,
    type Isle,
    KALPHITE_SPOTS,
    KARAMJA,
    KARAMJA_SPOTS,
    type Leg,
    type Ladder,
    LEAF_BLADED_SPEAR,
    MIRROR_SHIELD,
    NOSE_PEG,
    SLAYER_GEAR,
    type SlayerSpot,
    SPECTER_SPOTS,
    TOWER_SPOTS,
    TOWER_TOP_SPOTS,
    TURAEL_KINDS,
    UNFIGHTABLE_KINDS,
    TURAEL_SPOTS,
    VANNAKA_SPOTS,
    type Via,
    WEREWOLF_SPOTS,
} from './slayer/spots';
export {
    MELEE,
    type Melee,
    SLAYER_ALERTS,
    SLAYER_BANK_NEEDS,
    SLAYER_SUPPLIES,
    type SlayerPlanSpec,
    slayerDeadEnds,
    slayerRequires,
    slayerWays,
    taskRequirement,
    tripNeeds,
    trainSkill,
} from './slayer/rules';
export { slayerPhases } from './slayer/phases';
