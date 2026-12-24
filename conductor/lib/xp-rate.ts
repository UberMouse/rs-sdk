// The rate the server multiplies XP by, read off a route's first XP drops: the plans and their tick counts take XP_RATE
// (Slayer SLAYER_XP_RATE) for granted, and a public server may be set to another. Judged only from what the state names
// beyond doubt (`readings`); anything else says nothing.
import type { BotWorldState } from '../../sdk/types';
import { SLAYER_XP_RATE, XP_RATE } from '../../wiki/world/model/server';
import { questProgress } from './quests';
import { findSkill } from './util';

export { XP_RATE };

/** Base XP of an item gained one at a time, by its skill (the skills' .dbrow and .struct productexp, in whole XP). */
export const GAINED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
    Woodcutting: {
        Logs: 25,
        'Oak logs': 37.5,
        'Willow logs': 67.5,
        'Maple logs': 100,
        'Yew logs': 175,
        'Magic logs': 250,
    },
    Mining: {
        Clay: 5,
        'Copper ore': 17.5,
        'Tin ore': 17.5,
        'Iron ore': 35,
        'Silver ore': 40,
        Coal: 50,
        'Gold ore': 65,
        'Mithril ore': 80,
        'Adamantite ore': 95,
    },
    Fishing: {
        'Raw shrimps': 10,
        'Raw sardine': 20,
        'Raw herring': 30,
        'Raw trout': 50,
        'Raw salmon': 70,
        'Raw tuna': 80,
        'Raw lobster': 90,
        'Raw swordfish': 100,
    },
};
/** The trees and bushes of the Kharazi Jungle give plain Logs for up to 100 base XP (jungle_tree.rs2:129); any other tree says "some logs". */
const KHARAZI_WOOD = 'You get some wood.';
/** Base Prayer XP of a bone buried (bones.obj bone_exp). */
export const BURIED: Readonly<Record<string, number>> = { Bones: 4.5, 'Big bones': 15, 'Dragon bones': 72 };
/** Base Thieving XP of a pocket picked, as "You pick the <pocket>." names it (pickpocket.dbrow). */
export const POCKETS: Readonly<Record<string, number>> = {
    "man's pocket": 8,
    "woman's pocket": 8,
    "farmer's pocket": 14.5,
    "warrior's pocket": 26,
    "rogue's pocket": 36.5,
    "guard's pocket": 46.8,
    "knight's pocket": 84.3,
    "watchman's pocket": 137.5,
    "paladin's pocket": 151.8,
};
/** Base XP a quest pays the tick it turns done (the quests' `*_quest_complete` queues), by its id in lib/quests.ts. */
export const REWARDS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
    priest: { Prayer: 1125 },
    waterfall: { Attack: 13_750, Strength: 13_750 },
    arena: { Attack: 12_175, Thieving: 2_175 },
};

/** One XP drop whose cause is known. */
export interface Reading {
    skill: string;
    /** What paid it. */
    what: string;
    base: number;
    gained: number;
    /** It comes once and cannot be mistaken: one is enough to call the rate wrong. */
    sure?: true;
}

const xpOf = (s: BotWorldState, skill: string) => findSkill(s, skill)?.experience;
const held = (s: BotWorldState, item: string) =>
    s.inventory.reduce((n, i) => (i.name === item ? n + Math.max(1, i.count) : n), 0);

/** The drops between two states whose cause the states name. Nothing across a missed tick or a login. */
export function readings(a: BotWorldState, b: BotWorldState): Reading[] {
    if (!a.inGame || !b.inGame || b.tick < a.tick || b.tick - a.tick > 1) return [];
    const gain = (skill: string) => {
        const [before, after] = [xpOf(a, skill), xpOf(b, skill)];
        return before === undefined || after === undefined ? 0 : after - before;
    };
    const out: Reading[] = [];
    const add = (skill: string, what: string, base: number, sure?: true) => {
        const gained = gain(skill);
        if (gained > 0) out.push({ skill, what, base, gained, ...(sure && { sure }) });
    };
    for (const [skill, items] of Object.entries(GAINED)) {
        if (gain(skill) <= 0) continue;
        const moved = Object.keys(items).filter(i => held(b, i) !== held(a, i));
        // two kinds in one tick, or more than one of a kind: not one action
        const one = moved.length === 1 && held(b, moved[0]!) - held(a, moved[0]!) === 1;
        if (one && !b.gameMessages.some(m => m.tick > a.tick && m.type === 0 && m.text === KHARAZI_WOOD))
            add(skill, `1 ${moved[0]}`, items[moved[0]!]!);
    }
    const reward = Object.entries(REWARDS).filter(
        ([id]) => questProgress(a, id) === 'started' && questProgress(b, id) === 'done',
    );
    if (reward.length === 1) {
        for (const [skill, base] of Object.entries(reward[0]![1])) add(skill, `the ${reward[0]![0]} quest`, base, true);
        return out;
    }
    if (gain('Prayer') > 0) {
        const buried = Object.keys(BURIED).filter(i => held(b, i) !== held(a, i));
        if (buried.length === 1 && held(a, buried[0]!) - held(b, buried[0]!) === 1)
            add('Prayer', `1 ${buried[0]} buried`, BURIED[buried[0]!]!);
    }
    if (gain('Thieving') > 0) {
        const picked = b.gameMessages.flatMap(m => {
            const pocket = m.tick > a.tick && m.type === 0 && /^You pick the (.+)\.$/.exec(m.text)?.[1];
            return pocket ? [pocket] : [];
        });
        const base = picked.length === 1 ? POCKETS[picked[0]!] : undefined;
        if (base !== undefined) add('Thieving', `a ${picked[0]}`, base);
    }
    if (gain('Slayer') > 0) {
        // 1 XP a hitpoint of the monster killed (slayer_task.rs2)
        const dead = b.nearbyNpcs.filter(n => n.hp === 0 && n.maxHp);
        if (dead.length === 1) add('Slayer', `a ${dead[0]!.name} of ${dead[0]!.maxHp} HP killed`, dead[0]!.maxHp!);
    }
    return out;
}

/** The drop is `base` at `rate`: the client shows whole XP, so a drop reads up to 1 off. */
const pays = (r: Reading, rate: number) => Math.abs(r.gained - r.base * rate) <= 1;
/** Two drops at one rate, whatever it is. */
const alike = (r: Reading, q: Reading) => Math.abs(r.gained / r.base - q.gained / q.base) <= 1 / r.base + 1 / q.base;

/** The drops in a row at one other rate that call it wrong, where a single one could still be something else. */
export const WRONG_DROPS = 3;
/**
 * A Slayer drop within these shares of what is expected proves nothing: half of it goes to a second player on the kill,
 * and a strong monster pays up to a half more (%npc_combat_xp_multiplier).
 */
const SLAYER_SHARES = [0.45, 1.6] as const;

/** One rate being found out: open until a drop is as expected (`right`), or enough are alike and not. */
function judge(rate: number, unclear: (r: Reading) => boolean) {
    let run: Reading[] = [];
    let verdict: 'open' | 'right' | string = 'open';
    return {
        verdict: () => verdict,
        read(r: Reading): void {
            if (verdict !== 'open') return;
            if (pays(r, rate)) return void (verdict = 'right');
            if (unclear(r)) return;
            run = run.length > 0 && alike(r, run[0]!) ? [...run, r] : [r];
            if (!r.sure && run.length < WRONG_DROPS) return;
            verdict =
                `the server pays ${r.skill} XP at about ${Number((r.gained / r.base).toFixed(1))}x and the plans count on ${rate}x: ` +
                `${r.what} gave ${r.gained} XP, not ${Math.floor(r.base * rate)}` +
                `${run.length > 1 ? `, and so for ${run.length} drops` : ''}. --any-xp-rate plays on all the same`;
        },
    };
}

/** RouteDeps.xpRate: what a route asks of it. */
export interface XpRateWatch {
    /** Why the route has to stop, or null: right so far, or not known yet. */
    wrong(): string | null;
}

export function xpRateWatch(): XpRateWatch & { observe(s: BotWorldState): void; settled(): boolean } {
    const general = judge(XP_RATE, () => false);
    const slayer = judge(SLAYER_XP_RATE, r => {
        const share = r.gained / (r.base * SLAYER_XP_RATE);
        return share >= SLAYER_SHARES[0] && share <= SLAYER_SHARES[1];
    });
    let last: BotWorldState | null = null;
    const settled = () => general.verdict() !== 'open' && slayer.verdict() !== 'open';
    return {
        settled,
        observe(s) {
            if (settled()) return;
            if (last) for (const r of readings(last, s)) (r.skill === 'Slayer' ? slayer : general).read(r);
            last = s;
        },
        wrong: () => [general, slayer].map(j => j.verdict()).find(v => v !== 'open' && v !== 'right') ?? null,
    };
}
