// Herblore to 99 on goutweed herbs, for an Iron Man: steal goutweed, swap it at Sanfew for herbs, clean them on the way to
// the Falador West bank, and brew each into the best potion the level allows. The secondaries are gathered or bought: Snape
// grass (Prayer 38, Fishing 50) at the two spawns west of the Crafting Guild, Blue dragon scales (Weapon poison 60, Antifire
// 69) in Taverley Dungeon, ground on the walks, and Vials of water (Jatix, Taverley fountain) and Eye of newt (Attack 3,
// Super attack 45) from default shop stock. Chocolate dust is used when banked (Energy potion, harralander) and never
// fetched. The next leg is chosen from what the bank, the pack and the position show, so a restart carries on.
//
// Needs: Eadgar's Ruse done, Magic 61, Hitpoints 85, Defence 85, Prayer 37 with points left (Protect from Magic stands in
// for the anti-dragon shield, flicked so it costs none), and banked: a worn or banked Staff of air, a Dusty key, Law,
// Water, Fire and Coins, and fish healing 10 or more (lib/food.ts), strongest taken first.
//
// Trip sizes (ticks of the 200 ms local stack; conductor/docs/route-joint.md, Live results).
// Measured: goutweed 40.7 ticks a herb; a Snape grass trip 644-653 ticks for 28 grass (125 out, 113 back, 31 a respawn
// wave of 2); a scale trip 480-482 ticks for 22 scales with the shield (289 in, 152 gathering) and, without it, 20 scales
// in 152 with HP 99 -> 73; brewing 4 ticks a potion; a Vial of water about 7.
// Modelled: the trip triggers. A grass trip costs about 238 ticks of walking plus 15.5 a grass, a scale trip about 330
// plus 7 a scale, and a herb brewed instead of a new one stolen is worth 80-150 ticks, so both pay from a handful;
// waiting for GRASS_TRIP (27) and SCALE_TRIP (22) leaves herbs banked but spends the walk once. Near level 99, when the
// banked herbs could reach it, any shortfall sends the trip. About 3 Law runes a storeroom trip and 1 a scale trip: 46 to
// 99 is about 0.97M XP, about 870 herbs at 1,120 XP each, 46 storeroom trips and 3 scale trips, about 140 Law.
//
// Stop it with a plan stop (--until, operator stop): a scales run stopped in the dragon room teleports out first. A
// killed process (SIGINT, SIGTERM, SIGHUP) runs no cleanup: after a kill, restart the plan at once.
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { definePlan, phase, type Phase, type PlanView } from '@conductor/lib/plan';
import { FISH, fishForHp, packFish, packHp, takeFish } from '@conductor/lib/food';
import { GOUTWEED_EATEN as EATEN, GOUTWEED_FOOD_NEED, GOUTWEED_MIN_HEAL } from '@conductor/plans/lib/ironman';
import { xpForLevel } from '@conductor/lib/xp';
import { findSkill } from '@conductor/lib/util';
import { px, pz } from '@conductor/plans/lib/view';
import goutweedPlan, { north } from '@conductor/plans/goutweed';
import bank from '@conductor/tasks/bank';
import eat from '@conductor/tasks/eat';
import fill from '@conductor/tasks/fill';
import { inRoom } from '@conductor/tasks/goutweed';
import herblore, { cleaning, grinding, HERBS } from '@conductor/tasks/herblore';
import pickup from '@conductor/tasks/pickup';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import prayer from '@conductor/tasks/prayer';
import shop from '@conductor/tasks/shop';
import teleport from '@conductor/tasks/teleport';

const PRAYER = 'Protect from Magic' as const;
const BANK = { x: 2945, z: 3368, radius: 6 };
const SNAPE_SPAWNS = { x: 2907, z: 3296, radius: 3 };
const DRAGONS = { x: 2906, z: 9803, radius: 9 };
const FOUNTAIN = { x: 2891, z: 3438, radius: 3 };

const SCALE_TRIP = 22;
const GRASS_TRIP = 27;
/** Potions a bank trip brews, one slot each for the herb, the Vial of water and the secondary. */
const BATCH = 9;
/** HP of fish a scale trip takes: it cost about 27 HP with Protect from Magic, and each fish more is a scale less. */
const SCALE_HP = 56;
/** No trip starts under this fraction of HP, and HP is topped up to EAT_TO at the bank first. */
const TRIP_HP = 0.8;
const EAT_TO = 0.85;
/** Under this the dragon room is left (the shared low-HP guard eats from half HP while food lasts). */
const LEAVE_HP = 0.5;
/** Vials and newts bought a visit, with Coins and (when bought) a Pestle and mortar beside them. */
const BUY_SLOTS = 26;
/** Eyes of newt kept banked: a visit tops up to this beside its Vials. */
const NEWT_STOCK = 13;
/** Banked Vials of water from which a visit is for Eyes of newt alone, which needs no fountain. */
const VIALS_ENOUGH = 2 * BATCH;
const COINS = 400;

/** A potion: the herb (as `herblore` pairs name it), its banked leaf, secondary, level and XP (brew_potion.struct x25). */
interface Potion {
    herb: string;
    leaf: string;
    secondary: 'newt' | 'snape' | 'scale' | 'chocolate';
    level: number;
    xp: number;
}
/** Each secondary's potions, best first. */
const POTIONS: readonly Potion[] = [
    { herb: 'avantoe', leaf: 'Avantoe', secondary: 'snape', level: 50, xp: 2812 },
    { herb: 'ranarr', leaf: 'Ranarr weed', secondary: 'snape', level: 38, xp: 2187 },
    { herb: 'lantadyme', leaf: 'Lantadyme', secondary: 'scale', level: 69, xp: 3937 },
    { herb: 'kwuarm', leaf: 'Kwuarm', secondary: 'scale', level: 60, xp: 3437 },
    { herb: 'irit', leaf: 'Irit leaf', secondary: 'newt', level: 45, xp: 2500 },
    { herb: 'guam', leaf: 'Guam leaf', secondary: 'newt', level: 3, xp: 625 },
    { herb: 'harralander', leaf: 'Harralander', secondary: 'chocolate', level: 26, xp: 1687 },
];
type Secondary = Potion['secondary'];
const SECONDARY: Record<Secondary, string> = {
    snape: 'Snape grass',
    scale: 'Dragon scale dust',
    newt: 'Eye of newt',
    chocolate: 'Chocolate dust',
};
const GROUPS: readonly Secondary[] = ['snape', 'scale', 'newt', 'chocolate'];
const RAW_SCALE = 'Blue dragon scale';
const UNF = 'Unfinished potion';
const unfId = (p: Potion) => HERBS.find(h => h.key === p.herb)!.unf;

const herbLevel = (v: PlanView) => v.level('Herblore');
const unlocked = (v: PlanView, s: Secondary) => POTIONS.filter(p => p.secondary === s && herbLevel(v) >= p.level);
const banked = (v: PlanView, item: string) => v.bank(item) ?? 0;
const have = (v: PlanView, item: string) => banked(v, item) + v.inv(item);
/** Banked leaves of the group that the level makes a potion of. */
const leaves = (v: PlanView, s: Secondary) => unlocked(v, s).reduce((n, p) => n + banked(v, p.leaf), 0);
/** Banked unfinished potions, which only another run leaves: a batch takes its group's by obj id until one finds none. */
const bankedUnf = (v: PlanView, s: Secondary) =>
    unlocked(v, s).length > 0 && v.count(`unf-none-${s}`) === 0 ? banked(v, UNF) : 0;
/** Potions a batch of the group can make now. */
const potions = (v: PlanView, s: Secondary) => Math.min(leaves(v, s) + bankedUnf(v, s), banked(v, SECONDARY[s]));
/** Leaves (banked and held) the group lacks a secondary for. */
const deficit = (v: PlanView, s: Secondary) =>
    unlocked(v, s).reduce((n, p) => n + have(v, p.leaf), 0) -
    have(v, SECONDARY[s]) -
    (s === 'scale' ? have(v, RAW_SCALE) : 0);
/** Banked leaves of a potion that can still be brewed: Chocolate dust is never fetched, so no more than it finishes. */
const brewableLeaves = (v: PlanView, p: Potion) =>
    p.secondary === 'chocolate' ? Math.min(banked(v, p.leaf), banked(v, SECONDARY.chocolate)) : banked(v, p.leaf);
/** The banked leaves' potions reach level 99: from here every shortfall is worth a trip and any batch is brewed. */
const finishing = (v: PlanView) => {
    const xp = findSkill(v.state, 'Herblore')?.experience ?? 0;
    const banks = POTIONS.filter(p => herbLevel(v) >= p.level).reduce((n, p) => n + brewableLeaves(v, p) * p.xp, 0);
    return banks >= xpForLevel(99) - xp;
};
const atLeast = (v: PlanView, n: number) => (finishing(v) ? 1 : n);
/** The group a batch is withdrawn for: the first with a batch's worth (any, when finishing). */
const batchGroup = (v: PlanView) => GROUPS.find(s => potions(v, s) >= atLeast(v, BATCH));

const hpFrac = (v: PlanView) => (v.hp.max > 0 ? v.hp.current / v.hp.max : 0);
const food = (v: PlanView) => packFish(v, EATEN);
const below = (v: PlanView) => pz(v) > 6400;
/** Taverley Dungeon east of the gate and the dragon room. */
const inDungeon = (v: PlanView) => px(v) >= 2880 && px(v) <= 2945 && pz(v) >= 9750 && pz(v) <= 9900;
const home = (v: PlanView) => !below(v) && !north(v) && !inRoom(v.floor, px(v), pz(v));
const prayerOn = (v: PlanView) => prayerActive(v.state, prayerIndex(PRAYER)!);

const cleanableIds = (v: PlanView) => HERBS.filter(h => herbLevel(v) >= h.cleanLevel).map(h => h.grimy);
const vials = (v: PlanView) => v.inv('Vial of water');
/** The pack holds a potion's herb or unfinished potion with what finishes it. */
const brewable = (v: PlanView) =>
    POTIONS.some(
        p =>
            herbLevel(v) >= p.level &&
            v.inv(SECONDARY[p.secondary]) > 0 &&
            ((v.inv(p.leaf) > 0 && vials(v) > 0) || v.state.inventory.some(i => i.id === unfId(p))),
    );
/** Items a leg holds on purpose; anything else at the bank goes in. */
const KEPT = new Set(
    [...FISH, 'Law rune', 'Water rune', 'Fire rune', 'Air rune', 'Coins', 'Dusty key', 'Pestle and mortar'].map(n =>
        n.toLowerCase(),
    ),
);
const cargo = (v: PlanView) => v.state.inventory.filter(i => !KEPT.has(i.name.toLowerCase())).length;
/** At home with nothing to brew, swap or fill, and nothing but supplies held: where the next leg is chosen. */
const atRest = (v: PlanView) => home(v) && v.inv('Goutweed') === 0 && v.inv('Vial') === 0 && !brewable(v);
const choosing = (v: PlanView) => atRest(v) && v.bank('Coins') !== undefined && cargo(v) === 0;

/** Vials (and newts) the next batch lacks. */
const vialsDue = (v: PlanView) => {
    const s = batchGroup(v) ?? (leaves(v, 'newt') >= atLeast(v, BATCH) ? 'newt' : undefined);
    if (!s) return false;
    const n = Math.min(BATCH, s === 'newt' ? leaves(v, s) : potions(v, s));
    return banked(v, 'Vial of water') < n || (s === 'newt' && banked(v, 'Eye of newt') < n);
};
/** Eyes of newt to buy this visit; Vials take the other slots. */
const newtsToBuy = (v: PlanView, slots: number) =>
    banked(v, 'Vial of water') >= VIALS_ENOUGH ? slots : Math.max(0, NEWT_STOCK - banked(v, 'Eye of newt'));
const noPestle = (v: PlanView) => have(v, 'Pestle and mortar') === 0;

/** A scale trip is worth it, and there are prayer points to switch Protect from Magic on with. */
const scaleDue = (v: PlanView) => deficit(v, 'scale') >= atLeast(v, SCALE_TRIP) && v.state.prayers.prayerPoints > 0;
const grassDue = (v: PlanView) => deficit(v, 'snape') >= atLeast(v, GRASS_TRIP);
/** The pack holds a scale trip's kit and no scales: the walk in (and the room) is one pickup run. */
const kitted = (v: PlanView) =>
    v.inv('Dusty key') > 0 &&
    v.inv('Law rune') > 0 &&
    v.inv('Water rune') > 0 &&
    v.state.prayers.prayerPoints > 0 &&
    packHp(v, EATEN) >= SCALE_HP &&
    hpFrac(v) >= TRIP_HP &&
    v.inv(RAW_SCALE) === 0;
const unsafe = (v: PlanView) => hpFrac(v) < LEAVE_HP || (food(v) === 0 && hpFrac(v) < TRIP_HP);
const scaleDone = (v: PlanView) => v.inv(RAW_SCALE) >= SCALE_TRIP || v.full || unsafe(v);
/** At the spawns with a trip on: sent there by its kit, a failed pickup to retry, or a restart that already holds grass. */
const onGrass = (v: PlanView) =>
    home(v) &&
    !v.full &&
    (v.lastDone('grass-kit') ||
        v.lastFailed('grass') ||
        (!v.lastDone('grass') && v.within({ ...SNAPE_SPAWNS, radius: 8 }) && v.inv('Snape grass') > 0));

const carried = [...cleaning(), ...grinding()];

const batch = (s: Secondary) =>
    phase(
        bank,
        (v: PlanView) => {
            const names = unlocked(v, s);
            // No more than the secondary finishes: the rest would be mixed and banked unfinished.
            const count = Math.max(1, Math.min(BATCH, potions(v, s)));
            const fillTo = { items: [UNF, ...names.map(p => p.leaf)], count };
            return {
                area: BANK,
                depositAllExcept: [],
                withdraw: [
                    ...(bankedUnf(v, s) > 0 ? [{ item: UNF, ids: names.map(unfId), count, upTo: true, fillTo }] : []),
                    ...names.map(p => ({ item: p.leaf, count, upTo: true, fillTo })),
                    { item: 'Vial of water', count, upTo: true },
                    { item: SECONDARY[s], count, upTo: true },
                ],
            };
        },
        {
            name: `batch-${s}`,
            when: v => choosing(v) && !vialsDue(v) && batchGroup(v) === s,
            counts: (r, v) =>
                r.status === 'done' && bankedUnf(v, s) > 0 && (r.inventoryDelta[UNF] ?? 0) <= 0
                    ? [`unf-none-${s}`]
                    : [],
        },
    );

/** A goutweed plan phase, with `when` narrowed. */
const trip = (name: string, when?: (v: PlanView, base: boolean) => boolean): Phase => {
    const p = goutweedPlan.phases.find(x => x.name === name)!;
    const base = p.when;
    return when ? { ...p, when: v => when(v, base?.(v) ?? true) } : p;
};

export default definePlan({
    name: 'goutweed-potions',
    description:
        'Herblore to 99, Iron Man: goutweed herbs from the Troll Stronghold, cleaned and brewed into the best potion the level allows, with Snape grass and Blue dragon scales gathered and Vials and Eye of newt bought.',
    until: v => v.level('Herblore') >= 99,
    requires: {
        ...goutweedPlan.requires,
        'Prayer 37': v => v.level('Prayer') >= 37,
        // Without points no scales are fetched and their herbs would pile up. Asked only at home, where ending the plan
        // is safe: a restart in the dungeon or north still gets out first.
        'prayer points left (recharge at an altar first)': v => !home(v) || v.state.prayers.prayerPoints > 0,
    },
    phases: [
        // Out of the dragon room on a restart there, or when the scales run's own teleport (\`leaveBy\`) failed: with
        // Protect from Magic still on, the prayer goes off once outside.
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'leave-dragons',
                when: v => inDungeon(v) && (scaleDone(v) || v.lastDone('scales') || v.lastFailed('scales')),
                onFail: 'retry',
                maxFails: 5,
                settle: false,
            },
        ),
        phase(prayer, { off: [PRAYER] }, { name: 'prayer-off', when: v => prayerOn(v) && !inDungeon(v) }),
        phase(
            pickup,
            (v: PlanView) => ({
                area: DRAGONS,
                items: [
                    {
                        item: RAW_SCALE,
                        tiles: ITEM_SPAWNS['Blue dragon scale'],
                        count: Math.min(SCALE_TRIP, v.inv(RAW_SCALE) + v.free),
                    },
                ],
                ignoreAttackers: true,
                leaveAtOnce: true,
                leaveBy: 'falador' as const,
                protect: PRAYER,
            }),
            {
                name: 'scales',
                when: v => (inDungeon(v) && !scaleDone(v)) || (!below(v) && kitted(v)),
                until: unsafe,
                obtains: [RAW_SCALE],
                // Not 'continue': that skips this phase at the next choice, when outside the dungeon no other may apply.
                onFail: 'retry',
                maxFails: 3,
                settle: false,
            },
        ),
        // The goutweed trip (plans/goutweed.ts).
        trip('leave'),
        trip('steal'),
        trip('exchange'),
        trip('walk-in'),
        trip('staff'),
        phase(
            eat,
            // the weakest held first: the strong ones stay for the walks
            v => ({ food: FISH.findLast(f => v.inv(f) > 0)!, to: EAT_TO }),
            { name: 'eat', when: v => home(v) && hpFrac(v) < TRIP_HP && packFish(v, FISH) > 0 },
        ),
        phase(
            herblore,
            (v: PlanView) => ({
                mode: 'all' as const,
                pairs: POTIONS.filter(p => herbLevel(v) >= p.level).map(p => ({
                    unf: p.herb,
                    secondary: SECONDARY[p.secondary],
                })),
            }),
            { name: 'brew', when: v => !below(v) && brewable(v), onFail: 'continue' },
        ),
        phase(
            shop,
            (v: PlanView) => {
                const pestle = noPestle(v) && herbLevel(v) >= 60 ? 1 : 0;
                const newts = newtsToBuy(v, BUY_SLOTS - pestle);
                const empties = BUY_SLOTS - pestle - newts;
                return {
                    npc: 'Jatix',
                    at: { x: 2899, z: 3427 },
                    buy: [
                        ...(pestle ? [{ item: 'Pestle and mortar', count: 1, maxUnitPrice: 8 }] : []),
                        ...(newts > 0 ? [{ item: 'Eye of newt', count: newts, maxUnitPrice: 5 }] : []),
                        ...(empties > 0 ? [{ item: 'Vial', count: empties, maxUnitPrice: 12 }] : []),
                    ],
                };
            },
            {
                name: 'buy',
                when: v => home(v) && v.lastDone('vial-kit'),
                obtains: ['Pestle and mortar', 'Eye of newt', 'Vial'],
            },
        ),
        phase(fill, { container: 'Vial', area: FOUNTAIN }, { name: 'fill', when: v => home(v) && v.inv('Vial') > 0 }),
        phase(
            pickup,
            (v: PlanView) => {
                const room = finishing(v) ? Math.max(1, Math.min(v.free, deficit(v, 'snape'))) : v.free;
                return {
                    area: SNAPE_SPAWNS,
                    items: [
                        {
                            item: 'Snape grass',
                            tiles: ITEM_SPAWNS['Snape grass'],
                            count: v.inv('Snape grass') + Math.max(1, room),
                        },
                    ],
                    ignoreAttackers: true,
                };
            },
            { name: 'grass', when: onGrass, onFail: 'retry', maxFails: 3 },
        ),
        // Everything gathered, bought, exchanged or brewed goes in, cleaning and grinding on the walk.
        phase(
            bank,
            { area: BANK, depositAllExcept: ['Law rune', 'Water rune', 'Fire rune', 'Coins'] },
            {
                name: 'stash',
                carry: carried,
                when: v => atRest(v) && (v.bank('Coins') === undefined || cargo(v) > 0),
            },
        ),
        // Grimy herbs banked above an earlier level, tried once at each level.
        phase(
            bank,
            (v: PlanView) => ({
                area: BANK,
                depositAllExcept: [],
                withdraw: [{ item: 'Herb', ids: cleanableIds(v), count: 28, upTo: true }],
            }),
            {
                name: 'grimy',
                when: v => choosing(v) && banked(v, 'Herb') > 0 && v.count(`no-grimy-${herbLevel(v)}`) === 0,
                counts: (r, v) =>
                    r.status === 'done' && (r.inventoryDelta.Herb ?? 0) <= 0 ? [`no-grimy-${herbLevel(v)}`] : [],
            },
        ),
        batch('snape'),
        batch('scale'),
        batch('newt'),
        batch('chocolate'),
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: [],
                withdraw: [{ item: 'Coins', count: COINS, upTo: true }],
            },
            { name: 'vial-kit', when: v => choosing(v) && vialsDue(v) && !v.lastDone('vial-kit') },
        ),
        // Scales a cut-short trip banked unground: withdrawn, then `stash` grinds them.
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: [],
                withdraw: [
                    { item: 'Pestle and mortar', count: 1, upTo: true },
                    { item: RAW_SCALE, count: 26, upTo: true },
                ],
            },
            { name: 'grind', when: v => choosing(v) && banked(v, RAW_SCALE) > 0 && !noPestle(v) },
        ),
        phase(
            bank,
            v => ({
                area: BANK,
                depositAllExcept: ['Law rune', 'Water rune', 'Dusty key'],
                withdraw: [
                    { item: 'Law rune', count: 1, upTo: true, fillTo: { items: ['Law rune'], count: 1 } },
                    { item: 'Water rune', count: 1, upTo: true, fillTo: { items: ['Water rune'], count: 1 } },
                    { item: 'Dusty key', count: 1, upTo: true, fillTo: { items: ['Dusty key'], count: 1 } },
                    {
                        item: 'Pestle and mortar',
                        count: 1,
                        upTo: true,
                        fillTo: { items: ['Pestle and mortar'], count: 1 },
                    },
                    ...takeFish(v, fishForHp(v, SCALE_HP, GOUTWEED_MIN_HEAL), { minHeal: GOUTWEED_MIN_HEAL }),
                ],
            }),
            {
                name: 'scale-kit',
                keeps: ['Law rune', 'Water rune', 'Dusty key'],
                when: v => choosing(v) && scaleDue(v) && !kitted(v) && !v.lastDone('scale-kit'),
            },
        ),
        phase(
            bank,
            { area: BANK, depositAllExcept: [] },
            {
                name: 'grass-kit',
                when: v => choosing(v) && !scaleDue(v) && grassDue(v) && !v.lastDone('grass-kit'),
            },
        ),
        // The goutweed restock and the way back north, once no other leg is due.
        trip('restock', (v, base) => choosing(v) && !scaleDue(v) && !grassDue(v) && base),
        trip('to-trollheim', (v, base) => atRest(v) && cargo(v) === 0 && hpFrac(v) >= TRIP_HP && base),
    ],
    // Air runes are not carried: the worn staff stands in for them.
    kit: [{ item: 'Staff of air' }],
    bankNeeds: [
        { item: 'Law rune', count: 3 },
        { item: 'Water rune', count: 1 },
        { item: 'Fire rune', count: 2 },
        GOUTWEED_FOOD_NEED,
        { item: 'Coins', count: 100 },
        { item: 'Dusty key' },
    ],
});
