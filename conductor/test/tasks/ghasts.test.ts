import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import { dropWatch } from '../../lib/hidden-drops';
import ghasts, { NO_GHAST_GIVE_UP_TICKS, OUTSIDE } from '../../tasks/ghasts';
import { definePlan, phase } from '../../lib/plan';
import travel from '../../tasks/travel';
import { simulate, simulatePlan, logged } from '../simulate';
import { type World, world } from '../world';
import emptyQuiver from '../fixtures/ghast-empty-quiver.json';

type Tile = { x: number; z: number };
interface Ghast extends Tile {
    index: number;
    visible: boolean;
    hp: number;
    /** Faces the bot. */
    attacking?: boolean;
}
interface SwampSpec {
    /** Another player's Bones lie open in view, some way off. */
    othersBones?: boolean;
    /** The HP from this tick on. */
    hurt?: { from: number; hp: number };
    /** Another player is in view from the first tick to the second, some way off; every state goes through the drop guard. */
    stranger?: [number, number];
    /** No ghast before this tick. */
    ghastsFrom?: number;
    /** No arrow stays on the ground. */
    arrowsGone?: boolean;
    at?: Tile;
    charges?: number;
    plants?: number;
    food?: number;
    herbs?: number;
    hp?: number;
    points?: number;
    ghasts?: Ghast[];
    /** Hits a ghast takes to die. */
    swings?: number;
    /** The pouch's use does nothing: the server refuses it with this message. */
    refuse?: string;
    /** The attack does nothing, and the server says this. */
    refuseAttack?: string;
    /** Which uses or attacks (counted from 0) are refused; default all. */
    refused?: (n: number) => boolean;
    /** Every attack on this ghast is refused: it is another player's fight. */
    othersGhast?: number;
    /** What the server says to that: "Someone else is fighting that." unless given. */
    othersSay?: string;
    /** Another player's visible ghast (index 9), beside the bot from when its Steel arrows are gone. */
    othersComes?: boolean;
    /** A drop, a style change, a fill or a walk the server ignores. */
    ignore?: ('drop' | 'style' | 'fill' | 'walk')[];
    /** A level-up dialog opens on this tick and stays until clicked through. */
    levelUpAt?: number;
    /** Cast Bloom grows nothing. */
    barren?: boolean;
    /** No loc is listed. */
    noLocs?: boolean;
    /** The server refuses to wield the bow. */
    noWield?: string;
    /** A bow in the pack with this many arrows in the quiver: the fight shoots them, and they land under the ghast. */
    arrows?: number;
    /** Steel arrows in the pack at the start. */
    packed?: number;
    /** Iron arrows in the pack at the start. */
    iron?: number;
    /** A ghast that shows attacks the bot until one of them is dead, whatever the bot does. */
    fightsBack?: boolean;
    /** Every wield of the arrows is ignored. */
    noRearm?: boolean;
    /** Another player's: a Herb and arrows lying by the bot before it fights anything. */
    litter?: boolean;
    /** Rotten food in the pack. */
    rot?: number;
    /** What each ghast drops: a Herb unless given. */
    drop?: 'Cosmic rune';
}

const HERE = { x: 3460, z: 3382 };
const AREA = { x: 3462, z: 3382, radius: 18 };
const BLOOM = { x: 3406, z: 3390 };
const PARAMS = { area: AREA, bloom: BLOOM, charges: 9 };
const STYLES = [
    { index: 0, name: 'Chop', type: 'Accurate', damageType: 'Slash', trainsSkills: ['Attack'] },
    { index: 1, name: 'Slash', type: 'Aggressive', damageType: 'Slash', trainsSkills: ['Strength'] },
];
const BOW = { id: 861, options: [{ text: 'Wield', opIndex: 2 }] };
const RANGED = { skill: 'Ranged', weapon: 'Magic shortbow', ammo: 'Steel arrow' };
const RANGED_STYLES = [{ index: 1, name: 'Rapid', type: 'Rapid', damageType: 'Ranged', trainsSkills: ['Ranged'] }];
const IRON = { id: 884, options: [{ text: 'Wield', opIndex: 2 }] };
const ARROWS = { id: 886, options: [{ text: 'Wield', opIndex: 2 }] };
const POUCH = { id: 2958, options: [{ text: 'Fill', opIndex: 1 }] };
const EMPTY = { id: 2957, options: [{ text: 'Fill', opIndex: 1 }] };
const SICKLE = { id: 2963, options: [{ text: 'Cast Bloom', opIndex: 3 }] };
const ghast = (index: number, x = HERE.x + 1, z = HERE.z, visible = false): Ghast => ({
    index,
    x,
    z,
    visible,
    hp: 45,
});

// The pouch is one stack; `inv` gives a slot each to names it does not know as stackable.
const addStack = (w: World, n: number) => {
    const s = w.inv('Druid pouch', 1, POUCH).build();
    s.inventory = s.inventory.map(i => (i.id === 2958 ? { ...i, count: n } : i));
    return world(s);
};

/** A scripted swamp that answers the bot's sends: the pouch, the fight, the bloom, the walk, the grotto. */
function swamp(spec: SwampSpec = {}) {
    const sim = {
        at: { ...(spec.at ?? HERE) },
        level: 0,
        charges: spec.charges ?? 5,
        plants: spec.plants ?? 0,
        herbs: spec.herbs ?? 0,
        hp: spec.hp ?? 99,
        food: spec.food ?? 0,
        points: spec.points ?? 40,
        kills: 0,
        cosmics: 0,
        ghasts: (spec.ghasts ?? [ghast(1)]).map(g => ({ ...g })),
        bloomed: [] as Tile[],
        ground: (spec.litter
            ? [
                  { name: 'Herb', x: HERE.x, z: HERE.z + 1, count: 1 },
                  { name: 'Steel arrow', x: HERE.x, z: HERE.z - 1, count: 50 },
              ]
            : []) as (Tile & { name: string; count: number })[],
        quiver: spec.arrows ?? 0,
        /** What the quiver holds. */
        kind: 'Steel arrow',
        iron: spec.iron ?? 0,
        picked: spec.packed ?? 0,
        rot: spec.rot ?? 0,
        bow: false,
        target: null as number | null,
        walk: null as Tile | null,
        style: spec.arrows === undefined ? 0 : 1,
        messages: [] as string[],
        /** The tick each message arrived on: it keeps it, as in the client's buffer. */
        arrived: [] as number[],
        /** Each use of the pouch and each attack: the tick and the ghast. */
        uses: [] as { tick: number; index: number }[],
        attacks: [] as { tick: number; index: number }[],
        /** The tick of each wield of the arrows. */
        wields: [] as number[],
        prayers: new Set<number>(),
        /** Per tick: kills so far and prayers on. */
        history: [] as { kills: number; prayers: number }[],
        dialog: false,
    };
    const guard = dropWatch();
    const stranger = (tick: number) => !!spec.stranger && tick >= spec.stranger[0] && tick <= spec.stranger[1];
    const build = (tick: number): BotWorldState => {
        let w: World = world()
            .tick(tick)
            .player({ at: { ...sim.at, level: sim.level }, hp: sim.hp, maxHp: 99 })
            .skill('Prayer', sim.points, 100_000 + 750 * sim.kills)
            .skill('Strength', 99, 1_000_000 + 4500 * sim.kills)
            .combatStyle(sim.style, spec.arrows === undefined ? STYLES : RANGED_STYLES)
            .inv('Silver sickle(b)', 1, SICKLE)
            .inv('Druid pouch', sim.charges || 1, sim.charges ? POUCH : EMPTY);
        if (sim.charges) w = addStack(w, sim.charges);
        if (sim.food) w = w.inv('Shark', sim.food, { id: 385, options: [{ text: 'Eat', opIndex: 1 }] });
        if (sim.plants) w = w.inv('Mort myre pear', sim.plants, { id: 2974 });
        if (sim.herbs) w = w.inv('Herb', sim.herbs, { id: 199 });
        if (sim.cosmics) w = w.inv('Cosmic rune', sim.cosmics, { id: 564 });
        if (sim.rot) w = w.inv('Rotten food', sim.rot, { id: 2959 });
        for (const g of tick < (spec.ghastsFrom ?? 0) ? [] : sim.ghasts)
            w = w.npc('Ghast', g.x, g.z, {
                id: g.visible ? 1053 : 1052,
                index: g.index,
                options: g.visible ? ['Attack'] : [],
                attacking: g.attacking ?? (spec.fightsBack && g.visible),
                ...(g.hp < 45 && { hp: g.hp, maxHp: 45, healthPercent: (g.hp / 45) * 100 }),
            });
        for (const l of sim.bloomed) w = w.loc('A golden pear bush', l.x, l.z, { options: ['Pick'] });
        if (spec.noLocs) {
            // Nothing to click.
        } else if (sim.level === 0 && sim.at.z > 9000) {
            w = w.loc('Altar of nature', 3441, 9740, { options: ['Pray-at'] });
            w = w.loc('Grotto', 3442, 9734, { options: ['Exit'] });
        } else {
            w = w.loc('Bridge', 3440, 3330, { options: ['Jump'] });
            w = w.loc('Grotto', 3440, 3337, { options: ['Enter'] });
        }
        if (stranger(tick)) w = w.otherPlayer('Stranger', 60, { x: HERE.x + 9, z: HERE.z });
        for (const g of sim.ground)
            w = w.ground(g.name, g.x, g.z, g.count, {
                ...(spec.stranger && { origin: 'own' as const }),
                id: g.name === 'Herb' ? 199 : g.name === 'Cosmic rune' ? 564 : 886,
            });
        if (spec.othersBones) w = w.ground('Bones', HERE.x - 5, HERE.z, 1, { id: 526, origin: 'revealed' });
        if (spec.arrows !== undefined) {
            if (!sim.bow) w = w.inv('Magic shortbow', 1, BOW);
            if (sim.picked) w = w.inv('Steel arrow', sim.picked, ARROWS);
            if (sim.iron) w = w.inv('Iron arrow', sim.iron, IRON);
            const worn = [
                ...(sim.bow ? [{ name: 'Magic shortbow', id: 861 }] : []),
                ...(sim.quiver
                    ? [{ name: sim.kind, id: sim.kind === 'Iron arrow' ? 884 : 886, count: sim.quiver }]
                    : []),
            ];
            w = w.equipment(...worn);
        }
        for (const [i, m] of sim.messages.entries()) w = w.tick((sim.arrived[i] ??= tick)).message(m);
        w = w.tick(tick);
        if (sim.dialog) w = w.dialog({ text: 'Congratulations, you just advanced a Strength level.' });
        const state = w.build();
        // `skill` sets the base level with the current points; the base is what the altar restores to.
        state.skills = state.skills.map(k => (k.name === 'Prayer' ? { ...k, baseLevel: 47 } : k));
        state.prayers = {
            ...state.prayers,
            prayerLevel: 47,
            activePrayers: Array.from({ length: 15 }, (_, i) => sim.prayers.has(i)),
        };
        const c = state.player!.combat;
        state.player!.combat =
            sim.target === null
                ? { ...c, inCombat: false, targetType: 'none', targetIndex: -1 }
                : { ...c, inCombat: true, targetType: 'npc', targetIndex: sim.target };
        if (spec.fightsBack && sim.ghasts.some(g => g.visible))
            state.player!.combat = { ...state.player!.combat, inCombat: true, lastDamageTick: tick - (tick % 4) };
        return spec.stranger ? guard(state) : state;
    };
    const queue: BotAction[] = [];
    let now = 0;
    const refused = (n: number) => spec.refused?.(n) ?? true;
    const ignored = (what: NonNullable<SwampSpec['ignore']>[number]) => !!spec.ignore?.includes(what);
    const apply = (a: BotAction) => {
        if (a.type === 'togglePrayer' && !sim.prayers.delete(a.prayerIndex)) sim.prayers.add(a.prayerIndex);
        if (a.type === 'setCombatStyle' && !ignored('style')) sim.style = a.style;
        if (a.type === 'clickDialogOption') sim.dialog = false;
        if (a.type === 'walkTo' && !ignored('walk')) sim.walk = { x: a.x, z: a.z };
        if (a.type === 'useItemOnNpc') {
            sim.uses.push({ tick: now, index: a.npcIndex });
            if (spec.refuse && refused(sim.uses.length - 1)) return void sim.messages.push(spec.refuse);
            const g = sim.ghasts.find(n => n.index === a.npcIndex);
            if (g) {
                g.visible = true;
                sim.charges--;
            }
        }
        if (a.type === 'interactNpc') {
            sim.attacks.push({ tick: now, index: a.npcIndex });
            if (a.npcIndex === spec.othersGhast) {
                sim.target = null;
                return void sim.messages.push(spec.othersSay ?? 'Someone else is fighting that.');
            }
            if (spec.refuseAttack && refused(sim.attacks.length - 1)) return void sim.messages.push(spec.refuseAttack);
            sim.target = a.npcIndex;
        }
        if (a.type === 'useInventoryItem' && a.reason.startsWith('Cast Bloom')) {
            sim.points = Math.max(0, sim.points - 4);
            sim.bloomed = (spec.barren ? [] : [0, 1, 2]).map(i => ({ x: BLOOM.x + 1, z: BLOOM.z - 1 + i }));
        }
        if (a.type === 'useInventoryItem' && a.reason.startsWith('Fill') && !ignored('fill')) {
            sim.plants -= 3;
            sim.charges += 9;
        }
        if (a.type === 'interactLoc') {
            if (a.reason.startsWith('Pick')) {
                sim.bloomed = sim.bloomed.filter(l => l.x !== a.x || l.z !== a.z);
                sim.plants++;
            }
            if (a.reason.startsWith('Jump')) sim.at = sim.at.z < 3330 ? { x: 3440, z: 3331 } : { x: 3441, z: 3328 };
            if (a.reason.startsWith('Enter')) sim.at = { x: 3442, z: 9734 };
            if (a.reason.startsWith('Pray')) sim.points = 47;
            if (a.reason.startsWith('Exit')) sim.at = { x: 3440, z: 3337 };
        }
        if (a.type === 'useInventoryItem' && a.reason.startsWith('Eat')) {
            sim.food--;
            sim.hp = 99;
        }
        if (a.type === 'useInventoryItem' && a.reason === 'Wield Magic shortbow') {
            if (spec.noWield) sim.messages.push('An attacking Ghast just misses you.', spec.noWield);
            else sim.bow = true;
        }
        if (a.type === 'useInventoryItem' && a.reason === 'Wield Steel arrow') {
            sim.wields.push(now);
            sim.target = null;
            if (!spec.noRearm) {
                sim.quiver += sim.picked;
                sim.picked = 0;
            }
        }
        if (a.type === 'useInventoryItem' && a.reason === 'Wield Iron arrow') {
            [sim.kind, sim.quiver, sim.iron, sim.target] = ['Iron arrow', sim.iron, 0, null];
        }
        if (a.type === 'dropItem' && !ignored('drop')) sim.rot--;
        if (a.type === 'pickupItem') {
            const here = (g: (typeof sim.ground)[number]) => g.x === a.x && g.z === a.z && a.reason.endsWith(g.name);
            for (const g of sim.ground.filter(here))
                if (g.name === 'Herb') sim.herbs++;
                else if (g.name === 'Cosmic rune') sim.cosmics++;
                else sim.picked += g.count;
            sim.ground = sim.ground.filter(g => !here(g));
        }
    };
    const step = () => {
        if (spec.hurt && now === spec.hurt.from) sim.hp = spec.hurt.hp;
        if (spec.arrowsGone) sim.ground = sim.ground.filter(g => g.name !== 'Steel arrow');
        if (spec.othersComes && sim.bow && sim.quiver === 0 && !sim.ghasts.some(g => g.index === 9))
            sim.ghasts.unshift({ ...ghast(9, HERE.x + 1, HERE.z, true), attacking: true });
        const fought = sim.ghasts.find(g => g.index === sim.target);
        if (sim.target !== null && !fought) sim.target = null;
        const shoots = spec.arrows !== undefined;
        if (fought && (!shoots || sim.quiver > 0)) {
            if (shoots) {
                sim.quiver--;
                const pile = sim.ground.find(g => g.name === sim.kind && g.x === fought.x && g.z === fought.z);
                if (pile) pile.count++;
                else sim.ground.push({ name: sim.kind, x: fought.x, z: fought.z, count: 1 });
            }
            fought.hp -= Math.ceil(45 / (spec.swings ?? 3));
            if (fought.hp <= 0) {
                sim.ghasts = sim.ghasts.filter(g => g !== fought);
                sim.ground.push({ name: spec.drop ?? 'Herb', x: fought.x, z: fought.z, count: 1 });
                sim.kills++;
                sim.target = null;
            }
        } else if (fought) {
            // Nothing shot: the server drops the target.
            sim.target = null;
        } else if (shoots && now % 4 === 0) {
            // The ghast's hit turns the bot to face it again (auto-retaliate).
            sim.target = sim.ghasts.find(g => g.visible && g.index !== spec.othersGhast)?.index ?? null;
        }
        for (const a of queue.splice(0)) apply(a);
        for (let i = 0; i < 2 && sim.walk; i++) {
            sim.at = {
                x: sim.at.x + Math.sign(sim.walk.x - sim.at.x),
                z: sim.at.z + Math.sign(sim.walk.z - sim.at.z),
            };
            if (sim.at.x === sim.walk.x && sim.at.z === sim.walk.z) sim.walk = null;
        }
    };
    let registered = false;
    let tick = 0;
    const effect: Effect = s => {
        now = s.tick;
        if (s.tick !== tick) {
            step();
            sim.history.push({ kills: sim.kills, prayers: sim.prayers.size });
            if (s.tick === spec.levelUpAt) sim.dialog = true;
        }
        tick = s.tick;
        return build(s.tick);
    };
    return {
        sim,
        timeline: [build(0)],
        react: (action: BotAction) => {
            queue.push(action);
            if (registered) return undefined;
            registered = true;
            return effect;
        },
    };
}

const run = (spec: SwampSpec, params: object = {}, ticksStop = 60) => {
    const s = swamp(spec);
    return simulate(ghasts, {
        params: { ...PARAMS, leave: false, ...params },
        timeline: s.timeline,
        react: s.react,
        stops: [{ kind: 'ticks', ticks: ticksStop }],
    }).then(r => ({ ...r, sim: s.sim }));
};

// 30 arrows shot from tick 80 on at one ghast, which they do not kill; the drop guard (lib/hidden-drops.ts) sees every state
const lastShots = (stranger: [number, number], over: Partial<SwampSpec> = {}) =>
    run({ arrows: 30, swings: 45, ghastsFrom: 80, stranger, ...over }, { ...RANGED, banking: true }, 400);
const took = (r: Awaited<ReturnType<typeof lastShots>>) => r.sends.filter(s => s === 'take Steel arrow').length;

describe('ghasts: hunting', () => {
    test('shows a ghast with the pouch, kills it, takes its Herb and goes on to the next', async () => {
        const r = await run({ ghasts: [ghast(1), ghast(2, HERE.x + 4)] });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([
            'combat style Slash',
            'use Druid pouch on Ghast',
            'Attack Ghast',
            'take Herb',
            'use Druid pouch on Ghast',
            'Attack Ghast',
            'take Herb',
        ]);
        expect(r.sim.kills).toBe(2);
        expect(r.result.diagnostics).toMatchObject({ kills: 2, reveals: 2, herbs: 2, chargesLeft: 3 });
    });

    test('takes the first Cosmic rune drop and leaves the next while it holds one', async () => {
        const r = await run({ ghasts: [ghast(1), ghast(2, HERE.x + 4)], drop: 'Cosmic rune' });
        expect(r.sim.kills).toBe(2);
        expect(r.sends.filter(s => s === 'take Cosmic rune')).toHaveLength(1);
    });

    test('a ghast already visible is attacked without spending a charge', async () => {
        const r = await run({ ghasts: [ghast(1, HERE.x + 1, HERE.z, true)] }, { loot: false });
        expect(r.sends).toEqual(['combat style Slash', 'Attack Ghast']);
        expect(r.result.diagnostics).toMatchObject({ kills: 1, reveals: 0, chargesLeft: 5 });
    });

    test('flicked boosts go on with the attack and off at the kill', async () => {
        const r = await run({}, { loot: false, prayers: ['Ultimate Strength'] });
        expect(r.sends).toContain('Ultimate Strength on');
        expect(r.sim.history.some(h => h.kills === 0 && h.prayers === 1)).toBe(true);
        // Off while the run goes on after the kill, not only by the cleanup at its end.
        expect(r.sim.history.filter(h => h.kills === 1).slice(3, 20)).toEqual(
            Array.from({ length: 17 }, () => ({ kills: 1, prayers: 0 })),
        );
    });

    test('low HP mid-fight eats and the fight goes on', async () => {
        const r = await run({ hp: 20, food: 1, swings: 6 }, { loot: false }, 30);
        expect(r.sends).toContain('Eat Shark');
        expect(r.sim.kills).toBe(1);
    });

    test('drops the Rotten food a ghast left in the pack', async () => {
        const r = await run({ rot: 2 }, { loot: false }, 30);
        expect(r.sim.rot).toBe(0);
        expect(r.sim.kills).toBe(1);
    });

    test('twelve refused uses of the pouch in a row fail the run', async () => {
        const r = await run({ refuse: "I can't reach that!", ghasts: Array.from({ length: 14 }, (_, i) => ghast(i)) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe("reveal: 12 engagements in a row failed (last: I can't reach that!)");
    });

    test('no ghast in the area for the give-up time fails with no-ghast', async () => {
        const r = await run({ ghasts: [] }, {}, NO_GHAST_GIVE_UP_TICKS + 100);
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('no-ghast');
        expect(r.result.reason).toBe(`wait-ghast: no ghast in the area for ${NO_GHAST_GIVE_UP_TICKS} ticks`);
    });
});

describe('ghasts: one ghast that will not do', () => {
    test.each([
        ['the pouch', { refuse: "I can't reach that!" }],
        ['the attack', { refuseAttack: "I can't reach that!", ghasts: [ghast(1, HERE.x + 1, HERE.z, true)] }],
    ])("a lone ghast that always refuses %s is ended by the engine's refused rail", async (_, spec) => {
        const r = await run(spec, { loot: false }, NO_GHAST_GIVE_UP_TICKS + 100);
        expect(r.result).toMatchObject({ status: 'failed', code: 'refused' });
        expect(r.result.reason).toContain("I can't reach that!");
    });

    test("another player's ghast nearer than a free one stays skipped though it targets a player", async () => {
        const theirs = { ...ghast(1, HERE.x + 1, HERE.z, true), attacking: true };
        const spec = { othersGhast: 1, ghasts: [theirs, ghast(2, HERE.x + 4, HERE.z, true)] };
        const r = await run(spec, { loot: false }, 400);
        expect(r.result.status).toBe('done');
        expect(r.sim.kills).toBe(1);
        expect(r.sim.attacks.slice(0, 2).map(a => a.index)).toEqual([1, 2]);
        const theirTicks = r.sim.attacks.filter(a => a.index === 1).map(a => a.tick);
        expect(theirTicks.length).toBeGreaterThan(12);
        expect(theirTicks.slice(1).every((t, i) => t - theirTicks[i]! >= 20)).toBe(true);
    });
});

describe("ghasts: invisible ones in other players' fights", () => {
    test('are each left alone for a while, and are no failures of the bot', async () => {
        // Several, as with one the step stops applying between two tries, which starts its count again.
        const r = await run(
            {
                refuse: 'Someone else is fighting that.',
                ghasts: Array.from({ length: 14 }, (_, i) => ghast(i)),
            },
            { loot: false },
        );
        expect(r.result.status).toBe('done');
        expect(new Set(r.sim.uses.map(u => u.index)).size).toBe(14);
        for (const { tick, index } of r.sim.uses)
            expect(r.sim.uses.filter(u => u.index === index && Math.abs(u.tick - tick) < 20)).toHaveLength(1);
    });
});

describe('ghasts: setup steps that get nowhere', () => {
    test('Rotten food that will not drop', async () => {
        const r = await run({ rot: 2, ignore: ['drop'] }, {}, 400);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('drop-rot: 12 drops of Rotten food in a row failed (last: ');
    });

    test('a combat style that will not change', async () => {
        const r = await run({ ignore: ['style'] }, {}, 200);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('style: 12 combat style changes in a row failed (last: still not Slash)');
    });

    test('a walk into the swamp that does not move', async () => {
        const r = await run({ at: { x: 3444, z: 3465 }, ignore: ['walk'] }, {}, 2000);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('walk-in: 12 walks into the swamp in a row failed (last: ');
    });

    test('a pouch that does not fill', async () => {
        const r = await run({ plants: 3, ignore: ['fill'] }, {}, 200);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('fill: 12 refill actions in a row failed (last: the pouch did not fill)');
    });

    test('a level-up mid-fight is clicked through and the ghast still dies', async () => {
        const r = await run({ levelUpAt: 4, swings: 8 }, { loot: false }, 40);
        expect(r.sends).toContain('continue dialog');
        expect(r.sim.kills).toBe(1);
    });
});

const many = (n: number, visible = false) =>
    Array.from({ length: n }, (_, i) => ghast(i + 1, HERE.x + 1, HERE.z, visible));
const everyOther = (n: number) => n % 2 === 0;

describe('ghasts: refusals', () => {
    test('"already under attack" backs off a few ticks and uses the pouch on the same ghast again', async () => {
        const r = await run({ refuse: "I'm already under attack!", refused: n => n === 0 }, { loot: false });
        expect(r.sim.uses.map(u => u.index)).toEqual([1, 1]);
        const gap = r.sim.uses[1]!.tick - r.sim.uses[0]!.tick;
        expect(gap).toBeGreaterThanOrEqual(3);
        expect(gap).toBeLessThan(15);
        expect(r.sim.kills).toBe(1);
    });

    test('a ghast attacking the bot is taken again though an attack on it was just refused', async () => {
        const attacking = { ...ghast(1, HERE.x + 1, HERE.z, true), attacking: true };
        const spec = { refuseAttack: "I can't reach that!", refused: (n: number) => n === 0 };
        const r = await run({ ...spec, ghasts: [attacking] }, { loot: false });
        expect(r.sim.attacks[1]!.tick - r.sim.attacks[0]!.tick).toBeLessThan(5);
        expect(r.sim.kills).toBe(1);
    });

    test('a skipped ghast in view is waited out, not a stuck run', async () => {
        const r = await run({ refuse: "I can't reach that!", refused: n => n === 0 }, { loot: false });
        expect(r.result.status).toBe('done');
        expect(r.sim.uses[1]!.tick - r.sim.uses[0]!.tick).toBeGreaterThanOrEqual(20);
        expect(r.sim.kills).toBe(1);
    });

    test('a dead ghast still in view is waited out, not a stuck run', async () => {
        const r = await run({ ghasts: [{ ...ghast(1, HERE.x + 1, HERE.z, true), hp: 0 }] }, {}, 40);
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(['combat style Slash']);
    });

    test('over twelve refused uses of the pouch with reveals between them do not fail the run', async () => {
        const spec = { refuse: "I'm already under attack!", refused: everyOther, ghasts: many(14), charges: 20 };
        const r = await run(spec, { loot: false }, 400);
        expect(r.result.status).toBe('done');
        expect(r.sim.kills).toBe(14);
        expect(r.sim.uses.length).toBe(28);
    });

    test('over twelve refused attacks with fights between them do not fail the run', async () => {
        const spec = { refuseAttack: "I'm already under attack!", refused: everyOther, ghasts: many(14, true) };
        const r = await run(spec, { loot: false }, 400);
        expect(r.result.status).toBe('done');
        expect(r.sim.kills).toBe(14);
        expect(r.sim.attacks.length).toBeGreaterThanOrEqual(28);
    });

    test('twelve refill actions in a row with nothing grown fail the run', async () => {
        const r = await run({ at: BLOOM, charges: 0, ghasts: [], barren: true }, {}, 200);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('refill: 12 refill actions in a row failed (last: nothing bloomed)');
    });

    test('an altar trip with no loc listed lets ticks pass and fails after twelve tries', async () => {
        const r = await run({ at: { x: 3441, z: 3328 }, charges: 0, points: 0, noLocs: true }, {}, 200);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('altar: 12 altar actions in a row failed (last: the grotto trip made no headway)');
        expect(r.sim.history.length).toBeGreaterThanOrEqual(22);
    });

    test('a refused wield fails naming the item and what the game said', async () => {
        const r = await run({ arrows: 100, noWield: 'You need a Ranged level of 50.' }, RANGED, 300);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'wield: 12 attempts to wield Magic shortbow in a row failed (last: You need a Ranged level of 50.)',
        );
    });
});

/** A live fight (2026-12-22): the last worn arrow shot with 407 in the pack, and the ghast's hits kept turning the bot to it. */
async function dryFight(edit: (s: BotWorldState) => BotWorldState = s => s) {
    const [dry, unfaced] = emptyQuiver as unknown as BotWorldState[];
    // Before the fight: nothing attacks, and enough arrows are worn that there is nothing to top up.
    const arrows = unfaced!.inventory.find(i => i.name === 'Steel arrow')!;
    const first: BotWorldState = {
        ...unfaced!,
        tick: 2833,
        equipment: [...unfaced!.equipment, { ...arrows, slot: 13, count: 40 }],
        nearbyNpcs: unfaced!.nearbyNpcs.map(n => ({ ...n, targetIndex: -1, inCombat: false })),
        player: {
            ...unfaced!.player!,
            combat: { ...unfaced!.player!.combat, inCombat: false, lastDamageTick: -1 },
        },
    };
    const flicker = Array.from({ length: 200 }, (_, i) => ({ ...(i % 4 < 2 ? dry! : unfaced!), tick: 2834 + i }));
    const sent: { tick: number; reason: string }[] = [];
    const r = await simulate(ghasts, {
        params: { ...PARAMS, ...RANGED, leave: false, banking: true },
        timeline: [first, ...flicker].map(edit),
        react: (a, st) => {
            sent.push({ tick: st.tick, reason: a.reason });
            if (a.reason !== 'Wield Steel arrow') return undefined;
            return now => {
                const pack = now.inventory.find(i => i.name === 'Steel arrow');
                if (!pack) return now;
                const inventory = now.inventory.filter(i => i !== pack);
                return { ...now, inventory, equipment: [...now.equipment, { ...pack, slot: 13 }] };
            };
        },
        stops: [{ kind: 'ticks', ticks: 40 }],
    });
    return { ...r, sent };
}

describe('ghasts: by bow', () => {
    test('wields the bow, shoots, and takes its own arrows and Herb after the kill', async () => {
        const r = await run({ arrows: 100 }, RANGED);
        expect(r.result.status).toBe('done');
        expect(r.sends.slice(0, 3)).toEqual(['Wield Magic shortbow', 'use Druid pouch on Ghast', 'Attack Ghast']);
        expect(r.sends.slice(3).toSorted()).toEqual(['take Herb', 'take Steel arrow']);
        expect(r.sim.picked).toBe(3);
        expect(r.result.diagnostics).toMatchObject({ kills: 1, herbs: 1 });
    });

    test("never takes a Herb or arrows that lay there before the bot's fight", async () => {
        const r = await run({ arrows: 100, litter: true }, RANGED);
        expect(r.sim.picked).toBe(3);
        expect(r.sim.ground).toEqual([
            { name: 'Herb', x: HERE.x, z: HERE.z + 1, count: 1 },
            { name: 'Steel arrow', x: HERE.x, z: HERE.z - 1, count: 50 },
        ]);
    });

    test('a quiver that runs dry mid-fight is refilled from the pack and the attack sent again, in one tick', async () => {
        const { sent } = await dryFight();
        const at = sent.findIndex(s => s.reason === 'Wield Steel arrow');
        expect(sent[at]!.tick).toBeLessThanOrEqual(2836);
        expect(sent[at + 1]).toEqual({ tick: sent[at]!.tick, reason: 'Attack Ghast' });
        expect(sent.filter(s => s.reason === 'Wield Steel arrow')).toHaveLength(1);
    });

    test('a quiver that runs dry with no arrows in the pack ends the fight at once, out of ammo', async () => {
        const { result, sent } = await dryFight(s => ({
            ...s,
            inventory: s.inventory.filter(i => i.name !== 'Steel arrow'),
            groundItems: [],
        }));
        expect(result).toMatchObject({ status: 'done', code: 'out-of-ammo' });
        expect((result.diagnostics as { ticks: { fight: number } }).ticks.fight).toBeLessThan(5);
        // The rest is the engine's wait for the fight to end, which protects the bot (lib/settle-protect.ts).
        const own = sent.map(s => s.reason).filter(x => x !== 'Protect from Melee on' && !x.endsWith('(retarget)'));
        expect(own).toEqual(['Attack Ghast']);
    });

    test('a dry quiver is refilled mid-fight and the ghast still dies', async () => {
        const r = await run({ arrows: 40, packed: 100, swings: 45 }, RANGED, 120);
        expect(r.sends.slice(0, 5)).toEqual([
            'Wield Magic shortbow',
            'use Druid pouch on Ghast',
            'Attack Ghast',
            'Wield Steel arrow',
            'Attack Ghast',
        ]);
        expect(r.sim.wields).toEqual([r.sim.attacks[1]!.tick]);
        expect(r.sim.kills).toBe(1);
    });

    test('a wield the server ignores in a fight fails the run', async () => {
        const r = await run({ arrows: 40, packed: 100, swings: 45, noRearm: true }, RANGED, 400);
        expect(r.result.reason).toMatch(/^fight: 12 attempts to wield Steel arrow in a row failed/);
        expect(r.sim.attacks[0]!.tick).toBeLessThan(r.sim.wields[0]!);
        expect(r.sim.wields).toHaveLength(12);
    });

    test('few arrows worn are topped up from the pack before the next ghast', async () => {
        const r = await run({ arrows: 5, packed: 100 }, RANGED);
        expect(r.sends.slice(0, 3)).toEqual(['Wield Magic shortbow', 'Wield Steel arrow', 'use Druid pouch on Ghast']);
        expect(r.sends.filter(s => s === 'Wield Steel arrow')).toHaveLength(1);
    });

    test('with no arrows left it fails out-of-ammo, and with banking hands over', async () => {
        const spent = await run({ arrows: 0 }, RANGED);
        expect(spent.result).toMatchObject({ status: 'failed', code: 'out-of-ammo' });
        expect(spent.result.reason).toBe('out-of-ammo: no Steel arrow left');
        const banking = await run({ arrows: 0 }, { ...RANGED, banking: true });
        expect(banking.result).toMatchObject({ status: 'done', code: 'out-of-ammo' });
        expect(banking.result.reason).toBe('out-of-ammo: no Steel arrow left');
    });

    test('its last arrows held back after a stranger was in view for one tick: it waits and shoots them again', async () => {
        const r = await lastShots([15, 15]);
        expect(took(r)).toBeGreaterThan(0);
        expect(r.sim.kills).toBe(1);
    });

    test('a stranger who left before the first shot: it waits out the hold, about 105 ticks from when the stranger was last seen', async () => {
        const r = await lastShots([10, 70]);
        expect(took(r)).toBeGreaterThan(0);
        expect(r.sim.kills).toBe(1);
    });

    test('a stranger who stays: nothing is waited for, and it hands over', async () => {
        const r = await lastShots([15, 10_000]);
        expect(took(r)).toBe(0);
        expect(r.result).toMatchObject({ status: 'done', code: 'out-of-ammo' });
        expect(r.sim.history.length).toBeLessThan(140);
    });

    test("another player's Bones in view keep the hold up: it gives up after 110 ticks", async () => {
        const r = await lastShots([10, 70], { othersBones: true });
        expect(took(r)).toBe(0);
        expect(r.result).toMatchObject({ status: 'done', code: 'out-of-ammo' });
        // dry at about 110
        expect(r.sim.history.length).toBeGreaterThan(200);
        expect(r.sim.history.length).toBeLessThan(240);
    });

    test('low on HP with no food it does not wait for them', async () => {
        const r = await lastShots([10, 70], { hurt: { from: 130, hp: 50 } });
        expect(took(r)).toBe(0);
        expect(r.result).toMatchObject({ status: 'done', code: 'out-of-food' });
        expect(r.sim.history.length).toBeLessThan(150);
    });

    test('arrows that are gone, or too few to wait for: it hands over at once', async () => {
        for (const over of [{ arrowsGone: true }, { arrows: 12 }]) {
            const r = await lastShots([10, 70], over);
            expect(took(r)).toBe(0);
            expect(r.result).toMatchObject({ status: 'done', code: 'out-of-ammo' });
            expect(r.sim.history.length).toBeLessThan(140);
        }
    });
});

const hunt = (name: string, ammo: string) =>
    phase(
        ghasts,
        { ...PARAMS, ...RANGED, skill: 'Ranged', ammo, leave: false, banking: true },
        { name, when: v => v.held(ammo) > 0, onFail: 'retry', maxFails: 3 },
    );

describe('ghasts: the last arrow shot with the ghast still on the bot, in a plan', () => {
    const NOT_DEAD = { arrows: 40, swings: 60, fightsBack: true, arrowsGone: true, food: 5 };
    const away = phase(travel, { to: { x: HERE.x, z: HERE.z + 30 }, flee: true }, { name: 'away' });
    const played = async (spec: SwampSpec) => {
        const s = swamp({ ...NOT_DEAD, ...spec });
        const plan = definePlan({
            name: 'test-dry-hunt',
            phases: [hunt('steel', 'Steel arrow'), hunt('iron', 'Iron arrow'), away],
            until: v => v.runs('away') > 0 || v.state.tick > 260,
        });
        const { runs } = await simulatePlan(plan, { timeline: s.timeline, react: s.react });
        return { runs, sim: s.sim };
    };

    test('with another kind in the pack the next hunt wields it and kills the same ghast, with no wait', async () => {
        const { runs, sim } = await played({ iron: 100 });
        expect(runs[0]).toMatchObject({ phase: 'steel', result: { status: 'done', code: 'out-of-ammo' } });
        expect(runs[0]!.result.reason).toBe('out-of-ammo: no Steel arrow left');
        expect(runs[1]!.phase).toBe('iron');
        expect(runs[1]!.result.code).not.toBe('under-attack');
        expect(sim.kills).toBe(1);
        // one reveal: it is the ghast it left, not a new one
        expect(sim.uses).toHaveLength(1);
    });

    test("another player's visible ghast nearer than its own is clicked once, then its own is killed", async () => {
        const { runs, sim } = await played({
            iron: 100,
            ghasts: [ghast(1, HERE.x + 3, HERE.z)],
            othersComes: true,
            othersGhast: 9,
            othersSay: "I'm already under attack!",
        });
        expect(runs[1]).toMatchObject({ phase: 'iron' });
        expect(sim.attacks.map(a => a.index).slice(0, 3)).toEqual([1, 9, 1]);
        expect(sim.kills).toBe(1);
    });

    test('with no other kind the bot leaves at once', async () => {
        const { runs } = await played({});
        expect(runs.map(r => r.phase)).toEqual(['steel', 'away']);
        expect(runs[0]!.result.reason).toBe('out-of-ammo: no Steel arrow left');
    });
});

const fighting = (w: World) => w.player({ at: HERE, inCombat: true, lastDamageTick: 0 }).tick(1);
const starts = (w: World) => ghasts.startInCombat!({} as never, w.build());
const foe = (name: string, id: number) => (w: World) => w.npcBeside(name, { id, attacking: true });

describe('ghasts: starting in a fight', () => {
    test('only ghasts on the bot, in the swamp', () => {
        const on = foe('Ghast', 1053)(fighting(world()));
        expect(starts(on)).toBe(true);
        expect(starts(foe('Mort Myre snail', 1227)(on))).toBe(false);
        expect(starts(on.player({ at: { x: 3500, z: 3480 } }))).toBe(false);
    });
});

describe('ghasts: charges and prayer', () => {
    test('an empty pouch is refilled from the bloom tile before hunting', async () => {
        const r = await run({ at: BLOOM, charges: 0, ghasts: [] }, {}, 20);
        expect(r.sends.slice(1, 6)).toEqual([
            'Cast Bloom Silver sickle(b)',
            'Pick A golden pear bush',
            'Pick A golden pear bush',
            'Pick A golden pear bush',
            'Fill Druid pouch',
        ]);
        expect(r.sim.charges).toBe(9);
    });

    test('no prayer points and no altar fails the refill with no-prayer', async () => {
        const r = await run({ at: BLOOM, charges: 0, points: 0 }, { altar: false });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('no-prayer');
        expect(r.result.reason).toBe('refill: no prayer points left to cast Bloom');
    });

    test('short of points, the bot jumps to the island, prays at the grotto altar and jumps back', async () => {
        const r = await run({ at: { x: 3441, z: 3328 }, charges: 0, points: 0, ghasts: [] }, {}, 60);
        expect(r.sends.slice(1, 6)).toEqual([
            'Jump Bridge',
            'Enter Grotto',
            'Pray-at Altar of nature',
            'Exit Grotto',
            'Jump Bridge',
        ]);
        expect(r.result.diagnostics).toMatchObject({ recharges: 1 });
        expect(r.sim.points).toBeGreaterThan(30);
    });
});

describe('ghasts: the ends of a run', () => {
    test("a pack with no room for a refill's plants ends pack-full, handing over with banking", async () => {
        const spec = { at: BLOOM, charges: 0, food: 26, ghasts: [] };
        const alone = await run(spec, {}, 20);
        expect(alone.result).toMatchObject({ status: 'failed', code: 'pack-full' });
        expect(alone.result.reason).toBe('refill: no room in the pack for the 3 plants of a refill');
        const banking = await run(spec, { banking: true, leave: true }, 20);
        expect(banking.result).toMatchObject({ status: 'done', code: 'pack-full' });
        expect(banking.sim.at).toEqual(BLOOM);
    });

    test('with banking, a pack full of Herbs ends done and stays in the swamp', async () => {
        const r = await run({ herbs: 22 }, { banking: true, leave: true });
        expect(r.result).toMatchObject({ status: 'done', code: 'herbs-full' });
        expect(r.sim.at).toEqual(HERE);
    });

    test('low on HP with no food, the run ends out-of-food and walks out', async () => {
        const r = await run({ hp: 50, ghasts: [] }, { leave: true }, 90);
        expect(r.result).toMatchObject({ status: 'done', code: 'out-of-food' });
        expect(r.result.reason).toBe('out-of-food: hp 50 with no food');
        expect(r.sim.at.z).toBeGreaterThan(3457);
    });

    test('a stopped run walks out of the swamp', async () => {
        const r = await run({ ghasts: [] }, { leave: true }, 10);
        expect(r.result.status).toBe('done');
        expect(r.sim.at.z).toBeGreaterThan(3457);
        expect(Math.abs(r.sim.at.x - OUTSIDE.x)).toBeLessThanOrEqual(2);
    });

    test('a run stopped in the grotto leaves it and the island first', async () => {
        const r = await run({ at: { x: 3442, z: 9734 }, points: 47, ghasts: [] }, { leave: true }, 1);
        expect(r.sends).toContain('Exit Grotto');
        expect(r.sends).toContain('Jump Bridge');
        expect(r.sim.at.z).toBeGreaterThan(3457);
    });

    test.each([
        ['the grotto', { x: 3442, z: 9734 }, ['Exit Grotto', 'Jump Bridge']],
        ['the island', { x: 3440, z: 3332 }, ['Jump Bridge']],
    ])('a run started in %s with prayer full gets off it and hunts', async (_, at, way) => {
        const r = await run({ at, points: 47, ghasts: [] }, {}, 60);
        expect(r.sends.slice(1, 1 + way.length)).toEqual(way);
        expect(r.sim.at.z).toBe(AREA.z);
        expect(Math.abs(r.sim.at.x - AREA.x)).toBeLessThanOrEqual(4);
    });

    test('a bot outside the swamp walks in first', async () => {
        const r = await run({ at: { x: 3444, z: 3465 }, ghasts: [] }, {}, 80);
        expect(r.steps[1]).toBe('walk-in');
        expect(r.sim.at.z).toBeLessThanOrEqual(3387);
        expect(logged(r)).toEqual([]);
    });
});

const refusal = async (w: World, params: object = {}) =>
    (await simulate(ghasts, { params: { ...PARAMS, ...params }, timeline: w.series(1) })).result.reason;

describe('ghasts: preflight', () => {
    const kit = world().inv('Silver sickle(b)', 1, SICKLE).inv('Druid pouch', 1, EMPTY).skill('Prayer', 20);

    test('refuses without the sickle or the pouch', async () => {
        expect(await refusal(world())).toBe('preflight: no Silver sickle(b) in the inventory');
        expect(await refusal(world().inv('Silver sickle(b)', 1, SICKLE))).toBe(
            'preflight: no Druid pouch in the inventory',
        );
    });

    test('refuses Ranged with no bow or arrows named, and a weapon the bot does not have', async () => {
        expect(await refusal(kit, { skill: 'Ranged' })).toBe('preflight: Ranged needs `weapon` (a bow) and `ammo`');
        expect(await refusal(kit, { weapon: 'Dragon longsword' })).toBe(
            'preflight: no Dragon longsword worn or in the inventory',
        );
    });

    test('refuses a prayer the bot cannot use and prayers that switch each other off', async () => {
        expect(await refusal(kit, { prayers: ['Ultimate Strength'] })).toBe(
            'preflight: Ultimate Strength needs Prayer 31, the bot has 20',
        );
        expect(await refusal(kit, { prayers: ['Burst of Strength', 'Superhuman Strength'] })).toContain(
            'switch each other off',
        );
    });
});
