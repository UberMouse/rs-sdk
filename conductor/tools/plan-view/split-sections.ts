// The split timer's sections: a fixed list, in the order the reference run plays them. Which leg belongs to which section
// is decided here and nowhere else, so no row can appear in the middle of a run.
import { MAX_XP, xpForLevel } from '../../lib/xp';

export interface Section {
    id: string;
    name: string;
    /** Skills whose XP, added up, says how far the section's `main` legs are. None: the section is judged leg by leg. */
    skills?: readonly string[];
    /** The XP each of `skills` is trained to; more does not count. */
    goal?: number;
    /** How much of the reference's section must be done before its end is projected; never, where XP comes in bursts. */
    projectFrom?: number;
    /**
     * Closed once this section begins: from then on nothing asks for its work any more. How much of it is needed shows only
     * then, so until then its ticks are taken as the reference's.
     */
    closedBy?: string;
    /** The legs that train `skills`. Whichever of them a run plays, they are held against the same XP of the reference. */
    main?: readonly string[];
    /** Main legs whose own end is the section's goal, for a run whose logs do not add up to the last XP. */
    last?: readonly string[];
    /** The other legs: errands and quests, each held against the same leg of the reference. */
    legs: readonly string[];
}

export const SECTIONS: readonly Section[] = [
    {
        id: 'start',
        name: 'Thieving to 99',
        skills: ['Thieving'],
        goal: MAX_XP,
        main: ['knights-99'],
        last: ['knights-99'],
        legs: ['skip-tutorial', 'first-coins', 'restless-ghost', 'waterfall-rush', 'fight-arena'],
    },
    {
        id: 'fishing',
        name: 'Fishing, Cooking to 99',
        skills: ['Fishing', 'Cooking'],
        goal: MAX_XP,
        main: ['fly-85', 'harpoon-99'],
        last: ['harpoon-99'],
        legs: ['mithril-scimitar', 'entrana-buckets'],
    },
    {
        id: 'magic-66',
        name: 'Magic to 66',
        skills: ['Magic'],
        goal: xpForLevel(66),
        main: ['magic-to-66-blast', 'magic-to-66', 'magic-to-66-giants', 'magic-to-66-rest', 'magic-paladins'],
        last: ['magic-to-66-rest', 'magic-paladins'],
        legs: ['magic-kit', 'magic-kit-late', 'guild-runes-teleport', 'guild-runes-teleport-late'],
    },
    {
        id: 'agility',
        name: 'Agility to 99',
        skills: ['Agility'],
        goal: MAX_XP,
        main: ['agility-99'],
        last: ['agility-99'],
        legs: [],
    },
    {
        id: 'quests',
        name: 'Quests to Crafting 80',
        legs: [
            'rune-mysteries',
            'shantay-shopping',
            'priest-in-peril',
            'druidic-ritual',
            'jungle-potion',
            'observatory',
            'crafting80',
            'gnome-errands',
        ],
    },
    {
        id: 'coins',
        name: 'Thieving for coins',
        closedBy: 'runecraft',
        main: ['opening-coins', 'knight-coins', 'rc-coins'],
        legs: [],
    },
    {
        id: 'smithing-quests',
        name: 'Quests to Holy Grail',
        legs: ['knights-sword', 'elemental-workshop', 'merlins-crystal', 'holy-grail'],
    },
    {
        id: 'firemaking',
        name: 'Firemaking to 99',
        skills: ['Firemaking'],
        goal: MAX_XP,
        main: ['fm-wc-99'],
        last: ['fm-wc-99'],
        legs: ['yew-kit'],
    },
    {
        id: 'fletching',
        name: 'Fletching to 99',
        skills: ['Woodcutting', 'Fletching'],
        goal: MAX_XP,
        main: ['fletch-arrows', 'yew-alch'],
        last: ['yew-alch'],
        legs: ['zaff-fire', 'ranged-bow'],
    },
    {
        id: 'travel-quests',
        name: 'Quests to Nature Spirit',
        legs: [
            'silver-bar',
            'plague-kit',
            'plague-city',
            'read-scroll',
            'food-stock',
            'guild-runes-early',
            'lost-city',
            'buy-dragon-dagger',
            'ranged-prep',
            'ghast-arrows',
            'nature-spirit',
            'serum-diary',
        ],
    },
    {
        id: 'crafting',
        name: 'Crafting to 99',
        skills: ['Crafting'],
        goal: MAX_XP,
        projectFrom: 1 / 3,
        main: ['mortton-temple', 'entrana-glass'],
        last: ['entrana-glass'],
        legs: [],
    },
    {
        id: 'ranged',
        name: 'Ranged to 99',
        skills: ['Ranged'],
        goal: MAX_XP,
        main: ['ghast-ranged'],
        last: ['ghast-ranged'],
        legs: [],
    },
    {
        id: 'magic',
        name: 'Magic, Smithing to 99',
        skills: ['Magic', 'Smithing'],
        goal: MAX_XP,
        main: ['magic-smithing-99', 'magic-smithing-rest', 'magic-casts', 'smithing-furnace'],
        last: ['magic-smithing-99'],
        legs: ['buy-pickaxe', 'guild-runes', 'guild-natures'],
    },
    {
        id: 'troll-quests',
        name: "Quests to Eadgar's Ruse",
        legs: [
            'death-plateau',
            'quest-food',
            'troll-stronghold',
            'buy-pestle',
            'better-pickaxe',
            'eadgars-ruse',
            'dusty-key',
        ],
    },
    {
        id: 'herblore',
        name: 'Herblore to 99',
        skills: ['Herblore'],
        goal: MAX_XP,
        projectFrom: Infinity,
        main: ['herblore-to-slayer', 'herblore-99'],
        last: ['herblore-99'],
        legs: ['goutweed-food', 'zaff-air', 'own-laws'],
    },
    {
        id: 'slayer',
        name: 'Slayer to 99',
        skills: ['Slayer'],
        goal: MAX_XP,
        main: ['slayer-99'],
        last: ['slayer-99'],
        legs: ['slayer-food', 'slayer-supplies', 'dramen-staff', 'poison-dagger', 'power-amulet', 'ranged-dragons'],
    },
    {
        id: 'prayer',
        name: 'Prayer to 99',
        skills: ['Prayer'],
        goal: MAX_XP,
        main: ['ghast-prayer', 'bone-yard-prayer'],
        last: ['ghast-prayer', 'bone-yard-prayer'],
        legs: ['slayer-air-runes'],
    },
    {
        id: 'runecraft',
        name: 'Runecraft, Mining to 99',
        skills: ['Runecraft', 'Mining'],
        goal: MAX_XP,
        main: ['body-runecraft-99', 'mining-99'],
        last: ['mining-99'],
        legs: ['law-talisman', 'rc-runes', 'body-talisman'],
    },
];

/** Legs that do the work of another when the route could not do it in its place. */
export const STANDS_FOR: Readonly<Record<string, string>> = {
    'magic-kit-late': 'magic-kit',
    'guild-runes-teleport-late': 'guild-runes-teleport',
};

/** What the panel calls each leg: as a player would say it, never the leg's id. */
export const LEG_NAMES: Readonly<Record<string, string>> = {
    'skip-tutorial': 'Leave Tutorial Island',
    'first-coins': 'Pickpocket first coins',
    'restless-ghost': 'The Restless Ghost',
    'waterfall-rush': 'Waterfall Quest',
    'fight-arena': 'Fight Arena',
    'knights-99': 'Knights to Thieving 99',
    'fly-85': 'Fly fishing to 85',
    'mithril-scimitar': 'Buy Mithril scimitar',
    'harpoon-99': 'Harpoon fishing to 99',
    'entrana-buckets': 'Buy buckets',
    'magic-kit': 'Buy staffs, runes',
    'magic-to-66-blast': 'Magic to 66, early',
    'guild-runes-teleport': 'Buy teleport runes',
    'magic-kit-late': 'Buy staffs, runes, later',
    'magic-to-66': 'Magic to 66, later',
    'magic-to-66-giants': 'Giants to Magic 66',
    'magic-to-66-rest': 'Magic to 66, last levels',
    'magic-paladins': 'Paladins to Magic 66',
    'guild-runes-teleport-late': 'Buy teleport runes, later',
    'agility-99': 'Agility courses to 99',
    'rune-mysteries': 'Rune Mysteries',
    'shantay-shopping': 'Buy Shantay passes',
    'priest-in-peril': 'Priest in Peril',
    'druidic-ritual': 'Druidic Ritual',
    'jungle-potion': 'Jungle Potion',
    observatory: 'Observatory Quest',
    crafting80: 'Flax to Crafting 80',
    'gnome-errands': 'Items for later quests',
    'opening-coins': 'Coins for quests',
    'knight-coins': 'Coins for Ranged',
    'rc-coins': 'Coins for runes',
    'knights-sword': "The Knight's Sword",
    'elemental-workshop': 'Elemental Workshop',
    'merlins-crystal': "Merlin's Crystal",
    'holy-grail': 'Holy Grail',
    'yew-kit': 'Adamant axe, runes',
    'fm-wc-99': 'Willows to Firemaking 99',
    'fletch-arrows': 'Arrows to Fletching 70',
    'zaff-fire': 'Buy Staff of fire',
    'yew-alch': 'Yew bows to Fletching 99',
    'ranged-bow': 'Make Magic shortbow',
    'silver-bar': 'Buy Silver bar',
    'plague-kit': 'Plague City items',
    'plague-city': 'Plague City',
    'read-scroll': 'Ardougne Teleport scroll',
    'food-stock': 'Fish for food',
    'guild-runes-early': 'Buy Nature runes, early',
    'lost-city': 'Lost City',
    'buy-dragon-dagger': 'Buy Dragon dagger',
    'ranged-prep': 'Chickens to Ranged 40',
    'ghast-arrows': 'Buy arrows',
    'nature-spirit': 'Nature Spirit',
    'serum-diary': 'Read Herbi Flax diary',
    'mortton-temple': "Mort'ton temple to 99",
    'entrana-glass': 'Glass to Crafting 99',
    'ghast-ranged': 'Ghasts to Ranged 99',
    'buy-pickaxe': 'Buy Rune pickaxe',
    'guild-runes': 'Buy Nature runes',
    'magic-smithing-99': 'Platebodies to 99',
    'guild-natures': 'Buy Nature runes, later',
    'magic-smithing-rest': 'Platebodies, last levels',
    'magic-casts': 'Alchs to Magic 99',
    'smithing-furnace': 'Furnace to Smithing 99',
    'death-plateau': 'Death Plateau',
    'quest-food': 'Fish for Troll quests',
    'troll-stronghold': 'Troll Stronghold',
    'buy-pestle': 'Buy Pestle and mortar',
    'better-pickaxe': 'Buy Rune pickaxe, later',
    'eadgars-ruse': "Eadgar's Ruse",
    'goutweed-food': 'Fish for goutweed trips',
    'dusty-key': 'Get Dusty key',
    'zaff-air': 'Buy Staff of air',
    'own-laws': 'Make Law runes',
    'herblore-to-slayer': 'Herblore before Slayer',
    'herblore-99': 'Herblore after Slayer',
    'slayer-food': 'Buy Slayer food',
    'slayer-supplies': 'Buy ropes, runes',
    'dramen-staff': 'Cut Dramen staff',
    'poison-dagger': 'Poison Dragon dagger',
    'power-amulet': 'Make Amulet of power',
    'slayer-99': 'Slayer tasks to 99',
    'ranged-dragons': 'Dragons to Ranged 99',
    'ghast-prayer': 'Ghasts to Prayer 99',
    'bone-yard-prayer': 'Bone Yard to Prayer 99',
    'slayer-air-runes': 'Buy Air runes',
    'law-talisman': 'Get Law talisman',
    'rc-runes': 'Buy runes for Runecraft',
    'body-talisman': 'Get Body talisman',
    'body-runecraft-99': 'Body runes to 99',
    'mining-99': 'Iron ore to Mining 99',
};

/** A leg's name for the person; a coin prep (`elemental-workshop/leg-coins`) is named after the leg it pays for. */
export function legName(work: string): string {
    const [leg, coins] = work.split('/');
    const name = LEG_NAMES[leg!] ?? 'Extra work';
    return coins ? `Coins: ${name}` : name;
}

const HOME = new Map(SECTIONS.flatMap(s => [...(s.main ?? []), ...s.legs].map(leg => [leg, s] as const)));

/** The section a leg is listed in; undefined for a leg this list does not know. */
export const listedSection = (leg: string): Section | undefined => HOME.get(leg);

/**
 * The name the clock books a plan's ticks under. A prep that earns coins inside another leg (`elemental-workshop/leg-coins`)
 * is coin work, as the reference did it in a leg of its own; every other prep is its leg's.
 */
export const workOf = (leg: string, prep?: string): string =>
    prep && /(^|-)coins$/.test(prep) ? `${leg}/${prep}` : leg;

const COINS = SECTIONS.find(s => s.id === 'coins')!;

/**
 * The section of every leg in `played`, in the order they were first played. A leg the list does not know goes with the
 * nearest leg before it in the route, or, unknown to the route too, with the leg played before it.
 */
export function sectionsOf(played: readonly string[], route: readonly string[]): Map<string, Section> {
    const out = new Map<string, Section>();
    let before = SECTIONS[0]!;
    for (const work of played) {
        const at = route.indexOf(work);
        const neighbour = route.slice(0, Math.max(at, 0)).findLast(leg => HOME.has(leg));
        before = work.includes('/') ? COINS : (HOME.get(work) ?? (neighbour ? HOME.get(neighbour)! : before));
        out.set(work, before);
    }
    return out;
}

/** The section's legs that are counted together: the listed ones and the coin preps. */
export const isMain = (s: Section, work: string): boolean =>
    s.main !== undefined && (s.main.includes(work) || (s.id === COINS.id && work.includes('/')));
