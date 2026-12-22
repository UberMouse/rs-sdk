// Herblore 93 -> 998,458 XP from the clean herbs already banked, with no monsters farmed (the Iron Man account). Order:
// identify the few grimy herbs and brew the cheap ones (Attack, Super attack, Super strength, Weapon poison) at the Falador
// West bank; stock Vials of water (buy Vials from Jatix, fill them at the Taverley fountain); take Blue dragon scales from the five ground spawns in the Taverley Dungeon dragon pen (Protect from Magic, then
// Falador Teleport out) and make Antifire potions with the Lantadyme; then make Ranarr and Avantoe unfinished potions at the
// bank and finish them with Snape grass at its two spawns west of the Crafting Guild. Every choice comes from XP, pack, bank
// and position, so a restart carries on where it was.
//
// Blue dragons (level 111) hunt a level 126 player. There is no anti-dragon shield in the bank: with Protect from Magic the
// fire hits at most 10 (server/content/scripts/npc/scripts/dragon.rs2), so scales are only taken with the prayer on.
import { PRAYERS, prayerActive } from '@conductor/actions/prayer';
import { TELEPORT_TOLERANCE } from '@conductor/actions/teleport';
import { isAttacked } from '@conductor/lib/interrupts';
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import fill from '@conductor/tasks/fill';
import herblore from '@conductor/tasks/herblore';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import prayer from '@conductor/tasks/prayer';
import shop from '@conductor/tasks/shop';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';

export const GOAL = 998_458;
const faladorBank = { x: 2947, z: 3367, radius: 6 };
/** Where Falador Teleport lands. */
const faladorSquare = { x: 2965, z: 3378 };
const fountain = { x: 2891, z: 3438, radius: 3 };
/** The two ground spawns of Snape grass, (2906,3297) and (2907,3295), 30-tick respawn. */
const snapeSpawns = { x: 2906, z: 3296, radius: 4 };
/** The five Blue dragon scale spawns, x 2902-2910, z 9796-9809, 30-tick respawn. */
const scaleSpawns = { x: 2906, z: 9803, radius: 9 };
/**
 * On the dungeon's north corridor, where nothing attacks on the way from the ladder: Protect from Magic goes on here, and
 * the scale pickup walks on through the Dusty key gate (2924,9803) into the pen.
 */
const approach = { x: 2913, z: 9831 };
/** Altar of Guthix, Druids' Circle, Taverley. */
const altar = { x: 2925, z: 3483 };

const FOOD = 'Swordfish';
/** Food for a scale trip, and the count below which the bot leaves the dungeon. */
const TRIP_FOOD = 8;
const MIN_FOOD = 3;
/** Prayer points a scale trip starts with: Protect from Magic drains ~1 point in 5 ticks, a protected stay is over 270 ticks. */
const MIN_PRAYER = 90;
const PROTECT_MAGIC = 12;
/** Ticks a pickup waits for a 30-tick respawn: longer is a stall. */
const SPAWN_WAIT_TICKS = 90;
const COINS = 500;
/** Potions in one bank batch of leaf + Vial of water + secondary (27 slots). */
const BATCH = 9;
const RUNES = [
    { item: 'Law rune', perCast: 1 },
    { item: 'Air rune', perCast: 3 },
    { item: 'Water rune', perCast: 1 },
] as const;
const RUNE_NAMES = RUNES.map(r => r.item);
/** Casts carried on a grass trip or a scale trip: more than one, so a restart still gets home. */
const CASTS = 3;
const runesWithdraw = RUNES.map(r => ({
    item: r.item,
    count: r.perCast * CASTS,
    upTo: true,
    fillTo: { items: [r.item], count: r.perCast * CASTS },
}));

const ID = {
    water: 227,
    vial: 229,
    snape: 231,
    scale: 243,
    dust: 241,
    newt: 221,
    limpwurt: 225,
    pestle: 233,
} as const;
/** XP of each finished potion (brew_potion.struct x 2.5). */
const XP = {
    attack: 625,
    superAttack: 2500,
    superStrength: 3125,
    weaponPoison: 3187.5,
    antifire: 3937.5,
    prayer: 2187.5,
    fishing: 2812.5,
} as const;

interface Herb {
    name: string;
    clean: number;
    unf: number;
}
const RANARR: Herb = { name: 'Ranarr weed', clean: 257, unf: 99 };
const AVANTOE: Herb = { name: 'Avantoe', clean: 261, unf: 103 };
const LANTADYME: Herb = { name: 'Lantadyme', clean: 2481, unf: 2483 };
const KWUARM: Herb = { name: 'Kwuarm', clean: 263, unf: 105 };
const GUAM: Herb = { name: 'Guam leaf', clean: 249, unf: 91 };
const IRIT: Herb = { name: 'Irit leaf', clean: 259, unf: 101 };

const PAIRS = [
    { unf: 'guam', secondary: 'Eye of newt' },
    { unf: 'irit', secondary: 'Eye of newt' },
    // Limpwurt before the scale dust: with one of each, the Kwuarm makes the Super strength first.
    { unf: 'kwuarm', secondary: 'Limpwurt root' },
    { unf: 'kwuarm', secondary: 'Dragon scale dust' },
    { unf: 'lantadyme', secondary: 'Dragon scale dust' },
    { unf: 'ranarr', secondary: 'Snape grass' },
    { unf: 'avantoe', secondary: 'Snape grass' },
];

const xp = (v: PlanView) => v.state.skills.find(s => s.name === 'Herblore')?.experience ?? 0;
const done = (v: PlanView) => xp(v) >= GOAL;
const pack = (v: PlanView, id: number) => v.state.inventory.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
const banked = (v: PlanView, name: string) => v.bank(name) ?? 0;
const bankKnown = (v: PlanView) => v.bank('Coins') !== undefined;
/** Clean leaves and unfinished potions of a herb, banked leaves plus what the pack holds. */
const stock = (v: PlanView, h: Herb) => banked(v, h.name) + pack(v, h.clean) + pack(v, h.unf);

/** How many of each potion the goal still needs, and the scales that takes. */
function demand(v: PlanView) {
    const newts = banked(v, 'Eye of newt') + pack(v, ID.newt);
    const irit = Math.min(stock(v, IRIT), newts);
    const guam = Math.min(stock(v, GUAM), newts - irit);
    const strength = Math.min(stock(v, KWUARM), banked(v, 'Limpwurt root') + pack(v, ID.limpwurt));
    const unfBanked = banked(v, 'Unfinished potion');
    const snape =
        stock(v, RANARR) * XP.prayer + stock(v, AVANTOE) * XP.fishing + unfBanked * Math.min(XP.prayer, XP.fishing);
    const short = GOAL - xp(v) - snape - irit * XP.superAttack - guam * XP.attack - strength * XP.superStrength;
    const antifire = Math.max(0, Math.min(stock(v, LANTADYME), Math.ceil(short / XP.antifire)));
    const poison = Math.max(
        0,
        Math.min(stock(v, KWUARM) - strength, Math.ceil((short - antifire * XP.antifire) / XP.weaponPoison)),
    );
    return { irit, guam, strength, antifire, poison, scales: antifire + poison };
}

const scalesHeld = (v: PlanView) =>
    pack(v, ID.scale) + pack(v, ID.dust) + banked(v, 'Blue dragon scale') + banked(v, 'Dragon scale dust');
const scaleShort = (v: PlanView) => demand(v).scales - scalesHeld(v);
const grimyHeld = (v: PlanView) => v.state.inventory.some(i => i.name === 'Herb');

const surface = (v: PlanView) => v.z < 6400;
const inPen = (v: PlanView) => v.z > 9700 && v.z < 9815 && v.x > 2890 && v.x < 2935;
const dist = (v: PlanView, p: { x: number; z: number }) => Math.max(Math.abs(v.x - p.x), Math.abs(v.z - p.z));
const atSpawns = (v: PlanView) => surface(v) && dist(v, snapeSpawns) <= 12;
const atApproach = (v: PlanView) => v.z > 6400 && dist(v, approach) <= 6;
const magicOn = (v: PlanView) => v.state.prayers.activePrayers[PROTECT_MAGIC] === true;
const points = (v: PlanView) => v.state.prayers.prayerPoints;
const activePrayers = (v: PlanView) => PRAYERS.filter((_, i) => prayerActive(v.state, i));
const canTeleport = (v: PlanView) => RUNES.every(r => v.inv(r.item) >= r.perCast);
const food = (v: PlanView) => v.inv(FOOD);

/** Unfinished Ranarr and Avantoe potions held, and the Snape grass they take. */
const unfHeld = (v: PlanView) => pack(v, RANARR.unf) + pack(v, AVANTOE.unf);
const grass = (v: PlanView) => pack(v, ID.snape);

/** Pack items a brew can be made of right now. */
function brewable(v: PlanView): boolean {
    const water = pack(v, ID.water) > 0;
    const d = demand(v);
    const newt = pack(v, ID.newt) > 0;
    const dust = pack(v, ID.dust) > 0;
    const limp = pack(v, ID.limpwurt) > 0;
    if (water && [RANARR, AVANTOE].some(h => pack(v, h.clean) > 0)) return true;
    if (water && newt && [GUAM, IRIT].some(h => pack(v, h.clean) > 0)) return true;
    if (water && dust && pack(v, LANTADYME.clean) > 0 && d.antifire > 0) return true;
    if (water && (limp || dust) && pack(v, KWUARM.clean) > 0) return true;
    if (newt && [GUAM, IRIT].some(h => pack(v, h.unf) > 0)) return true;
    if (dust && [LANTADYME, KWUARM].some(h => pack(v, h.unf) > 0)) return true;
    if (limp && pack(v, KWUARM.unf) > 0) return true;
    return grass(v) > 0 && unfHeld(v) > 0;
}

interface Batch {
    herb: Herb;
    secondary: string;
    /** Potions of it still wanted. */
    want: (v: PlanView) => number;
}
/** The potions brewed from the bank alone, in the order made. */
const BATCHES: Batch[] = [
    { herb: IRIT, secondary: 'Eye of newt', want: v => demand(v).irit },
    { herb: GUAM, secondary: 'Eye of newt', want: v => demand(v).guam },
    { herb: KWUARM, secondary: 'Limpwurt root', want: v => demand(v).strength },
    { herb: LANTADYME, secondary: 'Dragon scale dust', want: v => demand(v).antifire },
    { herb: KWUARM, secondary: 'Dragon scale dust', want: v => demand(v).poison },
];
const batchSize = (v: PlanView, b: Batch) =>
    Math.min(BATCH, b.want(v), banked(v, b.herb.name), banked(v, b.secondary), banked(v, 'Vial of water'));
const nextBatch = (v: PlanView) => BATCHES.find(b => batchSize(v, b) > 0);
const grimyBanked = (v: PlanView) => banked(v, 'Herb');

/** Vials of water the potions still to be made take, less the Vials (full or empty) owned. */
function vialShort(v: PlanView): number {
    const d = demand(v);
    const clean = (h: Herb) => banked(v, h.name) + pack(v, h.clean);
    const need =
        clean(RANARR) +
        clean(AVANTOE) +
        Math.min(clean(LANTADYME), d.antifire) +
        Math.min(clean(KWUARM), d.strength + d.poison) +
        Math.min(clean(GUAM), d.guam) +
        Math.min(clean(IRIT), d.irit);
    return need - banked(v, 'Vial of water') - pack(v, ID.water) - banked(v, 'Vial') - pack(v, ID.vial);
}
/** A vial stock-up is under way while Vials are short, or empties lie banked with potions still to make. */
const stocking = (v: PlanView) => vialShort(v) > 0 || (banked(v, 'Vial') > 0 && vialShort(v) + banked(v, 'Vial') > 0);
/** Vials to buy in this trip: what is short, up to the free slots. */
const buyCount = (v: PlanView) => Math.max(0, Math.min(vialShort(v), v.free));

const cheapLeft = (v: PlanView) => grimyBanked(v) > 0 || nextBatch(v) !== undefined;
/** The scale leg: after the bank's cheap potions and the vials, while scales are short. */
const scaling = (v: PlanView) => bankKnown(v) && !cheapLeft(v) && !stocking(v) && scaleShort(v) > 0;
const scaleKit = (v: PlanView) =>
    v.inv('Dusty key') > 0 && food(v) >= TRIP_FOOD && canTeleport(v) && v.free >= Math.min(scaleShort(v), 8);

/** Unfinished potions per trip: batches of leaf + water fill what is free until fewer than 3 more fit. */
const nextUnf = (v: PlanView) => {
    const slots = 28 - (v.coins > 0 ? 1 : 0) - RUNES.length - unfHeld(v) - grass(v);
    return Math.floor(slots / 2);
};
const leavesBanked = (v: PlanView) => banked(v, RANARR.name) + banked(v, AVANTOE.name);
/** The grass leg's bank visit: more unfinished potions fit and leaves (or banked unfinished potions) are left. */
const restock = (v: PlanView) =>
    grass(v) === 0 &&
    ((nextUnf(v) >= 3 && leavesBanked(v) > 0) || (unfHeld(v) === 0 && banked(v, 'Unfinished potion') > 0));
const grassLeg = (v: PlanView) => bankKnown(v) && !cheapLeft(v) && !stocking(v) && scaleShort(v) <= 0;

export default definePlan({
    name: 'herblore-from-bank',
    description:
        'Herblore to 998,458 XP from banked clean herbs: Attack, Super attack, Super strength, Weapon poison, Antifire (with scales from the Taverley blue dragon pen), Prayer and Fishing potions (with Snape grass); buys the Vials',
    until: done,
    progress: v => [Math.floor(xp(v)), banked(v, 'Vial of water'), scalesHeld(v)].join(':'),
    bankNeeds: [
        { item: FOOD, count: TRIP_FOOD },
        { item: 'Dusty key' },
        { item: 'Pestle and mortar' },
        { item: 'Coins', count: 400 },
        // Six teleports home from the fountain, one from the pen and one a grass trip.
        { item: 'Law rune', count: 15 },
        { item: 'Air rune', count: 45 },
        { item: 'Water rune', count: 15 },
    ],
    requires: {
        'Herblore 72+': v => v.level('Herblore') >= 72,
        'Prayer 37+': v => v.level('Prayer') >= 37,
        'Magic 37+': v => v.level('Magic') >= 37,
    },
    defaults: { onFail: 'fail' },
    phases: [
        // Far from Falador, or under attack at launch (the bank refuses to start then), with runes held: teleport. First,
        // so no protection prayer is switched off while still beside the monsters.
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'teleport-in',
                // Only as the run's first move (or its failed cast again): later the plan walks far from Falador on purpose.
                when: v =>
                    (v.last === null || (v.last.phase === 'teleport-in' && v.last.status !== 'done')) &&
                    canTeleport(v) &&
                    !inPen(v) &&
                    (dist(v, faladorSquare) > 250 ||
                        (isAttacked(v.state) && dist(v, faladorSquare) > TELEPORT_TOLERANCE)),
                onFail: 'retry',
            },
        ),
        phase(prayer, (v: PlanView) => ({ off: activePrayers(v) }), {
            name: 'pray-off',
            when: v => surface(v) && activePrayers(v).length > 0,
        }),
        phase(
            bank,
            { area: faladorBank, depositAllExcept: ['Coins', 'Unfinished potion', 'Snape grass', ...RUNE_NAMES] },
            { name: 'open', when: v => !bankKnown(v) && surface(v) },
        ),
        // Whatever the pack can already brew.
        phase(
            herblore,
            { mode: 'all', pairs: PAIRS },
            { name: 'brew', when: v => surface(v) && brewable(v), until: done },
        ),
        phase(herblore, { mode: 'clean' }, { name: 'identify', when: v => surface(v) && grimyHeld(v), until: done }),
        phase(
            items,
            {
                combine: {
                    use: 'Pestle and mortar',
                    on: 'Blue dragon scale',
                    product: 'Dragon scale dust',
                },
            },
            {
                name: 'grind',
                when: v => surface(v) && pack(v, ID.scale) > 0 && pack(v, ID.pestle) > 0,
                settle: false,
            },
        ),
        // Ground dust is banked so the batch phase sees it.
        phase(
            bank,
            { area: faladorBank, depositAllExcept: ['Coins', ...RUNE_NAMES] },
            {
                name: 'bank-dust',
                when: v => surface(v) && pack(v, ID.dust) > 0 && pack(v, ID.scale) === 0 && !brewable(v),
            },
        ),
        // Scales in the pack with no pestle: bank them with a pestle withdrawn, the next phase grinds.
        phase(
            bank,
            (v: PlanView) => ({
                area: faladorBank,
                depositAllExcept: ['Coins', 'Blue dragon scale', 'Dragon scale dust'],
                withdraw: [
                    { item: 'Pestle and mortar', count: 1 },
                    { item: 'Blue dragon scale', count: banked(v, 'Blue dragon scale') || 1, upTo: true },
                ],
            }),
            {
                name: 'pestle',
                when: v =>
                    bankKnown(v) &&
                    surface(v) &&
                    !scaling(v) &&
                    pack(v, ID.pestle) === 0 &&
                    (pack(v, ID.scale) > 0 || banked(v, 'Blue dragon scale') > 0),
            },
        ),
        phase(
            bank,
            { area: faladorBank, depositAllExcept: ['Coins'], withdraw: [{ item: 'Herb', count: 26, upTo: true }] },
            { name: 'withdraw-grimy', when: v => surface(v) && grimyBanked(v) > 0 },
        ),
        phase(
            bank,
            (v: PlanView) => {
                const b = nextBatch(v)!;
                const count = batchSize(v, b);
                return {
                    area: faladorBank,
                    depositAllExcept: ['Coins'],
                    withdraw: [
                        { item: b.herb.name, count },
                        { item: 'Vial of water', count },
                        { item: b.secondary, count },
                    ],
                };
            },
            { name: 'batch', when: v => surface(v) && !brewable(v) && nextBatch(v) !== undefined },
        ),
        // Vial stock-up: Jatix's Vials, filled at the Taverley fountain, banked.
        phase(
            fill,
            { container: 'Vial', area: fountain },
            { name: 'fill', when: v => surface(v) && pack(v, ID.vial) > 0 },
        ),
        // Full of Vials of water at the fountain: the teleport saves ~50 ticks of the walk to the bank.
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'vial-home',
                // A cast sent while the last fill still delays the bot is dropped: cast again.
                onFail: 'retry',
                when: v =>
                    dist(v, fountain) <= 8 &&
                    canTeleport(v) &&
                    pack(v, ID.water) > 0 &&
                    pack(v, ID.vial) === 0 &&
                    !brewable(v) &&
                    (vialShort(v) <= 0 || v.free < Math.min(vialShort(v), 8)),
            },
        ),
        phase(
            bank,
            (v: PlanView) => ({
                area: faladorBank,
                depositAllExcept: ['Coins', ...RUNE_NAMES],
                withdraw: [
                    ...runesWithdraw,
                    { item: 'Coins', count: COINS, upTo: true, fillTo: { items: ['Coins'], count: COINS } },
                    ...(banked(v, 'Vial') > 0 ? [{ item: 'Vial', count: 27, upTo: true }] : []),
                ],
            }),
            {
                name: 'vial-bank',
                // Not the visit before buying (a stripped pack with coins and no empties banked): that goes to Jatix.
                when: v =>
                    surface(v) &&
                    !cheapLeft(v) &&
                    stocking(v) &&
                    (v.free < Math.min(vialShort(v), 8) ||
                        v.coins < 100 ||
                        banked(v, 'Vial') > 0 ||
                        (!canTeleport(v) && pack(v, ID.water) === 0)) &&
                    pack(v, ID.vial) === 0,
            },
        ),
        phase(
            shop,
            (v: PlanView) => ({
                npc: 'Jatix',
                at: { x: 2899, z: 3427 },
                buy: [{ item: 'Vial', count: buyCount(v), maxUnitPrice: 4 }],
            }),
            { name: 'buy', when: v => surface(v) && !cheapLeft(v) && vialShort(v) > 0 && buyCount(v) > 0 },
        ),
        // Scale leg.
        phase(
            interact,
            { target: 'loc', name: '^Altar of Guthix$', option: 'Pray', at: altar, expect: 'recharge' },
            {
                name: 'recharge',
                when: v => surface(v) && scaling(v) && points(v) < Math.min(MIN_PRAYER, v.level('Prayer')),
            },
        ),
        phase(
            bank,
            {
                area: faladorBank,
                depositAllExcept: [...RUNE_NAMES],
                withdraw: [{ item: 'Dusty key', count: 1 }, { item: FOOD, count: TRIP_FOOD }, ...runesWithdraw],
            },
            { name: 'scale-kit', when: v => surface(v) && scaling(v) && !scaleKit(v) },
        ),
        phase(
            travel,
            { to: approach, tolerance: 3 },
            { name: 'to-pen', when: v => scaling(v) && scaleKit(v) && !inPen(v) && !magicOn(v) && !atApproach(v) },
        ),
        phase(
            prayer,
            { on: ['Protect from Magic'] },
            {
                name: 'protect',
                when: v => (inPen(v) || atApproach(v)) && scaling(v) && !magicOn(v) && points(v) > 0,
                onFail: 'continue',
            },
        ),
        phase(
            pickup,
            (v: PlanView) => ({
                area: scaleSpawns,
                items: [
                    {
                        item: 'Blue dragon scale',
                        tiles: ITEM_SPAWNS['Blue dragon scale'],
                        count: pack(v, ID.scale) + Math.min(scaleShort(v), v.free),
                    },
                ],
                maxWaitTicks: SPAWN_WAIT_TICKS,
                ignoreAttackers: true,
            }),
            {
                name: 'scales',
                when: v => (inPen(v) || atApproach(v)) && scaling(v) && magicOn(v) && food(v) >= MIN_FOOD && v.free > 0,
                until: v => !magicOn(v) || food(v) < MIN_FOOD,
                onFail: 'continue',
            },
        ),
        // Out of the dungeon: the scales are held, food, prayer or pack space ran out, or the run began underground.
        phase(
            teleport,
            { spell: 'falador' },
            { name: 'teleport-out', when: v => v.z > 6400 && canTeleport(v), onFail: 'retry' },
        ),
        phase(travel, { to: faladorSquare, tolerance: 8, flee: true }, { name: 'walk-out', when: v => v.z > 6400 }),
        // Grass leg.
        phase(
            bank,
            (v: PlanView) => {
                const n = Math.max(0, nextUnf(v));
                const unfBanked = unfHeld(v) === 0 ? Math.min(banked(v, 'Unfinished potion'), 21) : 0;
                const leaves = Math.min(n, leavesBanked(v));
                return {
                    area: faladorBank,
                    depositAllExcept: ['Coins', 'Unfinished potion', ...RUNE_NAMES],
                    withdraw: [
                        ...runesWithdraw,
                        ...(unfBanked > 0 ? [{ item: 'Unfinished potion', count: unfBanked, upTo: true }] : []),
                        ...(unfBanked === 0 && leaves > 0
                            ? [
                                  { item: AVANTOE.name, count: leaves, upTo: true },
                                  {
                                      item: RANARR.name,
                                      count: leaves,
                                      upTo: true,
                                      fillTo: { items: [AVANTOE.name, RANARR.name], count: leaves },
                                  },
                                  { item: 'Vial of water', count: leaves },
                              ]
                            : []),
                    ],
                };
            },
            { name: 'unf-bank', when: v => surface(v) && grassLeg(v) && !brewable(v) && restock(v) && !atSpawns(v) },
        ),
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'teleport-home',
                when: v => atSpawns(v) && unfHeld(v) === 0 && canTeleport(v) && grassLeg(v),
                onFail: 'continue',
            },
        ),
        phase(
            bank,
            { area: faladorBank, depositAllExcept: ['Coins', ...RUNE_NAMES] },
            {
                name: 'walk-home',
                when: v => atSpawns(v) && unfHeld(v) === 0 && grassLeg(v),
            },
        ),
        phase(
            travel,
            { to: { x: snapeSpawns.x, z: snapeSpawns.z }, tolerance: 3 },
            { name: 'to-grass', when: v => grassLeg(v) && unfHeld(v) > 0 && !atSpawns(v) },
        ),
        phase(
            pickup,
            (v: PlanView) => ({
                area: snapeSpawns,
                items: [
                    {
                        item: 'Snape grass',
                        tiles: ITEM_SPAWNS['Snape grass'],
                        count: grass(v) + Math.max(1, Math.min(2, v.free, unfHeld(v))),
                    },
                ],
                maxWaitTicks: SPAWN_WAIT_TICKS,
                ignoreAttackers: true,
            }),
            {
                name: 'grass',
                when: v => grassLeg(v) && atSpawns(v) && unfHeld(v) > 0 && v.free > 0,
                // A taken spawn or a stall is tried again.
                onFail: 'retry',
                settle: false,
            },
        ),
    ],
});
