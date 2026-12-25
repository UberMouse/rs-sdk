// What each catalog task does, in a line for a person to read, and what it counts: the task's part of the "right now" panel
// (now.ts). One row a task, keyed by its name: a function of the params a run logged, so no task has to be imported and a run of an
// older build reads the same. now-tasks.test.ts checks that every task of the catalog has a row.
import { count, num, obj, type NowInput, type NowPhase, str } from './now';

type Params = Record<string, unknown>;

/** What a task's XP counts: each rise of `skill` is one of `unit`. */
export interface Made {
    skill: string;
    /** Plural: "fish caught". */
    unit: string;
    /** One and many of the thing: how many more the goal takes. */
    thing: [one: string, many: string];
}

export interface TaskRow {
    doing(p: Params, at: string): string;
    made?: Made;
    /** The names in the pack it works through; the materials left. */
    uses?(p: Params): RegExp;
    /** It fills the pack: the free slots say when it stops. */
    fills?: true;
}

/** ` in Catherby`, or nothing where the place has no name. */
const placed = (place: string | null): string => (place ? ` in ${place}` : '');

/** The words of a name param: a pattern as `^(Lever A|Lever B)$` reads "Lever A". */
export function nameOf(x: unknown): string {
    if (typeof x === 'string') {
        const first = x
            .replace(/^\^|\$$/g, '')
            .replace(/^\(|\)$/g, '')
            .split('|')[0]!;
        return first
            .replace(/\(.*$/, '')
            .replace(/[\\^$?*+[\]]/g, '')
            .trim();
    }
    const o = obj(x);
    if (!o) return '';
    return typeof o.item === 'object' || typeof o.item === 'string'
        ? nameOf(o.item)
        : typeof o.best === 'string'
          ? `best ${o.best}`
          : '';
}
const names = (xs: unknown): string[] => (Array.isArray(xs) ? xs : []).map(nameOf).filter(Boolean);
/** "Rope, Knife and 2 more". */
export function listed(xs: readonly string[], most = 2): string {
    const all = [...new Set(xs)];
    if (all.length <= most) return all.join(' and ');
    return `${all.slice(0, most).join(', ')} and ${all.length - most} more`;
}
const spell = (x: unknown): string =>
    String(x ?? '')
        .split('-')
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
/** "Climb-down" -> "Climb down". */
const verb = (x: unknown): string => nameOf(x).replace(/-/g, ' ');

const FISH_BY: Readonly<Record<string, string>> = {
    net: 'with a small net',
    bait: 'with bait',
    lure: 'for trout and salmon',
    cage: 'for lobsters',
    harpoon: 'with a harpoon',
    shark: 'for sharks',
};
const HERB: [string, string] = ['potion', 'potions'];

export const TASK_ROWS: Readonly<Record<string, TaskRow>> = {
    agility: {
        doing: p => `Running the ${p.course === 'wilderness' ? 'Wilderness' : spell(p.course)} agility course`,
        made: { skill: 'Agility', unit: 'obstacles passed', thing: ['obstacle', 'obstacles'] },
    },
    bank: {
        doing: (p, at) => {
            const out = listed(names(p.withdraw));
            return `At the bank${at}: ${out ? `taking out ${out}` : 'putting things away'}`;
        },
    },
    'bone-route': {
        doing: () => 'Collecting and burying bones in the Wilderness',
        made: { skill: 'Prayer', unit: 'bones buried', thing: ['bone', 'bones'] },
    },
    combat: { doing: (p, at) => `Fighting: ${nameOf(p.target)}${at}` },
    combolock: { doing: () => 'Opening a combination lock' },
    cooking: {
        doing: (_, at) => `Cooking the catch${at}`,
        made: { skill: 'Cooking', unit: 'fish cooked', thing: ['fish', 'fish'] },
        uses: () => /^Raw /,
    },
    crafting: {
        doing: p =>
            p.method === 'glass' ? 'Making glass from seaweed and sand' : `Making a ${nameOf(p.product)} of clay`,
        made: { skill: 'Crafting', unit: 'pieces made', thing: ['piece', 'pieces'] },
        uses: p => (p.method === 'glass' ? /^(Molten glass|Soda ash|Seaweed|Bucket of sand)$/ : /clay$/i),
    },
    disengage: { doing: () => 'Getting away from a fight it did not choose' },
    drink: { doing: p => `Drinking ${listed(names(p.potions))}` },
    eat: { doing: () => 'Eating to get its Hitpoints up' },
    emote: { doing: p => `Making the emote ${verb(p.emote)}` },
    'essence-mine': { doing: p => (p.action === 'enter' ? 'Going into the essence mine' : 'Leaving the essence mine') },
    fill: {
        doing: p => `Filling ${nameOf(p.container)}s with water`,
        uses: p => new RegExp(`^${nameOf(p.container)}$`, 'i'),
    },
    firemaking: {
        doing: (p, at) => `Burning ${nameOf(p.logs)}${at}`,
        made: { skill: 'Firemaking', unit: 'logs burnt', thing: ['log', 'logs'] },
        uses: p => new RegExp(`^${nameOf(p.logs)}$`, 'i'),
    },
    fishing: {
        doing: (p, at) => `Fishing ${FISH_BY[String(p.method)] ?? ''}${at}`.replace('  ', ' '),
        made: { skill: 'Fishing', unit: 'fish caught', thing: ['fish', 'fish'] },
        fills: true,
    },
    fletching: {
        doing: p => `Making ${nameOf(p.product)}s`,
        made: { skill: 'Fletching', unit: 'made', thing: ['piece', 'pieces'] },
        uses: p => (p.logs ? new RegExp(`^${nameOf(p.logs)}$`, 'i') : /arrowtips|arrow shaft/i),
    },
    'gem-amulet': { doing: p => `Making a ${nameOf(p.gem)} ${p.product ?? 'amulet'}` },
    ghasts: {
        doing: p => `Killing ghasts for ${p.skill ? `${spell(p.skill)} and ` : ''}Prayer`,
        made: { skill: 'Prayer', unit: 'ghasts killed', thing: ['ghast', 'ghasts'] },
    },
    goutweed: { doing: () => 'Stealing goutweed from the trolls', fills: true },
    'hand-over': {
        doing: (p, at) => {
            const [give, get] = [listed(names(p.give)), listed(names(p.get))];
            const deal = [give && `giving ${give}`, get && `getting ${get}`].filter(Boolean).join(' and ');
            return `Trading with the partner account${at}${deal ? `: ${deal}` : ''}`;
        },
    },
    herd: { doing: (p, at) => `Driving ${nameOf(p.name)}${at}` },
    herblore: {
        doing: () => 'Making potions',
        made: { skill: 'Herblore', unit: 'potions made and herbs cleaned', thing: HERB },
        uses: () => /^Vial of water$|potion \(unf\)$/i,
    },
    iban: { doing: () => 'Throwing the doll of Iban into the pit' },
    interact: {
        doing: (p, at) => {
            const on = nameOf(p.name);
            const use = obj(p.use);
            if (use) return `Using ${nameOf(use.item)} on the ${on}${at}`;
            const does = verb(p.option);
            return `${does || 'Using'}: ${on}${at}`;
        },
    },
    isafdar: { doing: (_, at) => `Finding the way through the elves' forest${at}` },
    items: {
        doing: p => {
            if (Array.isArray(p.equip) && p.equip.length) return `Putting on ${listed(names(p.equip))}`;
            if (Array.isArray(p.unequip) && p.unequip.length) return `Taking off ${listed(names(p.unequip))}`;
            if (Array.isArray(p.drop) && p.drop.length) return `Dropping ${listed(names(p.drop))}`;
            return 'Putting two things together';
        },
    },
    journal: { doing: () => 'Reading the quest journal' },
    kebabs: { doing: () => 'Buying kebabs in Al Kharid' },
    locate: { doing: () => 'Looking for somebody who moves about' },
    mining: {
        doing: (p, at) => `Mining ${names([p.rock].flat()).join(' and ')}${at}`,
        made: { skill: 'Mining', unit: 'ore mined', thing: ['ore', 'ore'] },
        fills: true,
    },
    pick: { doing: (p, at) => `Picking ${nameOf(p.item)}${at}`, fills: true },
    pickup: { doing: (p, at) => `Picking up ${listed(names(p.items))}${at}` },
    prayer: { doing: () => 'Switching prayers' },
    read: { doing: p => `Reading the ${nameOf(p.item)}` },
    'runecraft-loop': {
        doing: p => `Making ${spell(p.altar)} runes`,
        made: { skill: 'Runecraft', unit: 'loads crafted', thing: ['load', 'loads'] },
    },
    'regicide-still': { doing: () => 'Distilling naphtha from coal-tar' },
    runecraft: {
        doing: p => `Making ${spell(p.altar)} runes`,
        made: { skill: 'Runecraft', unit: 'loads crafted', thing: ['load', 'loads'] },
    },
    shop: {
        doing: (p, at) => {
            const buys = names(p.buy);
            const from = nameOf(p.npc);
            return buys.length ? `Buying ${listed(buys)} from ${from}${at}` : `Selling to ${from}${at}`;
        },
    },
    'slayer-master': {
        doing: p =>
            p.mode === 'check'
                ? 'Asking the Enchanted gem for its Slayer task'
                : `Asking ${nameOf(p.master)} for a Slayer task`,
    },
    smithing: {
        doing: (p, at) =>
            p.mode === 'smelt'
                ? `Smelting ${nameOf(p.bar)} bars${at}`
                : `Smithing ${nameOf(p.bar)} ${nameOf(p.product)}s${at}`,
        made: { skill: 'Smithing', unit: 'made', thing: ['piece', 'pieces'] },
        uses: p => (p.mode === 'smelt' ? / ore$|^Coal$/i : new RegExp(`^${nameOf(p.bar)} bar$`, 'i')),
    },
    'cast-pen': {
        doing: (p, at) => `Casting spells at ${nameOf((p.targets as string[] | undefined)?.[0])}s${at}`,
        made: { skill: 'Magic', unit: 'casts', thing: ['cast', 'casts'] },
    },
    stall: {
        doing: () => "Stealing food from the Baker's stall",
        made: { skill: 'Thieving', unit: 'stolen', thing: ['theft', 'thefts'] },
    },
    'spell-items': {
        doing: p => `Casting ${spell(p.spell)} on ${nameOf(p.item)}`,
        made: { skill: 'Magic', unit: 'casts', thing: ['cast', 'casts'] },
        uses: p => new RegExp(`^${nameOf(p.item)}$`, 'i'),
    },
    spinning: {
        doing: p => (p.material === 'flax' ? 'Spinning flax into bow strings' : 'Spinning wool'),
        made: { skill: 'Crafting', unit: 'spun', thing: ['bow string', 'bow strings'] },
        uses: p => (p.material === 'flax' ? /^Flax$/ : /^Wool$/),
    },
    talk: {
        doing: (p, at) => (p.npc ? `Talking to ${nameOf(p.npc)}${at}` : 'Going on with a conversation'),
    },
    teleport: { doing: p => `Teleporting to ${spell(p.spell)}` },
    'teleport-xp': {
        doing: p => `Casting ${spell(p.spell)} Teleport for the experience`,
        made: { skill: 'Magic', unit: 'casts', thing: ['cast', 'casts'] },
    },
    temple: { doing: () => "Repairing the temple in Mort'ton" },
    thieving: {
        doing: (p, at) => `Pickpocketing ${nameOf(p.npc)}${at}`,
        made: { skill: 'Thieving', unit: 'picked', thing: ['pocket', 'pockets'] },
    },
    travel: { doing: (_, at) => (at ? `Walking to ${at.replace(/^ in /, '')}` : 'Walking to the next place') },
    'underground-pass': { doing: () => 'Finding the way through the Underground Pass' },
    wait: { doing: () => 'Waiting for something to happen' },
    weed: { doing: (_, at) => `Weeding the herbs${at}` },
    woodcutting: {
        doing: (p, at) => `Chopping ${p.tree === 'tree' ? 'normal' : nameOf(p.tree)} trees${at}`,
        made: { skill: 'Woodcutting', unit: 'logs cut', thing: ['log', 'logs'] },
        fills: true,
    },
};

/** The tile a task's params send it to. */
export function targetOf(p: Params): { x: number; z: number } | null {
    for (const o of [obj(p.to), obj(p.at), obj(p.area)]) {
        const x = num(o?.x);
        const z = num(o?.z);
        if (x !== null && z !== null) return { x, z };
    }
    return null;
}

/** What the phase does, for a person to read. A task without a row says its name. */
export function doingOf(phase: NowPhase, placeAt: NowInput['placeAt']): string {
    const to = targetOf(phase.params);
    const at = placed(to && placeAt(to.x, to.z));
    return TASK_ROWS[phase.task]?.doing(phase.params, at) ?? `Doing: ${phase.task.replace(/-/g, ' ')}`;
}

/** The pack's materials the phase has left to work through: "12 Raw tuna". */
export function materialsLeft(phase: NowPhase, pack: Readonly<Record<string, number>>): string | null {
    const uses = TASK_ROWS[phase.task]?.uses?.(phase.params);
    if (!uses) return null;
    const left = Object.entries(pack).filter(([name]) => uses.test(name));
    if (!left.length) return 'none';
    return left
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([name, n]) => `${count(n)} ${name}`)
        .join(', ');
}

/** The items a shop phase is to buy, how many of each it has, and the shelf found empty. */
export interface Shopping {
    wanted: { item: string; want: number; got: number }[];
    /** Found sold out in this visit. */
    empty: string[];
    /** Until when it stands at the counter for a refill, wall clock. */
    waitsTill: number | null;
}
const BOUGHT = /^bought (.+?): Bought .+? x(\d+);/;
const SOLD_OUT = /^bought (.+?): .* is out of stock/;
const WAITING = /^waiting up to (\d+) ticks for (.+)$/;

export function shoppingOf(phase: NowPhase, tickMs: number): Shopping {
    const wanted = new Map<string, { item: string; want: number; got: number }>();
    for (const b of Array.isArray(phase.params.buy) ? phase.params.buy : []) {
        const item = nameOf(b);
        const line = wanted.get(item) ?? { item, want: 0, got: 0 };
        line.want += num(obj(b)?.count) ?? 1;
        wanted.set(item, line);
    }
    const empty = new Set<string>();
    let waitsTill: number | null = null;
    for (const e of phase.events) {
        const msg = e.type === 'log' ? (str(e.msg) ?? '') : '';
        const bought = BOUGHT.exec(msg);
        if (bought) {
            const line = wanted.get(bought[1]!);
            if (line) line.got += Number(bought[2]);
            empty.delete(bought[1]!);
            waitsTill = null;
        }
        const out = SOLD_OUT.exec(msg);
        if (out) empty.add(out[1]!);
        const waits = WAITING.exec(msg);
        if (waits) {
            empty.add(waits[2]!);
            waitsTill = e.t + Number(waits[1]) * tickMs;
        }
    }
    return { wanted: [...wanted.values()], empty: [...empty], waitsTill };
}
