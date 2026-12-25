// What the server's own content says about combat setups, read once and cached: item bonuses and slots (the obj
// configs, the same source as wiki/items, through `readConfigs`), wear requirements (`readWieldRequirements`, which
// follows the `levelrequire` scripts), the prayers and their levels (`readDbrows`) and how each NPC attacks (the
// `ai_opplayer2` / `ai_applayer2` handlers, followed through the procs they call to the protection-prayer checks that a
// hit goes through). Nothing here is copied by hand but the names a rule is written in (the prayers, the quest varps
// of a requirement), and combat-data.test.ts checks every one of those against the data.
import { BONUSES, readEquipment } from '../../wiki/world/model/items';
import { readConfigs, type Config } from '../../wiki/world/sources/configs';
import { readConstants } from '../../wiki/world/sources/constants';
import { readDbrows } from '../../wiki/world/sources/dbrows';
import { blocks, readScripts } from '../../wiki/world/sources/triggers';
import type { Skill } from '../../wiki/world/model/server';
import { maxHit } from '../../wiki/world/model/combat';

export type Slot =
    | 'head'
    | 'cape'
    | 'neck'
    | 'weapon'
    | 'body'
    | 'shield'
    | 'legs'
    | 'hands'
    | 'feet'
    | 'ring'
    | 'ammo';
const WEARPOS: Readonly<Record<string, Slot>> = {
    hat: 'head',
    head: 'head',
    back: 'cape',
    front: 'neck',
    righthand: 'weapon',
    torso: 'body',
    lefthand: 'shield',
    legs: 'legs',
    hands: 'hands',
    feet: 'feet',
    ring: 'ring',
    quiver: 'ammo',
};

/** The bonuses an obj config lists (`param=<key>,<n>`); an absent one is 0. */
export interface Bonuses {
    stab: number;
    slash: number;
    crush: number;
    magic: number;
    range: number;
    stabDef: number;
    slashDef: number;
    crushDef: number;
    magicDef: number;
    rangeDef: number;
    strength: number;
    rangeStrength: number;
    prayer: number;
}
const BONUS_NAMES: Readonly<Record<(typeof BONUSES)[number], keyof Bonuses>> = {
    stabattack: 'stab',
    slashattack: 'slash',
    crushattack: 'crush',
    magicattack: 'magic',
    rangeattack: 'range',
    stabdefence: 'stabDef',
    slashdefence: 'slashDef',
    crushdefence: 'crushDef',
    magicdefence: 'magicDef',
    rangedefence: 'rangeDef',
    strengthbonus: 'strength',
    rangebonus: 'rangeStrength',
    prayerbonus: 'prayer',
};
const NO_BONUS = Object.fromEntries(Object.values(BONUS_NAMES).map(b => [b, 0])) as unknown as Bonuses;

export interface ItemData {
    /** Display name, as the state names it. */
    name: string;
    config: string;
    slot?: Slot;
    /** The weapon also takes the shield slot (`wearpos2=lefthand`). */
    twoHanded: boolean;
    /** `weapon_bow`, `weapon_crossbow`, `arrows`, `bolts`... */
    category?: string;
    /** A woodcutting axe or a pickaxe: its melee bonuses are a side effect of the tool, not a weapon to train with. */
    skillingTool: boolean;
    bonus: Bonuses;
    /** The obj param `attackrate`: ticks between a weapon's attacks (4 for a scimitar, 7 for a 2h sword); 4 when the item has none. */
    attackRate: number;
    /** The obj param `levelrequire`: a bow's strength tier, an arrow's tier (an arrow needs a bow of at least its tier). */
    tier?: number;
    members: boolean;
    tradeable: boolean;
    stackable: boolean;
    /** The obj's `cost`. */
    value: number;
    poisoned: boolean;
    /** It has a special attack (`sa_energy`). */
    special: boolean;
    /** It cuts webs, cacti and the workshop's book: its obj param `slashattack_anim` is not the bare fist's (slash_checker.rs2). */
    slashes: boolean;
    /** The obj param `mining_rate`, 0 for none. */
    mineDelay: number;
    /** Skill levels a wield needs, from the `levelrequire` scripts. */
    requires: { skill: Skill; level: number }[];
    /** The quest ids (lib/quests.ts) a wield also needs. */
    quests: string[];
}

/** The attack rate of an item with no `attackrate` param (the engine's default weapon speed). */
export const DEFAULT_ATTACK_RATE = 4;

/** The default of the param `slashattack_anim` (combat.param). */
const UNARMED = 'human_unarmedpunch';

const num = (c: Config, key: string): number => {
    for (const p of c.param ?? []) {
        const comma = p.indexOf(',');
        if (p.slice(0, comma) === key) return Number(p.slice(comma + 1)) || 0;
    }
    return 0;
};
const paramValue = (c: Config, key: string): string | undefined => {
    for (const p of c.param ?? []) {
        const comma = p.indexOf(',');
        if (p.slice(0, comma) === key) return p.slice(comma + 1);
    }
    return undefined;
};

/** The quest id (lib/quests.ts) of each quest varp a `levelrequire` gate reads; a varp not listed stays as it is, an id no quest has. */
const VARP_QUESTS: Readonly<Record<string, string>> = {
    death_equiproom: 'death',
    dragonquest: 'dragon',
    zanaris: 'zanaris',
    heroquest: 'hero',
    legendsquest: 'legends',
    regicide_quest: 'regicide',
    viking: 'viking',
};

interface ScriptData {
    bodies: Map<string, string>;
    /** `ai_opplayer2` / `ai_applayer2` handlers by trigger name (config name or `_category`). */
    op: Map<string, string>;
    ap: Map<string, string>;
}

let scriptData: ScriptData | undefined;

/** The scripts the NPC attack handlers are read from. */
function loadScripts(): ScriptData {
    if (scriptData) return scriptData;
    const scripts = readScripts();
    const bodies = new Map<string, string>();
    const op = new Map<string, string>();
    const ap = new Map<string, string>();
    for (const [file, text] of scripts) {
        for (const b of blocks(file, text)) {
            const m = /^\[(proc|label|ai_opplayer2|ai_applayer2),([^\]]+)\]$/.exec(b.header);
            if (!m) continue;
            const body = b.body.replace(/\/\/[^\n]*/g, '');
            (m[1] === 'ai_opplayer2' ? op : m[1] === 'ai_applayer2' ? ap : bodies).set(m[2]!, body);
        }
    }
    return (scriptData = { bodies, op, ap });
}

let items: Map<string, ItemData> | undefined;

/** Every worn-item config by display name (lower case); where two configs share a name the one with a slot and bonuses wins. */
function loadItems(): Map<string, ItemData> {
    const objs = readConfigs('obj');
    const equipment = readEquipment({
        objs,
        params: readConfigs('param'),
        constants: readConstants(),
        scripts: readScripts(),
    });
    const byName = new Map<string, ItemData>();
    for (const [config, c] of objs) {
        const name = c.name?.[0];
        if (!name) continue;
        const wearpos = c.wearpos?.[0];
        const slot = wearpos ? WEARPOS[wearpos] : undefined;
        const tier = paramValue(c, 'levelrequire');
        const worn = wearpos ? equipment(config) : undefined;
        const data: ItemData = {
            name,
            config,
            ...(slot && { slot }),
            twoHanded: c.wearpos2?.[0] === 'lefthand',
            ...(c.category?.[0] && { category: c.category[0] }),
            skillingTool: ['woodcutting_anim', 'mining_animation'].some(k => paramValue(c, k) !== undefined),
            attackRate: worn?.attackRate ?? DEFAULT_ATTACK_RATE,
            bonus: worn
                ? (Object.fromEntries(BONUSES.map(b => [BONUS_NAMES[b], worn.bonuses[b]])) as unknown as Bonuses)
                : NO_BONUS,
            ...(tier !== undefined && { tier: Number(tier) }),
            members: c.members?.[0] === 'yes',
            tradeable: c.tradeable?.[0] !== 'no',
            stackable: c.stackable?.[0] === 'yes',
            value: Number(c.cost?.[0] ?? 1),
            poisoned: num(c, 'poison_severity') > 0,
            special: num(c, 'sa_energy') > 0,
            slashes: (paramValue(c, 'slashattack_anim') ?? UNARMED) !== UNARMED,
            mineDelay: num(c, 'mining_rate'),
            requires: Object.entries(worn?.wield?.levels ?? {}).map(([skill, level]) => ({
                skill: skill as Skill,
                level,
            })),
            quests: (worn?.wield?.quests ?? []).map(v => VARP_QUESTS[v] ?? v),
        };
        const key = name.toLowerCase();
        const had = byName.get(key);
        // A poisoned or noted variant repeats a name: keep the one that is worn and has requirements
        if (!had || (!had.slot && slot) || (had.requires.length === 0 && data.requires.length > 0 && slot))
            byName.set(key, data);
    }
    return byName;
}

/** The obj data of an item by display name (case-insensitive), or undefined for an unknown name. */
export function itemData(name: string): ItemData | undefined {
    items ??= loadItems();
    return items.get(name.trim().toLowerCase());
}

/** Every named item. */
export const allItems = (): ItemData[] => [...(items ??= loadItems()).values()];

/** Every item that goes in `slot`. */
export const itemsForSlot = (slot: Slot): ItemData[] => allItems().filter(i => i.slot === slot);

/** The sum of an item's five defence bonuses. */
export const defenceSum = (b: Bonuses): number => b.stabDef + b.slashDef + b.crushDef + b.magicDef + b.rangeDef;

// ─── Prayers ────────────────────────────────────────────────────────────────

export interface PrayerData {
    name: string;
    level: number;
}

let prayers: Map<string, PrayerData> | undefined;

/** Every prayer of the dbrows by lower-case name. */
export function prayerData(name: string): PrayerData | undefined {
    if (!prayers) {
        prayers = new Map();
        for (const row of readDbrows()) {
            const n = row.data.name?.[0]?.[0];
            const level = Number(row.data.level?.[0]?.[0]);
            if (n && row.table === 'prayers' && Number.isFinite(level))
                prayers.set(n.toLowerCase(), { name: n, level });
        }
    }
    return prayers.get(name.trim().toLowerCase());
}

// ─── NPC attack styles ──────────────────────────────────────────────────────

export type HitStyle = 'melee' | 'ranged' | 'magic';

export interface NpcAttack {
    /** The hit styles of its attacks that a protection prayer stops, melee first. */
    readonly styles: readonly HitStyle[];
    /** It has an attack no protection prayer touches (the aberrant specter's goo). */
    readonly unprotectable: boolean;
    /** The lowest combat level of the configs by this name (the prayer gates must hold for the weakest). */
    readonly level: number;
    /** Whether any config by this name was found. */
    readonly known: boolean;
}

const PROTECT_STYLE: Readonly<Record<string, HitStyle>> = {
    melee_style: 'melee',
    ranged_style: 'ranged',
    magic_style: 'magic',
};
/** The varps a protect prayer sets, by index (prayers.constant): the dragon breath script reads `%prayer12` directly. */
const PROTECT_VARP: Readonly<Record<string, HitStyle>> = { prayer12: 'magic', prayer13: 'ranged', prayer14: 'melee' };

/** The protection checks reachable from `body`, following `~proc`, `@label` and `gosub(proc)` calls once each. */
function signalsOf(
    body: string,
    bodies: Map<string, string>,
    seen = new Set<string>(),
    out = new Set<HitStyle>(),
): Set<HitStyle> {
    for (const m of body.matchAll(/check_protect_prayer\(\^(\w+)\)/g)) {
        const s = PROTECT_STYLE[m[1]!];
        if (s) out.add(s);
    }
    for (const m of body.matchAll(/%(prayer1[234])\b/g)) out.add(PROTECT_VARP[m[1]!]!);
    for (const m of body.matchAll(/(?:[~@]\.?|gosub\()([a-z_][a-z0-9_]*)/g)) {
        const name = m[1]!;
        // the check itself reads all three varps: its callers are what names the style
        if (name === 'check_protect_prayer' || seen.has(name)) continue;
        seen.add(name);
        const next = bodies.get(name);
        if (next !== undefined) signalsOf(next, bodies, seen, out);
    }
    return out;
}

const ORDER: HitStyle[] = ['melee', 'ranged', 'magic'];

let npcs: Map<string, { configs: { trigger: string[]; level: number; meleeMax: number }[] }> | undefined;

function loadNpcs() {
    npcs = new Map();
    for (const [config, c] of readConfigs('npc')) {
        const name = c.name?.[0];
        if (!name) continue;
        const key = name.trim().toLowerCase();
        const entry = npcs.get(key) ?? { configs: [] };
        entry.configs.push({
            trigger: [config, ...(c.category?.[0] ? [`_${c.category[0]}`] : [])],
            level: Number(c.vislevel?.[0]) || 0,
            // `npc_melee_maxhit` (npc_combat_melee.rs2): the strength level plus 9, with the npc's `strengthbonus`.
            meleeMax: maxHit((Number(c.strength?.[0]) || 1) + 9, Number(paramValue(c, 'strengthbonus')) || 0),
        });
        npcs.set(key, entry);
    }
}

/** The lowest combat level among the configs, ignoring ones with none; 0 when none has one. */
const lowestLevel = (configs: { level: number }[]): number =>
    configs
        .map(c => c.level)
        .filter(l => l > 0)
        .sort((x, y) => x - y)[0] ?? 0;

/** What `npcAttack` has read, by key: its callers ask every tick, and the content does not change in a run. */
const attacks = new Map<string, NpcAttack>();

/**
 * How the NPCs of a display name hit, from their attack scripts. An NPC with no handler of its own uses the default
 * melee attack (`[ai_opplayer2,_] npc_default_attack`); a handler is followed to the protection checks its hits go
 * through, and one with none is an attack no prayer stops. The `damagetype` config is not read: it is the style the NPC
 * is weak to or defends with, not how it hits.
 */
export function npcAttack(name: string): NpcAttack {
    const key = name.trim().toLowerCase();
    let how = attacks.get(key);
    if (!how) attacks.set(key, (how = readAttack(key)));
    return how;
}

function readAttack(key: string): NpcAttack {
    const scripts = loadScripts();
    if (!npcs) loadNpcs();
    const entry = npcs!.get(key);
    if (!entry) return { styles: [], unprotectable: false, level: 0, known: false };
    const styles = new Set<HitStyle>();
    let unprotectable = false;
    for (const cfg of entry.configs) {
        const trigger = (m: Map<string, string>) => cfg.trigger.map(t => m.get(t)).find(b => b !== undefined);
        const op = trigger(scripts.op);
        const ap = trigger(scripts.ap);
        // an NPC with no handler hits in melee; with only a ranged/magic `applayer2` handler, that is how it hits
        const handlers = [op, ap].filter((b): b is string => b !== undefined);
        if (handlers.length === 0) {
            styles.add('melee');
            continue;
        }
        for (const body of handlers) {
            const found = signalsOf(body, scripts.bodies);
            for (const s of found) styles.add(s);
            // a handler that only switches mode (`npc_setmode(applayer2)`) is not an attack of its own
            if (found.size === 0 && !/^\s*npc_setmode\(\w+\);?\s*$/.test(body)) unprotectable = true;
        }
    }
    const ordered = ORDER.filter(s => styles.has(s));
    return {
        styles: ordered,
        unprotectable,
        level: lowestLevel(entry.configs),
        known: true,
    };
}

/** The hardest melee hit of any NPC of the display name, or undefined when it has no config or hits another way. */
export function npcMaxHit(name: string): number | undefined {
    const how = npcAttack(name);
    if (!how.known || how.unprotectable || how.styles.some(style => style !== 'melee')) return undefined;
    return Math.max(...npcs!.get(name.trim().toLowerCase())!.configs.map(c => c.meleeMax));
}
