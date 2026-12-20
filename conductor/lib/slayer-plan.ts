// The Slayer plans' shared part: which monster a task is fought as and where (a spot per task), and the phases that
// work a task off: restock, fight until the game says the task is done, ask the master for the next one.
// The task is read from what the game said (`v.slayer`, lib/slayer.ts), and a phase's params are static, so each
// task gets its own combat phase, chosen by `v.slayer.key` (and one per melee skill it may train, see `train`). Spots are from the world index (wiki/npcs/<npc>.md,
// wiki/places/); the task names and what each master hands out are the content's (skill_slayer/configs/
// task_name.enum, slayer_master_tasks.dbrow, slayer_tasks.dbrow). Used by plans/slayer-vannaka.ts and
// plans/slayer-turael.ts.
// The code is in lib/slayer/: spots.ts (spot tables, ways in, banks and the Slayer-shop gear), predicates.ts (the plan-view tests, the spec, the kit tables and tunables), phases.ts (the phases).
// Note: lib/slayer/ sits beside lib/slayer.ts, and `'../slayer'` inside the folder resolves to the file (a file wins over a directory), so a lib/slayer/index.ts would be shadowed.
export {
    BAG_OF_SALT,
    type BankId,
    CHAELDAR_SPOTS,
    EARMUFFS,
    FREMENNIK_SPOTS,
    type Gear,
    JAILER_COMBAT,
    KALPHITE_SPOTS,
    type Ladder,
    LEAF_BLADED_SPEAR,
    MIRROR_SHIELD,
    NOSE_PEG,
    SLAYER_GEAR,
    type SlayerSpot,
    SPECTER_SPOTS,
    TOWER_SPOTS,
    TURAEL_KINDS,
    TURAEL_SPOTS,
    VANNAKA_SPOTS,
    type Via,
    WEREWOLF_SPOTS,
} from './slayer/spots';
export {
    CHECK_PHASE,
    fightable,
    GEM_PHASE,
    MELEE,
    type Melee,
    SLAYER_BANK_NEEDS,
    type SlayerPlanSpec,
    slayerRequires,
    type TrainPolicy,
    trainSkill,
} from './slayer/predicates';
export { slayerPhases } from './slayer/phases';
