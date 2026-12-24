// The Iron Man's errand before the yews, one round: an Adamant axe (about 21 ticks a yew log at Woodcutting 99 against
// 28 with steel, on the 3-tick beat) and the Nature runes the bows are alched with. 6 coal from the bank (ew-prep
// mines it; else the rocks south of Seers), the Adamantite ore from the Ardougne Castle chest (level 1, Search for
// traps, Thieving 72), the bar at the Ardougne furnace, the runes at the Magic Guild store in Yanille, Camelot Teleport
// and the Seers anvil. The store visit also buys the first share of the route's Law runes (plans/lib/ironman.ts). With an
// axe already held it only buys the runes. The route from Port Sarim is Ardougne, Yanille, Seers. The castle room's
// door is locked: the walk to the chest picks it (Thieving 61). About 940 ticks a round from Seers, 407 of them mining
// the coal.
import { exact, PICKAXE } from '@conductor/lib/intents';
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, F, locOp, upTo } from '@conductor/plans/lib/phases';
import {
    AXE_COAL,
    buyEntries,
    GUILD_STORE,
    owned,
    runePrice,
    YEW_KIT_LAWS,
    yewFiresShort,
    yewNaturesAffordable,
} from '@conductor/plans/lib/ironman';
import mining from '@conductor/tasks/mining';
import shop from '@conductor/tasks/shop';
import smithing from '@conductor/tasks/smithing';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

const AXE = exact('Adamant axe', 'the best the account can make for the yews');
const STEEL = exact('Steel axe', 'what fm-wc-99 buys without the Adamant one');
const NATURE = 'Nature rune';
const LAW = 'Law rune';
const STAFF = 'Staff of fire';
const ORE = 'Adamantite ore';
const BAR = 'Adamantite bar';
/** One Camelot Teleport. */
const TELEPORT = { 'Air rune': 5, 'Law rune': 1 };
const canTeleport = (v: PlanView) => Object.entries(TELEPORT).every(([item, n]) => v.inv(item) >= n);
const SEERS = { x: 2725, z: 3491, radius: 40, level: 0 };
const SEERS_ANVIL = { x: 2713, z: 3494, level: 0 };

const bar = (v: PlanView) => v.inv(BAR) > 0;
const ore = (v: PlanView) => v.inv(ORE) > 0;
const coal = (v: PlanView) => v.inv('Coal') >= AXE_COAL;
export const axeOwned = (v: PlanView) => owned(v, AXE) + v.worn(AXE) > 0;
/**
 * The axe is had, or no longer worth the chest: fm-wc-99 has begun with the Steel axe it bought when others kept the chest,
 * and a restart does not play the waits there again.
 */
export const axeSettled = (v: PlanView) =>
    axeOwned(v) || (v.level('Firemaking') > 1 && owned(v, STEEL) + v.worn(STEEL) > 0);
export const naturesBought = (v: PlanView) => owned(v, NATURE) >= yewNaturesAffordable(v);
/** Law runes the teleport back may have taken from the share bought here. */
const LAW_SLACK = 5;
/** A Law rune's base cost. */
const LAW_COST = 40;
/**
 * The Law runes to buy here for the later parts (plans/lib/ironman.ts YEW_KIT_LAWS), from the coins the Nature runes
 * leave: 0 once that many are held, give or take the teleport.
 */
function lawsShort(v: PlanView): number {
    const held = owned(v, LAW);
    if (held >= YEW_KIT_LAWS - LAW_SLACK) return 0;
    const natures = yewNaturesAffordable(v);
    let coins = owned(v, 'Coins');
    // 20 is a Nature rune's base cost
    for (let n = owned(v, NATURE); n < natures; n++) coins -= runePrice(20, n);
    let n = held;
    while (n < YEW_KIT_LAWS && coins >= runePrice(LAW_COST, n)) coins -= runePrice(LAW_COST, n++);
    return n - held;
}
export const lawsBought = (v: PlanView) => lawsShort(v) === 0;
/** One store visit a run: a shelf that ran short gave what it had, and the rest is bought at the next Guild visit. */
const visited = (v: PlanView) => v.runs('buy') > 0;
const shopped = (v: PlanView) => visited(v) || (naturesBought(v) && lawsBought(v));
/** Still to do at the store: the Nature runes, the teleport back when there is an axe to smith, and the Law runes. */
function toBuy(v: PlanView): [string, number][] {
    const wants: Record<string, number> = { [NATURE]: yewNaturesAffordable(v) - owned(v, NATURE) };
    if (bar(v) && !v.within(SEERS))
        for (const [item, want] of Object.entries(TELEPORT)) wants[item] = want - v.inv(item);
    wants[LAW] = Math.max(wants[LAW] ?? 0, lawsShort(v));
    // Zaff's shelf was bare at the Magic leg: the store has two
    if (yewFiresShort(v) > 0) wants[STAFF] = 1;
    return Object.entries(wants).filter(([, count]) => count > 0);
}
/** At the store, which had no staff left for the alching. */
const firesNext = (v: PlanView) =>
    visited(v) && v.runs('buy-fire') === 0 && v.within({ ...GUILD_STORE, radius: 6 }) && yewFiresShort(v) > 0;
const axeToGet = (v: PlanView) => !axeSettled(v) && !bar(v);
const CHEST = { x: 2587, z: 3291, level: 1 };
/** The chest's objects: full, and as a looter leaves it (same name and options; trapped_chest.rs2). */
const FULL_CHEST = 2570;
const LOOTED_CHEST = 2572;
const chestShows = (v: PlanView, id: number) =>
    v.floor === CHEST.level &&
    v.state.nearbyLocs.some(l => l.id === id && Math.abs(l.x - CHEST.x) <= 2 && Math.abs(l.z - CHEST.z) <= 2);
/** A looted chest refills in 800 ticks, sooner with more players on. */
const CHEST_WAIT = 850;
/**
 * Refills waited for (some 690 ticks each) before the kit goes on without the axe. Of two players at the chest the one
 * earlier in the server's player order gets every refill, so a few lost say the next is lost too. The axe is worth some
 * 2,700 ticks: a yew log takes 28 ticks with Steel against 21, on 240 logs, and by the
 * engine's table 1,000 on the willows.
 */
const CHEST_WAITS = 2;
const LOST = 'chest-lost';
/** Others had the chest at every refill: the runes are bought, and the yews are cut with the Steel axe fm-wc-99 buys. */
const chestLost = (v: PlanView) => axeToGet(v) && v.count(LOST) > 0;
const forChest = (v: PlanView) => axeToGet(v) && coal(v) && !ore(v) && !chestLost(v);
const givenUp = (v: PlanView) => chestLost(v) && shopped(v);

export default definePlan({
    name: 'yew-kit',
    description:
        'Adamant axe (coal, castle chest ore, Ardougne furnace, Seers anvil), the yew Nature runes and the first Law runes',
    requires: {
        ...levelAtLeast('Magic', 66),
        ...levelAtLeast('Thieving', 72),
        ...levelAtLeast('Smithing', 71),
    },
    bankNeeds: [{ item: 'Hammer' }],
    // the Hammer is the axe's
    needsUnless: axeSettled,
    progress: v => [v.coins, v.inv('Coal'), v.inv(ORE), v.inv(BAR), v.inv(AXE), v.inv(NATURE)].join('|'),
    until: v => v.bank('Coins') !== undefined && axeSettled(v) && shopped(v) && !firesNext(v),
    deadEnds: { 'chest-camped': givenUp },
    // a rune shelf sold short is not worth another round of waits at the chest
    mayLogOut: v => !chestLost(v),
    // the waits at the chest change nothing
    maxIdlePhases: 12,
    phases: [
        bankAt(
            'kit',
            undefined,
            {
                keep: ['Coal', ORE, BAR, NATURE, AXE, 'Law rune', 'Air rune', 'Hammer', PICKAXE],
                take: [upTo('Coins', 2_000_000), upTo('Hammer', 1), PICKAXE, upTo('Coal', AXE_COAL)],
            },
            v => v.runs('kit') === 0,
            { optionalItems: ['Coal'] },
        ),
        // No staff here either: half the runes in its place, and zaff-fire buys the rest at Aubury's. Each unit bought makes the
        // next dearer, so two halves cost 18,000 coins and one lot 22,700.
        phase(
            shop,
            v => ({
                npc: 'Magic Store owner',
                buy: buyEntries('Fire rune', Math.max(1, Math.ceil(yewFiresShort(v) / 2))),
            }),
            {
                name: 'buy-fire',
                when: firesNext,
            },
        ),
        phase(
            smithing,
            { mode: 'smith', bar: 'adamant', product: 'axe', area: { x: 2713, z: 3494, radius: 6 } },
            { name: 'smith-axe', when: v => bar(v) && v.within(SEERS) && (naturesBought(v) || visited(v)) },
        ),
        phase(
            teleport,
            { spell: 'camelot' },
            {
                name: 'to-camelot',
                // the store is finished first, and without the runes (a run cut off in the middle of the buy) it comes first
                when: v => bar(v) && shopped(v) && canTeleport(v) && !v.within(SEERS),
                ...F(2),
            },
        ),
        phase(
            shop,
            v => ({ npc: 'Magic Store owner', buy: toBuy(v).flatMap(([item, count]) => buyEntries(item, count)) }),
            { name: 'buy', when: v => !visited(v) && v.within({ ...GUILD_STORE, radius: 6 }) && toBuy(v).length > 0 },
        ),
        phase(
            travel,
            { to: GUILD_STORE, tolerance: 3 },
            {
                name: 'to-store',
                when: v => !visited(v) && (bar(v) || axeSettled(v) || chestLost(v)) && toBuy(v).length > 0,
            },
        ),
        // the store had no teleport runes left: the anvil is walked to
        phase(
            travel,
            { to: SEERS_ANVIL, tolerance: 4 },
            { name: 'to-seers', when: v => bar(v) && shopped(v) && !canTeleport(v) && !v.within(SEERS) },
        ),
        phase(
            smithing,
            { mode: 'smelt', bar: 'adamant', area: { x: 2601, z: 3310, radius: 3, level: 0 } },
            { name: 'smelt', when: v => ore(v) && coal(v) },
        ),
        locOp(
            'castle-chest',
            '^Chest$',
            '^Search for traps$',
            { ...CHEST, tolerance: 2 },
            v => forChest(v) && !chestShows(v, LOOTED_CHEST),
            // A search can come to nothing at a full chest too: the server spends the first click of a bot that stood idle
            // on a random event (trapped_chest.rs2, afk_event). It is made again at once: 'continue' would pass over this phase,
            // the only one that applies at a full chest.
            { onFail: 'retry', maxFails: 2 * CHEST_WAITS + 2 },
            { expect: 'find treasure inside' },
        ),
        phase(
            wait,
            { ticks: 1 },
            {
                name: 'give-up',
                when: v => forChest(v) && !chestShows(v, FULL_CHEST) && v.runs('chest-respawn') >= CHEST_WAITS,
                counts: () => [LOST],
            },
        ),
        phase(
            wait,
            { ticks: CHEST_WAIT },
            {
                name: 'chest-respawn',
                when: v => forChest(v) && !chestShows(v, FULL_CHEST),
                // the first to search it has it
                until: v => chestShows(v, FULL_CHEST),
            },
        ),
        // only an account ew-prep did not mine the coal for
        phase(
            mining,
            { rock: 'coal', onFull: 'stop', area: { x: 2702, z: 3332, radius: 17, level: 0 } },
            { name: 'coal', when: v => axeToGet(v) && !ore(v) && !coal(v) && v.held(PICKAXE) > 0, until: coal },
        ),
        // Lets the plan end by its `deadEnds`, which one with no phase left to run does not.
        phase(wait, { ticks: 1 }, { name: 'dead-end', when: givenUp }),
    ],
});
