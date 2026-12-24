// What the gate scan (gate-scan.ts) takes and gives: a trigger's candidate, a bound run's landing, and the names of a
// trigger and of a move across its loc.
import type { HpDamage, Quest, Tile } from '../types';
import type { Config } from './configs';
import type { Constant } from './constants';
import type { LoadoutProc } from './loadout';
import type { Callable, Trigger } from './triggers';

/** A move that crosses the loc, as GateMove.to writes it; any other `to` is a coord literal. */
export const CROSS = 'cross';

/**
 * What a candidate is. `gate`: a steady requirement opens it. `side-effect`: always passable, the check
 * only advances a quest or a dialogue. `temporary-block`: shut only during a quest stage. `quest-window`:
 * open only between two stages, shut before and after. `unclear`: the scan can't say (the walker
 * stopped, or no move is left once the impossible paths are dropped).
 */
export type GateKind = 'gate' | 'side-effect' | 'temporary-block' | 'quest-window' | 'unclear';

/** One minimal way to make a move: what it needs, and the sides the path stood on (Side, or the condition). */
export interface GateOption {
    requires: string[];
    sides: string[];
}

/** A move a candidate's trigger makes, and the minimal ways to make it. */
export interface GateMove {
    /** CROSS, or the coord literal the move lands on. */
    to: string;
    options: GateOption[];
}

export interface GateCandidate {
    /** The trigger as its header names it: `oploc1,chefdoor`, `oploc1,_shilo_metalgate` (a category). */
    trigger: string;
    /** The trigger's header line, `file:line`. */
    source: string;
    /** What the scan makes of it, for gates.ts to confirm. */
    kind: GateKind;
    /** By `to`. */
    moves: GateMove[];
    /** The conditions it branched on before a move, as `` `text` (file:line) ``, each once in order met. */
    conditions: string[];
    /**
     * The conditions it branched on before a move that the scan can't read (not a dialogue choice or a random
     * draw), as `conditions` lists them: they gate nothing in `moves`, so gates.ts says what they do.
     */
    unread: string[];
    /**
     * Quest windows: moves open only between two stages, and blocks shut only during one, as
     * `<to or block>: <conditions>`.
     */
    windows: string[];
    /**
     * What names each `quest:<id>>=<n>` in `moves`: the stage constant it was compared with (`^name`), one
     * past it for a `>` (`^name+1`), or the number when the script names no constant.
     */
    stages: Record<string, string>;
    /** For `unclear`: what stopped the walker. */
    why?: string;
}

export interface GateScanInput {
    triggers: readonly Trigger[];
    callables: readonly Callable[];
    /** The `[queue,name]` scripts (triggers.ts parseQueues): one a path queues runs once the trigger ends. */
    queues?: readonly Callable[];
    constants: ReadonlyMap<string, Constant>;
    quests: readonly Quest[];
    /** Loadout rule id -> the proc that checks it (gates.ts LOADOUT_PROCS). */
    loadoutProcs: Readonly<Record<string, LoadoutProc>>;
    /** Config names a bare name may be (objs, locs, npcs): what `def_obj $key = brass_key` holds. */
    names: ReadonlySet<string>;
    /** Tool-checker procs and the obj categories they accept (sources/conditions.ts toolCheckers). */
    tools?: ReadonlyMap<string, readonly string[]>;
}

/** What a bound run (gateLander) reads of the world beyond the scripts. */
export interface LanderWorld {
    /** The loc configs: a loc's params and category, and whether a loc blocks. */
    locConfigs: ReadonlyMap<string, Config>;
    /** MAP_BLOCKED (ServerOps.ts): the tile's collision blocks walking (GameMap.ts isMapBlocked). */
    mapBlocked(tile: Tile): boolean;
    /**
     * LOC_FIND (LocOps.ts:79): the loc of config `config` placed on `tile`, its shape and angle, or undefined when
     * none is. Absent: no `loc_find` is settled, and the call that holds it is not run.
     */
    locAt?(tile: Tile, config: string): { shape: number; angle: number } | undefined;
}

/** One placed loc and the tile the player uses it from: what a bound run knows that the scan doesn't. */
export interface Binding {
    config: string;
    tile: Tile;
    shape: number;
    angle: number;
    stand: Tile;
}

/** A `stat_random(stat, low, high)` a path rolled, at its script line (`source`, `file:line`). */
export interface SeenRoll {
    stat: string;
    low: number;
    high: number;
    source: string;
}

/**
 * What a move past a gate's check does from one stand, on one path an account meeting the gate's
 * requirements can take (gateLander): lands the player on a tile (`player` when the tile follows the
 * stand; `move` the last move the scan counts outside every call it counts as one move, Path.outer; `roll` the
 * roll it succeeded at, or `unrolled` why a roll it is behind can't be taken: two on the path, or bounds not
 * known offline; `free` when the path needs nothing, a side the script lets through, with `waits` the waits it
 * passed on the way, as `` `text` (file:line) ``), opens the loc, or can't be
 * told offline (`why`, with the construct and its script line). A path that failed a roll is a
 * `fail`: where it leaves the player (`tile`, absent when no command moved them), and the ticks and damage it
 * takes (Path.ticks, Path.damage), or why those are not known. A landing's `ticks` are what the path that lands
 * there takes (Path.ticks), absent when a delay on it is not known offline (Path.untimed).
 */
export type LandingOutcome =
    | {
          k: 'landing';
          tile: Tile;
          player: boolean;
          at: string;
          move: string;
          ticks?: number;
          roll?: SeenRoll;
          unrolled?: string;
          free?: true;
          waits?: string[];
      }
    | { k: 'opens'; at: string }
    | { k: 'underived'; why: string }
    | { k: 'fail'; roll: SeenRoll; tile?: Tile; ticks: number; damage: HpDamage }
    | { k: 'fail'; roll: SeenRoll; why: string };

/** A trigger's name as its header writes it. */
export const triggerKey = (t: Trigger): string => `${t.kind}${t.on}${t.op},${t.category ? '_' : ''}${t.target}`;

/** What the scan makes of one trigger (scanTrigger). */
export type TriggerScan = { candidate: GateCandidate } | { moves: string[] } | null;

/** scanTrigger's: what the scan makes of a trigger, and its walker's untimed queues in some scripts (untimedQueues). */
export interface TriggerScanner {
    (t: Trigger): TriggerScan;
    untimedQueues(scripts: readonly { file: string; line: number; body: string }[]): string[];
}
