// What the walker crosses by walking up to a wall door and opening it, from the world index's gate rows: which rows
// (isWalkerDoor) and why the others are not (doorRefusal). lib/walk-graph.ts builds its `doors` from them and
// actions/paths.ts masks the ones sdk/collision-data.json lacks. A module of its own because paths.ts cannot import
// walk-graph (wiki/world/collision.ts, which walk-graph reads, imports paths.ts). The cycle paths -> walker-doors ->
// actions/toll / wiki/world/reach is safe only because every use is at call time (no top-level use of an import).
import { WALL_SHAPES } from '../../wiki/world/reach';
import type { Gate } from '../../wiki/world/types';
import { isTollGate } from '../actions/toll';

/**
 * The wall shapes of a diagonal door (sdk/collision-data.json lists only shapes 0-3 as doors): the ground pathfinder
 * keeps a wall on its tile, so a walk cannot pass it by walking and opening. Its row is a move (cross.ts sends the
 * door's op from the stand, and the script walks the player through). The Ranging Guild door (2658, 3438) is the one
 * with a skill check (minigames/game_ranging/scripts/ranging_guild_door.rs2).
 */
const DIAGONAL_DOORS: ReadonlySet<number> = new Set([9]);

/** The op actions/walk/doors.ts sends on a closed door (its `OPEN`); actions/toll.ts handles the Al Kharid toll gate. */
const WALKER_OPENS = /^(open|unlock)$/i;
/** A trigger an op on the loc runs (`oploc1,x`), and its op; a use-item trigger (`oplocu`) has none. */
export const triggerOp = (trigger: string): number | undefined => {
    const op = /^(?:op|ap)loc([1-5]),/.exec(trigger)?.[1];
    return op === undefined ? undefined : Number(op);
};
/**
 * Doors whose own Unlock takes the held key (or needs none past a finished quest), by loc config: a consume
 * alternative on these is met by the walk. Elsewhere a consume beside a free alternative is no promise of the
 * script: the Gu'Tanoth city gate lists a gold bar and the relic, but its script checks only the quest varp and the
 * guard throws the player back (quest_itwatchtower.rs2:277, ogre_guard.rs2:43-58).
 */
const SELF_CONSUMING_DOORS: ReadonlySet<string> = new Set(['troll_stronghold_prison_door_closed']);
/** A row the walker cannot meet by opening: coins asked on any alternative (it pays no fee but the toll), or a consume it does not make. */
export const pays = (g: Gate): boolean =>
    g.requires.some(set => set.some(r => r.startsWith('coins:'))) ||
    (!SELF_CONSUMING_DOORS.has(g.loc) && g.requires.some(set => set.some(r => r.startsWith('consume:'))));

/**
 * Doors whose Open the walker sends but whose script then needs what a walk does not do, by loc config: answering a
 * choice (the walker's dialog guard answers no choice).
 */
export const NOT_WALKER_DOORS: ReadonlyMap<string, string> = new Map([
    ['lgstrengthtrialgater', 'asks to force the doors (quests/quest_legends/scripts/quest_legends.rs2:466)'],
    ['lgstrengthtrialgatel', 'asks to force the doors (quests/quest_legends/scripts/quest_legends.rs2:466)'],
]);

/**
 * Key doors the walker crosses by using the key on them (an `oplocu` trigger, which no `Open` reaches), as
 * `<loc config>@<x>,<z>`: those whose script opens the door and walks the player through to its other side. A key door
 * that moves the player elsewhere is a crossing row (wiki/world/gates.ts CURATED_CROSSINGS), not listed here. The
 * waterfall dungeon's Door (2568, 9893), south of the pillar room's corridor, is a plain pass
 * (quest_waterfall.rs2:395-409; landing on the door's own tile when used from the north).
 * Only that north-to-south use was observed in play; the script has no
 * side check, so the reverse edge follows from it. Its other Doors move the player (:389, :401, :405).
 * Taverley Dungeon's Dusty-key Gate (2924, 9803) (areas/area_taverly/dungeon/scripts/jail_doors.rs2:10-35): the key
 * unlocks it and opens-and-closes it through the player's side, and Open from inside walks out (no side check on the
 * key use), so one key edge each way.
 */
const KEY_DOORS: ReadonlySet<string> = new Set([
    'baxtorian_door_2_waterfall_quest@2568,9893',
    'deepdungeondoor@2924,9803',
]);
/** The one obj a gate row asks to be held, when that is all it asks. */
export const keyOf = (g: Gate): string | undefined => {
    const [only, ...rest] = g.requires;
    const held = only?.length === 1 ? /^item:([a-z0-9_]+):held$/.exec(only[0]!) : null;
    return rest.length ? undefined : held?.[1];
};

/**
 * Why a walk does not cross a gated door row (World.gates, a wall with no `to`) by opening it, or undefined when it
 * does: the walker sends Open (actions/walk/doors.ts openDoorAt) and pays only the Al Kharid toll (actions/toll.ts).
 * `opName` is the loc config's name for an op (`op1=Open`). A door it does not open may still be a move
 * (moveRefusal).
 */
export function doorRefusal(g: Gate, opName: (loc: string, op: number) => string | undefined): string | undefined {
    if (isTollGate(g.tile)) return undefined;
    const op = triggerOp(g.trigger);
    if (!op) return `a ${g.trigger.split(',')[0]} trigger (an item used on it)`;
    const name = opName(g.loc, op);
    if (!name || !WALKER_OPENS.test(name)) return `op ${name ?? op}, not Open`;
    if (pays(g)) return 'a payment other than the toll';
    return NOT_WALKER_DOORS.get(g.loc);
}

export const isKeyDoor = (g: Gate): boolean => KEY_DOORS.has(`${g.loc}@${g.tile.x},${g.tile.z}`);

/**
 * A gate row the walk crosses by walking and opening: a straight wall door (no jump, no diagonal one) with no roll that
 * is not a key door the walk uses the key on, and whose Open or Unlock the walker sends (doorRefusal). walkGraph's `doors` are these rows, and
 * actions/paths.ts knows the ones sdk/collision-data.json leaves out of its door list.
 */
export function isWalkerDoor(g: Gate, opName: (loc: string, op: number) => string | undefined): boolean {
    return (
        g.kind === 'gate' &&
        WALL_SHAPES.has(g.shape) &&
        !g.to &&
        !(isKeyDoor(g) && keyOf(g)) &&
        !DIAGONAL_DOORS.has(g.shape) &&
        !g.roll &&
        !doorRefusal(g, opName)
    );
}
