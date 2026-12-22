// The Iron Man's errand before the yews, one round: an Adamant axe (about 27 ticks a yew log at Woodcutting 99 against
// 39 with steel, by the engine's table) and the Nature runes the bows are alched with. 6 coal from the bank (ew-prep
// mines it; else the rocks south of Seers), the Adamantite ore from the Ardougne Castle chest (level 1, Search for
// traps, Thieving 72), the bar at the Ardougne furnace, the runes at the Magic Guild store in Yanille, Camelot Teleport
// and the Seers anvil. With an axe already held it only buys the runes. The route from Port Sarim is Ardougne, Yanille,
// Seers. The castle room's door is locked: the walk to the chest picks it (Thieving 61).
// About 940 ticks a round from Seers, 407 of them mining the coal.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, F, locOp, upTo } from '@conductor/plans/lib/phases';
import { AXE_COAL, buyEntries, GUILD_STORE, owned, yewNaturesAffordable } from '@conductor/plans/lib/ironman';
import mining from '@conductor/tasks/mining';
import shop from '@conductor/tasks/shop';
import smithing from '@conductor/tasks/smithing';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

const AXE = 'Adamant axe';
const NATURE = 'Nature rune';
const ORE = 'Adamantite ore';
const BAR = 'Adamantite bar';
/** One Camelot Teleport. */
const TELEPORT = { 'Air rune': 5, 'Law rune': 1 };
const SEERS = { x: 2725, z: 3491, radius: 40, level: 0 };

const bar = (v: PlanView) => v.inv(BAR) > 0;
const ore = (v: PlanView) => v.inv(ORE) > 0;
const coal = (v: PlanView) => v.inv('Coal') >= AXE_COAL;
export const axeOwned = (v: PlanView) => owned(v, AXE) + v.worn(AXE) > 0;
export const naturesBought = (v: PlanView) => owned(v, NATURE) >= yewNaturesAffordable(v);
/** Still to do at the store: the runes, and the teleport back when there is an axe to smith. */
const toBuy = (v: PlanView): [string, number][] =>
    [
        ...(bar(v) && !v.within(SEERS) ? Object.entries(TELEPORT) : []),
        [NATURE, yewNaturesAffordable(v) - owned(v, NATURE)] as const,
    ]
        .map(([item, want]) => [item, item === NATURE ? want : want - v.inv(item)] as [string, number])
        .filter(([, count]) => count > 0);
const axeToGet = (v: PlanView) => !axeOwned(v) && !bar(v);
const atChest = (v: PlanView) => axeToGet(v) && coal(v) && !ore(v);
/** A looted chest refills in 800 ticks. */
const CHEST_WAIT = 850;

export default definePlan({
    name: 'yew-kit',
    description: 'Adamant axe (coal, castle chest ore, Ardougne furnace, Seers anvil) and the yew Nature runes',
    requires: {
        ...levelAtLeast('Magic', 66),
        ...levelAtLeast('Thieving', 72),
        ...levelAtLeast('Smithing', 71),
    },
    bankNeeds: [{ item: 'Hammer' }],
    progress: v => [v.coins, v.inv('Coal'), v.inv(ORE), v.inv(BAR), v.inv(AXE), v.inv(NATURE)].join('|'),
    until: v => v.bank('Coins') !== undefined && axeOwned(v) && naturesBought(v),
    phases: [
        bankAt(
            'kit',
            undefined,
            {
                keep: ['Coal', ORE, BAR, NATURE, AXE, 'Law rune', 'Air rune', 'Hammer', 'Bronze pickaxe'],
                take: [upTo('Coins', 2_000_000), upTo('Hammer', 1), upTo('Bronze pickaxe', 1), upTo('Coal', AXE_COAL)],
            },
            v => v.runs('kit') === 0,
            { optionalItems: ['Coal', 'Bronze pickaxe'] },
        ),
        phase(
            smithing,
            { mode: 'smith', bar: 'adamant', product: 'axe', area: { x: 2713, z: 3494, radius: 6 } },
            { name: 'smith-axe', when: v => bar(v) && v.within(SEERS) && naturesBought(v) },
        ),
        phase(
            teleport,
            { spell: 'camelot' },
            {
                name: 'to-camelot',
                when: v => bar(v) && naturesBought(v) && !v.within(SEERS),
                ...F(2),
            },
        ),
        phase(
            shop,
            v => ({ npc: 'Magic Store owner', buy: toBuy(v).flatMap(([item, count]) => buyEntries(item, count)) }),
            { name: 'buy', when: v => v.within({ ...GUILD_STORE, radius: 6 }) && toBuy(v).length > 0 },
        ),
        phase(
            travel,
            { to: GUILD_STORE, tolerance: 3 },
            { name: 'to-store', when: v => (bar(v) || axeOwned(v)) && toBuy(v).length > 0 },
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
            { x: 2587, z: 3291, level: 1, tolerance: 2 },
            atChest,
            // one wait for a refill: a second failure ends the plan with the chest's own reason
            F(2),
            { expect: 'find treasure inside' },
        ),
        // chosen only when the chest has just failed
        phase(wait, { ticks: CHEST_WAIT }, { name: 'chest-respawn', when: atChest }),
        // only an account ew-prep did not mine the coal for
        phase(
            mining,
            { rock: 'coal', onFull: 'stop', area: { x: 2702, z: 3332, radius: 17, level: 0 } },
            { name: 'coal', when: v => axeToGet(v) && !ore(v) && !coal(v) && v.inv(/pickaxe$/i) > 0, until: coal },
        ),
    ],
});
