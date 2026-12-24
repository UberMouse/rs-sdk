// Yew longbows at Catherby, alched for coins, Fletching 70 -> 99: chop the seven yews west of the bank until the logs match the bow strings held, cut them, bank, and repeat. The strings are used and the bows
// alched on the walks (`carry`), where they cost no ticks; bows the walks leave are alched standing at the bank.
// Needs Woodcutting 60, Fletching 70, Magic 55, an axe (steel to rune; the game uses the best one held), a Knife, a
// Staff of fire (or 5 Fire runes a bow), Nature runes and Bow strings in the bank. A cut bow and a strung one share a name, so both are told
// apart by obj id, and only the strung one (855) is ever alched.
import { type Intent, toKeep, toTake } from '@conductor/lib/intents';
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, upTo, walk, wear } from '@conductor/plans/lib/phases';
import { idCount, wears } from '@conductor/plans/lib/view';
import { xpOf, yewXp } from '@conductor/plans/lib/ironman';
import bank from '@conductor/tasks/bank';
import fletching, { stringing } from '@conductor/tasks/fletching';
import spellItems, { alching } from '@conductor/tasks/spell-items';
import { BEAT_LOG_STOCK, beatLogs } from '@conductor/plans/lib/tick3-logs';
import woodcutting from '@conductor/tasks/woodcutting';
import { YEW_LONGBOW } from '@conductor/plans/lib/named';

const LONGBOW_ID = 855;
const UNSTRUNG_ID = 66;
const LOGS = 'Yew logs';
const STRING = 'Bow string';
const NATURE = 'Nature rune';
const STAFF = 'Staff of fire';
/** In place of the staff, where none is owned (plans/zaff-fire.ts). */
const FIRE = 'Fire rune';
/**
 * Six yews at x 2754..2765, z 3427..3433, 25 ticks from the bank, and one at (2770,3437), 20 from it and 10.8 tiles from
 * the area's middle. Seers' three are 18 from theirs,
 * but with three others chopping there a log takes half as long again (wiki/skills/woodcutting.md).
 */
const TREES = { x: 2761, z: 3431, radius: 11 };
const BANK = { x: 2809, z: 3441, radius: 4, level: 0 };
/** Strings taken per trip, as the pack allows: the logs of a trip are cut in rounds of the slots left over. */
const PER_TRIP = 16;
/** More Nature runes than a bank holds: the whole stack. */
const ALL_RUNES = 1_000_000;
/** Bows kept unalched for the walk back to the trees; the rest are alched at the bank. */
const KEEP = 4;
/** The pack's standing items: axe, Knife, Nature runes and Coins. */
const FIXED_SLOTS = 4;
/** Slots left for logs when the strings and bows are in the pack. */
const LOG_SLOTS = 4;

const bows = (v: PlanView) => idCount(v, LONGBOW_ID);
const unstrung = (v: PlanView) => idCount(v, UNSTRUNG_ID);
const logs = (v: PlanView) => v.inv(LOGS);
const strings = (v: PlanView) => v.inv(STRING);
/** Every string held has its bow or log: no more chopping this trip. */
const tripOver = (v: PlanView) => strings(v) <= unstrung(v) + logs(v);
/** No string left anywhere the plan has seen. */
const outOfStrings = (v: PlanView) => v.bank(STRING) === 0 && strings(v) === 0 && logs(v) === 0;
/** Held or worn, banked, or the bank has not been seen. */
const staffless = (v: PlanView) => !wears(v, /^staff of fire$/i) && v.held(STAFF) === 0 && v.bank(STAFF) === 0;
const FIRES = 5;
const noFire = (v: PlanView) => staffless(v) && v.inv(FIRE) < FIRES && (v.bank(FIRE) ?? FIRES) < FIRES;
/** No bow can be alched any more, for want of either rune. */
const noNatures = (v: PlanView) => (v.inv(NATURE) === 0 && v.bank(NATURE) === 0) || noFire(v);
const canCast = (v: PlanView) => v.inv(NATURE) > 0 && (!staffless(v) || v.inv(FIRE) >= FIRES);
/** Nothing more to make for coins: no Nature rune to alch with, or no string and no bow left. */
const spent = (v: PlanView) => noNatures(v) || (outOfStrings(v) && bows(v) === 0);
/** `count` bows since Fletching 70, by XP. */
const made = (v: PlanView, count: number) => xpOf(v, 'Fletching') >= yewXp(count);
/**
 * Plain trees on the way from the bank to the yews, for the 3-tick knife's logs when the bank has none: most of that wood,
 * as others at the yews want the same logs.
 */
const BEAT_TREES = { x: 2790, z: 3440, radius: 12, partOf: 'tree:catherby:0' };

/** The level reached and, with a bow count, that many made and alched, or nothing left to make or alch. */
export const yewsDone = (v: PlanView, level: number, count?: number) =>
    v.level('fletching') >= level && (count === undefined || (made(v, count) && bows(v) === 0) || spent(v));
const AXE: Intent = { best: 'axe', where: { tier: { min: 6 } } };
/** What clear-pack leaves: the kit, the bows and the coins. */
const keptAtStart = (v: PlanView, tick3: boolean) => [
    ...(tick3 ? ['Logs'] : []),
    'Knife',
    STAFF,
    ...(staffless(v) ? [FIRE] : []),
    NATURE,
    YEW_LONGBOW,
    'Coins',
    toKeep(AXE, v),
];
const leftovers = (v: PlanView, tick3: boolean) => v.state.inventory.some(i => !keptAtStart(v, tick3).includes(i.name));
const strung = stringing('long bow', LOGS);
const alch = alching([LONGBOW_ID]);
const ALCH = { spell: 'high-alchemy' as const, item: '^Yew longbow$', ids: [LONGBOW_ID] };

export interface Goal {
    /** End at this Fletching level (default 99). */
    fletching?: number;
    /** End once this many coins are held and banked; none by default. */
    coins?: number;
    /**
     * Past the level, carry on until this many bows have been made since Fletching 70, counted by XP; none by default.
     * Strings or Nature runes running out first end the plan done with what it made.
     */
    bows?: number;
    /**
     * Chop on the 3-tick beat (woodcutting `tick3`): at Woodcutting 99 with an Adamant axe, 19.7 ticks a yew log against
     * 33.2, and 52 logs against 36 in 1,500 ticks of the whole plan. Plain Logs are kept beside the Knife, from the
     * bank, or cut on the way when it has none; the walks still alch, the chopping does not. Off by default.
     */
    tick3?: boolean;
    name?: string;
}

// Another target from a draft plan file: `import { yewAlch } from '@conductor/plans/yew-alch';
// export default yewAlch({ coins: 500_000 })`.
export const yewAlch = ({ fletching: level = 99, coins, bows: count, tick3 = false, name = 'yew-alch' }: Goal = {}) =>
    definePlan({
        name,
        ...(name === 'yew-alch' && { method: 'yew-catherby-longbow-alch' }),
        description: `Catherby yews -> Yew longbows, strung and High Alched on the walks, to Fletching ${level}${coins ? ` or ${coins} coins` : ''}${count ? ` and ${count} bows` : ''}`,
        until: v => yewsDone(v, level, count) || (coins !== undefined && v.coins + (v.bank('Coins') ?? 0) >= coins),
        kit: [{ item: AXE }, { item: 'Knife' }, { item: STAFF, optional: true }],
        requires: {
            ...levelAtLeast('woodcutting', 60),
            ...levelAtLeast('fletching', 70),
            ...levelAtLeast('magic', 55),
            // Reads the bank as last seen: while it is unseen, it does not fail. With no Nature rune the bows are banked.
            'Bow strings held or banked, or bows left to alch': v => !(outOfStrings(v) && bows(v) === 0),
        },
        phases: [
            wear('wear-staff', [STAFF], v => !wears(v, /^staff of fire$/i) && !staffless(v)),
            // At a start only, before anything has run: what an earlier plan left in the pack, or a cut-off trip, would
            // take the slots the logs need. Strings and logs go back to the bank and are taken again.
            bankAt(
                'clear-pack',
                BANK,
                v => ({ keep: keptAtStart(v, tick3).filter(k => k !== undefined) }),
                v => (!v.last || v.last.phase === 'wear-staff') && leftovers(v, tick3),
            ),
            phase(
                spellItems,
                { ...ALCH },
                {
                    name: 'alch-rest',
                    // the last bows: no string left, or the count made
                    when: v =>
                        (outOfStrings(v) || (count !== undefined && made(v, count) && v.level('fletching') >= level)) &&
                        bows(v) > 0 &&
                        canCast(v),
                },
            ),
            phase(fletching, v => ({ product: 'long bow', logs: LOGS, batch: 10 as const, string: !tripOver(v) }), {
                name: 'cut',
                when: v => logs(v) > 0 && (v.full || tripOver(v)),
            }),
            phase(
                fletching,
                { product: 'long bow', logs: LOGS, string: true },
                { name: 'string', when: v => v.full && !tripOver(v) && logs(v) === 0 && unstrung(v) > 0 },
            ),
            // To the bank with the last round's strings put on and bows alched on the way.
            walk(
                'to-bank',
                { x: BANK.x, z: BANK.z },
                v => tripOver(v) && logs(v) === 0 && !v.within(BANK) && (bows(v) > 0 || unstrung(v) > 0),
                { carry: [...strung, ...alch] },
                { tolerance: BANK.radius },
            ),
            // `count` rather than an `until`: the run then ends after the last cast's delay, not in it, where the next
            // phase's first walk click would be lost.
            phase(spellItems, v => ({ ...ALCH, count: Math.max(1, bows(v) - KEEP) }), {
                name: 'alch-excess',
                when: v => tripOver(v) && logs(v) === 0 && v.within(BANK) && bows(v) > KEEP && canCast(v),
            }),
            phase(
                bank,
                v => {
                    // no rune to alch them with: the bows wait in the bank, for the knights' stuns
                    const store = noNatures(v) && bows(v) > 0 && unstrung(v) === 0;
                    return {
                        area: BANK,
                        // out of the pack the coins are safe
                        deposit: [
                            ...(store ? [{ item: YEW_LONGBOW }] : []),
                            // held, they would be cast without the fire
                            ...(noFire(v) && v.inv(NATURE) > 0 ? [{ item: NATURE }] : []),
                            ...(v.coins > 0 ? [{ item: 'Coins' }] : []),
                        ],
                        withdraw: [
                            AXE,
                            upTo(
                                STRING,
                                Math.max(
                                    1,
                                    Math.min(
                                        PER_TRIP,
                                        28 -
                                            FIXED_SLOTS -
                                            Number(staffless(v)) -
                                            (tick3 ? 1 : 0) -
                                            LOG_SLOTS -
                                            bows(v) -
                                            unstrung(v),
                                    ),
                                ),
                            ),
                            ...(noFire(v) ? [] : [upTo(NATURE, ALL_RUNES)]),
                            ...(staffless(v) ? [upTo(FIRE, ALL_RUNES)] : []),
                            ...(tick3 ? [BEAT_LOG_STOCK] : []),
                        ],
                    };
                },
                {
                    name: 'bank',
                    // an earlier plan may have banked a better axe than the one held
                    when: v =>
                        (tripOver(v) && logs(v) === 0) ||
                        (v.inv(NATURE) === 0 && v.bank(NATURE) !== 0 && !noFire(v)) ||
                        (staffless(v) && v.inv(FIRE) < FIRES && !noFire(v)) ||
                        (logs(v) === 0 && toTake(AXE, v) !== undefined),
                    carry: [...strung, ...alch],
                },
            ),
            // none banked and none brought: cut on the way (the knife's logs are otherwise kept from trip to trip)
            ...(tick3 ? [beatLogs(BEAT_TREES)] : []),
            phase(
                woodcutting,
                { tree: 'yew', area: TREES, onFull: 'stop', tick3 },
                // a cast in the chop would break the 3-tick beat
                {
                    name: 'chop',
                    when: v => v.free > 0 && !tripOver(v),
                    until: tripOver,
                    ...(!tick3 && { carry: alch }),
                    leftOut: [
                        { site: 'tree:beehives:0', reason: 'its yew at (2767,3452) is a walk from the other seven' },
                    ],
                },
            ),
        ],
    });

export default yewAlch();
