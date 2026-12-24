// The spellbook teleports of a walk's plan: which one saves enough to be cast, with the runes held or a bank's.
import type { BotWorldState } from '../../../sdk/types';
import type { Tile } from '../../lib/connectors';
import { inFight } from '../../lib/interrupts';
import { countItems, exactName, findSkill } from '../../lib/util';
import { bankDetourTicks, type Detour, nearestWay, type WalkSearch, type Way } from '../../lib/walk-graph';
import { wildernessLevel } from '../../lib/wilderness';
import { packetAmounts } from '../bank';
import type { ActionContext, WalkSpells } from '../context';
import {
    missingRunes,
    shortRunes,
    staffSupplies,
    TELEPORT_NAMES,
    type TeleportName,
    TELEPORTS,
    type TeleportSpell,
} from '../teleport';
import { type Learned, SPELL_QUESTS, spellKey } from './learned';
import { runMemory } from './run-memory';

/** Typical ticks a spell teleport takes when it works (the animation and the jump), as priced in a plan; the cast waits at most TELEPORT_WAIT_TICKS. */
export const SPELL_CAST_TICKS = 5;

/**
 * The ticks a spell must save over the way without it to be cast: the runes (law runes above all) are worth more than a
 * short leg, and a plan's own return trips stay on foot.
 */
export const SPELL_MIN_SAVING_TICKS = 40;

/** The Wilderness level above which the server refuses a teleport (teleport.ts WILDERNESS). */
const SPELL_MAX_WILDERNESS = 20;

/**
 * The items teleport.rs2 deletes on a cast (post_tele_checks; the Haunted Mine's fungus turns to ashes) or refuses it for
 * (tele_checks), by their names. The last line is what Peer the Seer's house of riddles hands out (clear_peer_trial_items).
 */
const TELEPORT_LOST_ITEMS = new RegExp(
    `^(${[
        'Plague sample|Karamjan rum|Monkey|Ana in a barrel|Glowing fungus',
        "Vase|Frozen vase|Vase of water|Sealed vase|Vase lid|(\\d/\\d\\w+ full|Full|Empty|Frozen) (bucket|jug)|Seers' key|Frozen key|Magnet|Small pick|Toy ship|Blue thread|Red herring|Sticky red goop|Red disk|Wooden disk",
    ].join('|')})$`,
);

/** Whether a cast leaves the runes a later leg needs: held and banked, by the bank's record (none: only the pack counts). */
export function leavesKept(
    s: BotWorldState,
    spell: TeleportSpell,
    keep: WalkSpells['keep'],
    banked: ActionContext['bank'],
): boolean {
    return spell.runes.every(
        r =>
            !keep[r.name] ||
            staffSupplies(s, r.name) ||
            countItems(s, r.rune) + (banked?.(r.name) ?? 0) - r.count >= keep[r.name]!,
    );
}

/**
 * What the runes of a walk's cast must save, the way by the bank counted, to be taken from it: a Law rune costs
 * 40 coins, and 240 at an emptied shelf, some 20 ticks of earning; those left are for the later walks, whose casts save 40 at
 * the least and some 130 on average (test/route-casts.test.ts).
 */
export const FETCH_MIN_SAVING_TICKS = 50;

/** Ticks a bank at which a fetched cast failed is left out of the run's later fetches: a walk's longest, twice. */
const SHUN_TICKS = 400;

const standKey = (t: Tile) => `${t.level},${t.x},${t.z}`;

/** The banks of `banks` a fetch may go to now. */
const fetchBanks = (ctx: ActionContext, banks: readonly Tile[]) => {
    const until = runMemory(ctx).shunned;
    const now = ctx.state().tick;
    return banks.filter(b => now >= (until.get(standKey(b)) ?? 0));
};

/** Leaves a bank out of the run's fetches for SHUN_TICKS: a fetched cast failed there. */
export function shunBank(ctx: ActionContext, stand: Tile): void {
    runMemory(ctx).shunned.set(standKey(stand), ctx.state().tick + SHUN_TICKS);
}

/**
 * The way the walk takes with the teleports it may cast (`Learned.spells`): `plain`, the best without one, or a shorter
 * one that casts with the runes held or, on a route, with a bank's. Notes in `rec.dry` a better spell left out for want of
 * runes.
 */
export function withSpells(
    ctx: ActionContext,
    s: BotWorldState,
    from: Tile,
    targets: readonly Tile[],
    search: WalkSearch,
    plain: Way | undefined,
    detour: Detour | undefined,
    rec: Learned,
): Way | undefined {
    // a bot in a fight starts no cast on the route's leave: getting out of one is its plan's to decide
    const { spells } = rec;
    const ofRoute = typeof spells === 'object' && 'keep' in spells;
    if (!spells || (ofRoute && inFight(s))) return plain;
    const { bank: counted } = ctx;
    const leaves = (spell: TeleportSpell) =>
        spells === true ||
        (ofRoute ? leavesKept(s, spell, spells.keep, counted) : leavesKept(s, spell, spells.leaves, undefined));
    const runesFor = (spell: TeleportSpell) => !missingRunes(s, spell).length && leaves(spell);
    // each spell's way on is searched once: the choices below differ in the runes only
    const ways = new Map<TeleportName, Way | undefined>();
    const onwardOf = (name: TeleportName) => {
        if (!ways.has(name)) ways.set(name, nearestWay(TELEPORTS[name].dest, targets, search));
        return ways.get(name);
    };
    const best = spellWay(s, from, onwardOf, search, plain, rec, runesFor) ?? plain;
    const fetched =
        ofRoute &&
        !rec.noFetch &&
        best &&
        detour &&
        fetchWay(s, from, onwardOf, search, best, rec, { ...detour, banks: fetchBanks(ctx, detour.banks) }, leaves);
    if (fetched) {
        rec.dry = undefined;
        return fetched;
    }
    // The same choice with runes to spare: a better spell than the one made is left out for want of them.
    const wanted = spellWay(s, from, onwardOf, search, plain, rec, () => true);
    const first = wanted?.hops[0];
    rec.dry =
        wanted && best && first?.kind === 'spell' && wanted.runTicks < best.runTicks
            ? { spell: first.spell, saves: Math.round(best.runTicks - wanted.runTicks) }
            : undefined;
    return best;
}

/**
 * The way that casts the spellbook teleport saving the most ticks over `plain` (at least SPELL_MIN_SAVING_TICKS), or
 * undefined: a spell the account can cast now (Magic level, its quest, `runesFor`) whose destination
 * is not given up on, cast outside the Wilderness above level 20 and on to a way from its landing. Runes in the bank
 * are fetchWay's. The cast is the way's first hop, made where the bot stands; with no plain way there is none to beat, so
 * none is offered.
 */
function spellWay(
    s: BotWorldState,
    from: Tile,
    onwardOf: (name: TeleportName) => Way | undefined,
    search: WalkSearch,
    plain: Way | undefined,
    rec: Learned,
    runesFor: (spell: TeleportSpell) => boolean,
): Way | undefined {
    if (!plain || plain.runTicks < SPELL_MIN_SAVING_TICKS + SPELL_CAST_TICKS) return undefined;
    if (wildernessLevel(from.level, from.x, from.z) > SPELL_MAX_WILDERNESS) return undefined;
    if (countItems(s, TELEPORT_LOST_ITEMS)) return undefined;
    const magic = findSkill(s, 'Magic')?.level ?? 1;
    let best: Way | undefined;
    for (const name of TELEPORT_NAMES) {
        const spell: TeleportSpell = TELEPORTS[name];
        if (magic < spell.level || !runesFor(spell)) continue;
        const quest = SPELL_QUESTS[name];
        if (quest && !search.account.met?.has(`quest:${quest}`)) continue;
        if (rec.avoid.has(spellKey(name)) || rec.skipped.has(spellKey(name))) continue;
        const landing = spell.dest;
        const onward = onwardOf(name);
        if (!onward) continue;
        const total = SPELL_CAST_TICKS + onward.runTicks;
        if (total + SPELL_MIN_SAVING_TICKS > plain.runTicks || (best && total >= best.runTicks)) continue;
        best = {
            target: onward.target,
            runTicks: total,
            chain: onward.chain,
            hops: [{ kind: 'spell', spell: name, stand: from, landing, requires: [[]] }, ...onward.hops],
        };
    }
    return best;
}

/** A rune's config name, as the bank detour withdraws it. */
const runeObj = (name: string) => name.toLowerCase().replace(' ', '');

/**
 * The way that takes the runes of its one cast from the bank nearest by and casts there, when that saves
 * FETCH_MIN_SAVING_TICKS over `held`, the best way with what the pack holds; undefined otherwise. For a leg begun elsewhere
 * than planned, whose runes stayed in the bank. The pack needs a free slot for each rune it has none of, and only until the
 * cast: it takes no more than that spends, so nothing is carried on into a death or out of a slot count. `leaves` is the
 * route's word on what later legs need, pack and bank together. fetchHop makes the stop and the cast as one hop.
 */
function fetchWay(
    s: BotWorldState,
    from: Tile,
    onwardOf: (name: TeleportName) => Way | undefined,
    search: WalkSearch,
    held: Way,
    rec: Learned,
    detour: Detour,
    leaves: (spell: TeleportSpell) => boolean,
): Way | undefined {
    const banked = (spell: TeleportSpell) => {
        const short = shortRunes(s, spell);
        return (
            leaves(spell) &&
            short.every(r => detour.bank(runeObj(r.name)) >= r.count) &&
            short.filter(r => !countItems(s, exactName(r.name))).length <= detour.free
        );
    };
    const onward = spellWay(s, from, onwardOf, search, held, rec, banked);
    const [cast, ...rest] = onward?.hops ?? [];
    if (!onward || cast?.kind !== 'spell') return undefined;
    const takes = shortRunes(s, TELEPORTS[cast.spell]).map(r => ({ obj: runeObj(r.name), count: r.count }));
    const packets = takes.reduce((n, t) => n + packetAmounts(t.count, detour.bank(t.obj)).length, 0);
    const atBank = bankDetourTicks(packets);
    const limit = held.runTicks - FETCH_MIN_SAVING_TICKS - atBank;
    if (onward.runTicks > limit) return undefined;
    const toBank = nearestWay(from, detour.banks, search);
    if (!takes.length || !toBank || toBank.runTicks + onward.runTicks > limit) return undefined;
    const stand = detour.banks[toBank.target]!;
    return {
        target: onward.target,
        runTicks: toBank.runTicks + atBank + onward.runTicks,
        chain: [...toBank.chain, ...onward.chain],
        hops: [...toBank.hops, { kind: 'bank', stand, withdraw: takes, requires: [[]] }, { ...cast, stand }, ...rest],
    };
}
