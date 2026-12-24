// Not ported: sdk/actions.ts has no teleport-spell method; closest upstream is castSpell @ 4c2069cc0.
// A standard-spellbook teleport has no target: the client sends IF_BUTTON on the spell's component in the
// magic tab (skill_magic/scripts/spells/teleport.rs2 `[if_button,magic:<name>_teleport]`), so the op is
// a plain `clickComponent` and nothing is walked or targeted. castTeleport sends exactly one cast and never repeats it:
// the script takes the runes and pays the XP before the player is moved (p_delay, then p_telejump), so a cast
// that was sent cannot be told from a lost one by anything but the position, and a resend of an accepted cast would burn
// runes (tasks/teleport.ts sends once more only when no law rune went and no XP was paid).
// Evidence is Magic XP gained AND the bot standing within TELEPORT_TOLERANCE of the spell's destination
// (map_findsquare puts it within 2 tiles of `tele_coord`); the server's refusal messages are read as the
// reason, level and runes included. castWhenFree repeats the click, but only while no law rune has gone.
import type { BotWorldState } from '../../sdk/types';
import { type Op, send, wait } from '../core/op';
import { chebyshev, countItems, findSkill, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { dialogSince, messageCursor, messageSince } from './messages';

/** Ticks to wait for the jump after the click: the cast animation, p_delay(1) and p_delay(0) take about 3. */
export const TELEPORT_WAIT_TICKS = Math.ceil(4000 / TICK_MS);
/** Tiles from the spell's destination that count as arrived (the script lands within 2). */
export const TELEPORT_TOLERANCE = 3;

export interface TeleportSpell {
    name: string;
    /** Component id of the spell in the magic tab (server/content/pack/interface.pack). */
    component: number;
    /** `levelrequired` of skill_magic/configs/magic_spells.dbrow. */
    level: number;
    /** `runesrequired`: rune item name pattern and count (a worn matching staff stands in for its rune). */
    runes: { name: string; rune: RegExp; count: number }[];
    /** `tele_coord`, resolved to world coordinates. */
    dest: { x: number; z: number; level: number };
}

const rune = (element: string) => ({ name: `${element} rune`, rune: new RegExp(`^${element} rune$`, 'i') });
const air = (count: number) => ({ ...rune('Air'), count });
const law = (count: number) => ({ ...rune('Law'), count });

/**
 * The standard-spellbook teleports. Levels, runes and destinations are the dbrow's (`tele_coord` is
 * plane_mx_mz_lx_lz: x = mx * 64 + lx). Ardougne, Watchtower and Trollheim also need their quests; the
 * server's refusal says which.
 */
export const TELEPORTS = {
    varrock: {
        name: 'Varrock Teleport',
        component: 1164,
        level: 25,
        runes: [{ ...rune('Fire'), count: 1 }, air(3), law(1)],
        dest: { x: 3213, z: 3424, level: 0 },
    },
    lumbridge: {
        name: 'Lumbridge Teleport',
        component: 1167,
        level: 31,
        runes: [{ ...rune('Earth'), count: 1 }, air(3), law(1)],
        dest: { x: 3221, z: 3218, level: 0 },
    },
    falador: {
        name: 'Falador Teleport',
        component: 1170,
        level: 37,
        runes: [{ ...rune('Water'), count: 1 }, air(3), law(1)],
        dest: { x: 2965, z: 3378, level: 0 },
    },
    camelot: {
        name: 'Camelot Teleport',
        component: 1174,
        level: 45,
        runes: [air(5), law(1)],
        dest: { x: 2757, z: 3478, level: 0 },
    },
    ardougne: {
        name: 'Ardougne Teleport',
        component: 1540,
        level: 51,
        runes: [{ ...rune('Water'), count: 2 }, law(2)],
        dest: { x: 2661, z: 3301, level: 0 },
    },
    watchtower: {
        name: 'Watchtower Teleport',
        component: 1541,
        level: 58,
        runes: [{ ...rune('Earth'), count: 2 }, law(2)],
        dest: { x: 2933, z: 4713, level: 2 },
    },
    trollheim: {
        name: 'Trollheim Teleport',
        component: 7455,
        level: 61,
        runes: [{ ...rune('Fire'), count: 2 }, law(2)],
        dest: { x: 2890, z: 3679, level: 0 },
    },
} as const satisfies Record<string, TeleportSpell>;

export type TeleportName = keyof typeof TELEPORTS;
export const TELEPORT_NAMES = Object.keys(TELEPORTS) as [TeleportName, ...TeleportName[]];

/**
 * Staves the server counts for a rune (skill_magic/configs/magic_staff.dbrow); only the worn weapon counts
 * (`staff_runes` reads the right-hand slot).
 */
const STAVES: Record<string, RegExp> = {
    air: /^(staff of air|air battlestaff|mystic air staff)$/i,
    water: /^(staff of water|water battlestaff|mystic water staff)$/i,
    earth: /^(staff of earth|earth battlestaff|mystic earth staff|lava battlestaff|mystic lava staff)$/i,
    fire: /^(staff of fire|fire battlestaff|mystic fire staff|lava battlestaff|mystic lava staff)$/i,
};

/** True when a worn staff supplies `runeName` ("Air rune"). */
export function staffSupplies(state: BotWorldState, runeName: string): boolean {
    const element = runeName.split(' ')[0]!.toLowerCase();
    const staff = STAVES[element];
    return !!staff && state.equipment.some(i => staff.test(i.name));
}

/** The runes `spell` still lacks in the inventory and worn staff; none when it can be cast. */
export function shortRunes(state: BotWorldState, spell: TeleportSpell): { name: string; count: number }[] {
    return spell.runes.flatMap(r => {
        if (staffSupplies(state, r.name)) return [];
        const held = state.inventory.filter(i => r.rune.test(i.name)).reduce((n, i) => n + i.count, 0);
        return held < r.count ? [{ name: r.name, count: r.count - held }] : [];
    });
}

/** `shortRunes`, as "3 more Air rune". */
export const missingRunes = (state: BotWorldState, spell: TeleportSpell): string[] =>
    shortRunes(state, spell).map(r => `${r.count} more ${r.name}`);

/** True when the bot stands within `TELEPORT_TOLERANCE` of the spell's destination, on its plane. */
export function atDestination(state: BotWorldState, spell: TeleportSpell): boolean {
    const p = state.player;
    if (!p || p.level !== spell.dest.level) return false;
    return chebyshev({ x: p.worldX, z: p.worldZ }, spell.dest) <= TELEPORT_TOLERANCE;
}

const NO_RUNES = /do not have enough|don't have enough/i;
const LOW_LEVEL = /magic level is not high enough/i;
const WILDERNESS = /mysterious force blocks your teleport/i;
/**
 * teleport.rs2's quest gates ("You must have completed Plague City ...", "You need to have completed the Watchtower
 * Quest / the Eadgar's Ruse Quest ...") and "You haven't learnt how to cast this spell yet.", the quest's scroll unread.
 * Anchored to those strings, as REFUSED is: an unrelated message in the wait must not read as a refusal.
 */
const NOT_LEARNT =
    /must have completed Plague City|need to have completed the (Watchtower|Eadgar's Ruse) Quest|haven't learnt how to cast/i;
/** The duel arena's refusal, a game message too. */
const REFUSED = /Coward! You can't teleport/i;
/**
 * The refusals that arrive as a message box or an NPC/player line, so as a dialog page: Tutorial Island, the
 * Fishing Trawler (swimming, too far from shore), the mime and maze random events, Castle Wars, the Ana barrel.
 */
const REFUSED_DIALOG =
    /cannot teleport from Tutorial Island|Water and magic don't mix|too far from shore|finish my performance|center of the maze|can't leave just like that|can't teleport while holding the barrel/i;

export type TeleportResult =
    | { ok: true; xpGained: number }
    | Failure<'level' | 'not-learnt' | 'no-runes' | 'wilderness' | 'refused' | 'send-failed' | 'no-teleport'>;

const magicXp = (s: BotWorldState) => findSkill(s, 'Magic')?.experience ?? 0;

/** The server's refusal of a cast made at `cursor`, as a message or a dialog page; null when there is none. */
function refusalSince(
    s: BotWorldState,
    cursor: number,
): Failure<'level' | 'not-learnt' | 'no-runes' | 'wilderness' | 'refused'> | null {
    const said = [
        ['no-runes', messageSince(s, cursor, NO_RUNES)],
        ['level', messageSince(s, cursor, LOW_LEVEL)],
        ['not-learnt', messageSince(s, cursor, NOT_LEARNT)],
        ['wilderness', messageSince(s, cursor, WILDERNESS)],
        ['refused', messageSince(s, cursor, REFUSED) ?? dialogSince(s, cursor, REFUSED_DIALOG)],
    ] as const;
    for (const [reason, message] of said) if (message) return { ok: false, reason, message };
    return null;
}

/**
 * Casts `spell` once and waits until the bot stands at its destination with the Magic XP paid.
 * `level`, `not-learnt` (its quest or the scroll), `no-runes`, `wilderness` ("A mysterious force blocks your teleport spell!", above Wilderness level 20)
 * and `refused` are the server's messages or dialog pages; `no-teleport` is XP without the jump, or neither, within the wait: the
 * runes may be gone, so the caller must not cast again unless no law rune went and no Magic XP was paid.
 */
export function* castTeleport(ctx: ActionContext, spell: TeleportSpell): Op<TeleportResult> {
    const before = ctx.state();
    const cursor = messageCursor(before);
    const xp0 = magicXp(before);

    const sent = yield* send({
        type: 'clickComponent',
        componentId: spell.component,
        reason: `cast ${spell.name}`,
    });
    if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };

    const w = yield* wait(
        `cast ${spell.name}`,
        s => (magicXp(s) > xp0 && atDestination(s, spell)) || !!refusalSince(s, cursor),
        TELEPORT_WAIT_TICKS,
    );
    const gained = magicXp(w.state) - xp0;
    if (gained > 0 && atDestination(w.state, spell)) return { ok: true, xpGained: gained };
    const no = refusalSince(w.state, cursor);
    if (no) return no;
    return {
        ok: false,
        reason: 'no-teleport',
        message:
            gained > 0
                ? `${spell.name} paid ${gained} Magic xp but the bot is not at its destination`
                : `${spell.name} had no effect within ${TELEPORT_WAIT_TICKS} ticks`,
    };
}

/** Clicks `castWhenFree` sends before it gives up: the longest script delay it is used behind is a rune bind's `p_delay(3)`, 4 ticks. */
export const CAST_CLICKS = 10;

/** Every teleport of TELEPORTS spends law runes as its cast is accepted. */
export const LAW_RUNE = /^law rune$/i;

/**
 * Casts `spell` on the first tick the server takes it: the click is repeated every tick while no law rune has gone,
 * so a cast behind a script delay (a rune bind's) loses none waiting to be sure it is over. Unlike `castTeleport` that
 * is safe to repeat here: a click inside a delay does nothing (teleport.rs2 `p_finduid`), and an accepted cast takes its
 * law runes that same tick and delays the player until the jump, so the one click that may still be on its way
 * then is dropped too. A random event that is due eats one click (teleport.rs2 `afk_event`: the event comes, no rune
 * goes, no word is said) and the next one casts. Fails as `castTeleport` does. `clicks` bounds the sends; `stop` ends them
 * before the next one: with no law rune seen gone, though a cast just taken may show only a tick or more later.
 */
export function* castWhenFree(
    ctx: ActionContext,
    spell: TeleportSpell,
    { clicks = CAST_CLICKS, stop }: { clicks?: number; stop?: (s: BotWorldState) => boolean } = {},
): Op<TeleportResult> {
    let s = ctx.state();
    const cursor = messageCursor(s);
    const laws = countItems(s, LAW_RUNE);
    const xp0 = magicXp(s);
    for (let i = 0; i < clicks && countItems(s, LAW_RUNE) >= laws; i++) {
        const no = refusalSince(s, cursor);
        if (no) return no;
        if (i > 0 && stop?.(s)) break;
        const sent = yield* send({
            type: 'clickComponent',
            componentId: spell.component,
            reason: `cast ${spell.name}`,
        });
        if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };
        s = (yield* wait(`cast ${spell.name}`, () => false, 1)).state;
    }
    if (countItems(s, LAW_RUNE) < laws) {
        const w = yield* wait(`${spell.name} jump`, st => atDestination(st, spell), TELEPORT_WAIT_TICKS);
        if (w.kind === 'met') return { ok: true, xpGained: magicXp(w.state) - xp0 };
    }
    return (
        refusalSince(s, cursor) ?? {
            ok: false,
            reason: 'no-teleport',
            message: `${spell.name} did not take the bot away`,
        }
    );
}
