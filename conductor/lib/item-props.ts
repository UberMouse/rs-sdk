// The items of the game as flat records of properties, all read from the server's own content (through combat-data.ts
// and the wiki's readers): what an intent (lib/intents.ts) restricts and orders items by. A property added here can be
// used in every intent at once.
import type { MeleeStyle } from '../../wiki/world/model/combat';
import { type DamageType } from '../../wiki/world/model/npcs';
import { readCombatStyles } from '../../wiki/world/model/items';
import { toolCheckers } from '../../wiki/world/sources/conditions';
import { readConfigs } from '../../wiki/world/sources/configs';
import { readConstants } from '../../wiki/world/sources/constants';
import { readDbrows } from '../../wiki/world/sources/dbrows';
import { parseCallables, readScripts } from '../../wiki/world/sources/triggers';
import { allItems, type Bonuses, type ItemData, type Slot } from './combat-data';
import { gameFoods } from './food';

export type Tool = 'axe' | 'pickaxe';
/** What using an item asks for: base levels, and quests done (ids of lib/quests.ts). */
export interface Needs {
    levels: readonly { skill: string; level: number }[];
    quests: readonly string[];
}

export interface Item extends Bonuses {
    name: string;
    slot?: Slot;
    /** Of a weapon: 2 when it takes the shield's slot too. */
    hands?: number;
    category?: string;
    /** The damage types a weapon's attack styles deal. */
    styles?: readonly DamageType[];
    /** Ticks between a weapon's attacks. */
    speed?: number;
    /** The obj param `levelrequire`: the level or strength of its metal or wood. */
    tier?: number;
    /** The highest level wielding it needs. */
    level: number;
    members: boolean;
    tradeable: boolean;
    stackable: boolean;
    /** The obj's `cost`. */
    value: number;
    poisoned: boolean;
    /** It has a special attack. */
    special: boolean;
    /** A weapon to fight with by hand: it has a melee style, asks an Attack level to wield, and is no tool, no staff and no Slayer gear. */
    melee: boolean;
    /** Worn against hits: it asks a Defence level, and no Slayer level (the Mirror shield is for basilisks). */
    armour: boolean;
    /** Its stab, slash and crush defence together. */
    guard: number;
    /** Of a weapon: the style the combat task trains Strength with (tasks/combat/fight.ts `styleFor`). */
    strike?: { style: MeleeStyle; type: DamageType };
    /** Of a bow or crossbow: the category of what it shoots, never of a higher `tier` than its own (player_ranged.rs2). */
    shoots?: string;
    /** Of the same: how often it hits on Rapid, by its part of the attack roll (range bonus + 64) a tick; the arrow alone makes the max hit. */
    aim?: number;
    /** It cuts webs, cacti and the workshop's book. */
    slashes: boolean;
    /** Of food (lib/food.ts): the Hitpoints a bite heals, those it is sure to, and those a pack slot is sure to hold. */
    heals?: number;
    sure?: number;
    fills?: number;
    /** What the woodcutting or the mining script takes it for. */
    tool?: Tool;
    /** Of an axe: its chance at a plain tree at level 99, of 256 (trees.dbrow); the trees all order the axes alike. */
    chop?: number;
    /** Of a pickaxe: ticks between swings at a rock (`mining_rate`). */
    mineDelay?: number;
    /** To wield it. */
    wield: Needs;
    /** To work with the tool, held or worn. */
    use?: Needs;
}

const SHOOTS: Readonly<Record<string, string>> = { weapon_bow: 'arrows', weapon_crossbow: 'bolts' };
const FREE: Needs = { levels: [], quests: [] };
const CHECKERS: Readonly<Record<string, Tool>> = {
    '~woodcutting_axe_checker': 'axe',
    '~pickaxe_checker': 'pickaxe',
};

/** The objs the tool scripts accept, with the level each asks for. */
function readTools(): Map<string, { tool: Tool; use: Needs }> {
    const callables = readScripts()
        .flatMap(([file, text]) => parseCallables(file, text))
        .filter(c => CHECKERS[c.call]);
    const objs = readConfigs('obj');
    const { accepts } = toolCheckers(
        callables,
        new Map([...objs].flatMap(([obj, c]) => (c.category?.[0] ? [[obj, c.category[0]]] : []))),
    );
    const out = new Map<string, { tool: Tool; use: Needs }>();
    for (const [call, tool] of Object.entries(CHECKERS)) {
        const accepted = accepts.get(call);
        if (!accepted) throw new Error(`${call} is not read as a tool checker (toolCheckers)`);
        for (const { obj, skill, level } of accepted) {
            const needs = typeof level === 'string' ? Number(paramOf(objs.get(obj)?.param, level)) : level;
            out.set(obj, { tool, use: skill && needs ? { levels: [{ skill, level: needs }], quests: [] } : FREE });
        }
    }
    return out;
}
const paramOf = (params: readonly string[] | undefined, key: string): string | undefined =>
    params?.find(p => p.startsWith(`${key},`))?.slice(key.length + 1);

/** Each axe's `successchance` at 99, of the first tree that lists it. */
const readChops = (): Map<string, number> =>
    new Map(
        readDbrows()
            .filter(r => r.table === 'woodcutting_trees')
            .toReversed()
            .flatMap(r => (r.data.successchance ?? []).map(([axe, , high]) => [axe!, Number(high)] as const)),
    );

let items: readonly Item[] | undefined;
/** Every named item of the game. */
export function gameItems(): readonly Item[] {
    if (items) return items;
    const tools = readTools();
    const chops = readChops();
    const stylesOf = readCombatStyles({ dbrows: readDbrows(), constants: readConstants(), scripts: readScripts() });
    const flat = (d: ItemData): Item => {
        const tool = tools.get(d.config);
        const weapon = d.slot === 'weapon';
        const styles = weapon ? stylesOf(d.category).styles : [];
        const training = styles.filter(s => s.kind === 'melee' && s.skills.includes('strength'));
        const asks = (skill: string) => d.requires.some(r => r.skill === skill);
        const strike = training.find(s => s.skills.length === 1) ?? training[0];
        return {
            ...gameFoods().get(d.name.toLowerCase()),
            name: d.name,
            ...d.bonus,
            ...(d.slot && { slot: d.slot }),
            ...(weapon && {
                hands: d.twoHanded ? 2 : 1,
                speed: d.attackRate,
                styles: [...new Set(styles.map(s => s.damageType))],
            }),
            ...(strike && { strike: { style: strike.style as MeleeStyle, type: strike.damageType } }),
            ...(d.category && { category: d.category }),
            ...(d.tier !== undefined && { tier: d.tier }),
            level: Math.max(0, ...d.requires.map(r => r.level)),
            members: d.members,
            tradeable: d.tradeable,
            stackable: d.stackable,
            value: d.value,
            poisoned: d.poisoned,
            special: d.special,
            melee:
                strike !== undefined &&
                asks('attack') &&
                !asks('slayer') &&
                !d.skillingTool &&
                d.category !== 'weapon_staff',
            armour: !weapon && asks('defence') && !asks('slayer'),
            guard: d.bonus.stabDef + d.bonus.slashDef + d.bonus.crushDef,
            slashes: d.slashes,
            ...(SHOOTS[d.category ?? ''] && {
                shoots: d.config === 'ogre_bow' ? 'ogre_arrows' : SHOOTS[d.category!],
                aim: Math.round((10 * (d.bonus.range + 64)) / (d.attackRate - 1)) / 10,
            }),
            ...tool,
            ...(tool?.tool === 'axe' && { chop: chops.get(d.config)! }),
            ...(tool?.tool === 'pickaxe' && { mineDelay: d.mineDelay }),
            wield: { levels: d.requires, quests: d.quests },
        };
    };
    return (items = allItems().map(flat));
}
