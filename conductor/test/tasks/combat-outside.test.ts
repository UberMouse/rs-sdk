// combat with an attacker that can only be hit from outside the area: the Thrower Troll of c6fresh3's slayer-99 (2026-12-23,
// tick 149,184 on), which stood at (2868,3593) while the bot walked between it and its area for 38,000 ticks.
import { describe, expect, test } from 'bun:test';
import type { ActionResult, BotAction, BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { chebyshev } from '../../lib/util';
import combat from '../../tasks/combat';
import { lookOutside, noteOutside, OUTSIDE_STALL_TICKS, withoutGivenUp } from '../../tasks/combat/outside';
import type { Ctx } from '../../tasks/combat/params';
import { simulate } from '../simulate';
import { world, type World } from '../world';

const AREA = { x: 2872, z: 3584, radius: 6 };
/** Where the walk back ended in the recording. */
const HOME = { x: 2872, z: 3586 };
const THROWER = 6848;
const SECOND = 6834;
const TROLL = 6858;
const BUSY = "I'm already under attack!";

interface Troll {
    index: number;
    name: 'Mountain Troll' | 'Thrower Troll';
    x: number;
    z: number;
    hp: number;
    /** It is on the bot from this tick on (a rock every 7 ticks); single-way combat then refuses the bot every other. */
    from?: number;
    /** It faces the bot, but another one's hits lock it out of the fight. */
    faces?: true;
    reachable?: false;
    /** Its level (default 67). */
    level?: number;
    /** The bot's swings do no damage and give no XP. */
    tough?: true;
    /** The tick it comes into the bot's view at (default: there from the start). */
    comes?: number;
    /** The tick it is gone from the bot's view at. */
    gone?: number;
    /** Back this many ticks after its death, on a player the client does not list. */
    respawn?: number;
    /** How far it follows the bot from its spawn, and hits from (default: stands still and hits from anywhere). */
    follows?: { tiles: number; reach: number };
}

/** The server's rules in small (player_combat.rs2, death_troll_thrower.rs2): trolls stand still, the bot runs 2 tiles a tick and swings every 4. */
class TrollDriver extends TimelineDriver {
    readonly swings: { tick: number; index: number }[] = [];
    readonly walksBack: number[] = [];
    readonly hits: number[] = [];
    private hurt: Troll | null = null;
    private readonly died = new Map<number, number>();
    private readonly anothers = new Set<number>();
    private readonly spawns: Map<number, { x: number; z: number }>;
    /** Ticks it stood more than 2 tiles outside its area. */
    ticksOut = 0;
    private at: { x: number; z: number };
    private target: number | null = null;
    private walk: { x: number; z: number } | null = null;
    private ready = 0;
    private xp = 0;
    private lastHit = -1;
    private hitter: number | null = null;
    private said: { tick: number; text: string }[] = [];
    private inbox: BotAction[] = [];
    private shown: BotWorldState;
    private coming: Promise<BotWorldState> | null = null;

    constructor(
        private readonly trolls: Troll[],
        private readonly base: World,
        private readonly more: (w: World) => World = w => w,
        at = HOME,
    ) {
        super([base.build()]);
        this.at = at;
        this.spawns = new Map(trolls.map(f => [f.index, { x: f.x, z: f.z }]));
        this.shown = this.show(0);
    }

    override state() {
        return this.shown;
    }
    override get ticksElapsed() {
        return this.shown.tick;
    }
    override now() {
        return this.shown.tick * 400;
    }
    override nextTick() {
        this.coming ??= Promise.resolve().then(() => {
            this.coming = null;
            return (this.shown = this.step(this.shown.tick + 1));
        });
        return this.coming;
    }
    override async send(action: BotAction): Promise<ActionResult> {
        this.commands.push({ type: 'send', action });
        this.inbox.push(action);
        return { success: true, message: 'ok' };
    }

    /** The damage of the last swing shows a tick after its XP, as in every kill recorded (596 of 596, 2026-12-24). */
    private land(t: number) {
        const foe = this.hurt;
        this.hurt = null;
        if (!foe || foe.hp <= 0) return;
        foe.hp -= 1;
        if (foe.hp > 0) return;
        if (this.target === foe.index) this.target = null;
        this.died.set(foe.index, t);
    }

    private step(t: number): BotWorldState {
        this.land(t);
        for (const a of this.inbox.splice(0)) {
            if (a.type === 'interactNpc') [this.target, this.walk] = [a.npcIndex, null];
            if (a.type === 'walkTo') {
                [this.target, this.walk] = [null, { x: a.x, z: a.z }];
                if (chebyshev(a, AREA) < 3) this.walksBack.push(t);
            }
        }
        for (const f of this.trolls) {
            if (t === f.gone) f.hp = 0;
            if (f.respawn && f.hp <= 0 && t === this.died.get(f.index)! + f.respawn) {
                [f.hp, f.from, f.faces] = [5, undefined, true];
                this.anothers.add(f.index);
            }
            if (f.hp <= 0 || f.from === undefined || t < f.from || (t - f.from) % 7 !== 0) continue;
            if (f.follows && !this.inReach(f, f.follows)) continue;
            [this.lastHit, this.hitter] = [t, f.index];
            this.hits.push(t);
        }
        let arrived = false;
        const foe = this.trolls.find(f => f.index === this.target && f.hp > 0);
        if (foe) {
            const far = chebyshev(this.at, foe) > 1;
            this.run(foe, 1);
            arrived = far && chebyshev(this.at, foe) <= 1;
            if (!far) this.hit(foe, t);
        } else if (this.walk) this.run(this.walk, 0);
        if (Math.hypot(this.at.x - AREA.x, this.at.z - AREA.z) > AREA.radius + 2) this.ticksOut++;
        return this.show(t, arrived);
    }

    private inReach(f: Troll, { tiles, reach }: { tiles: number; reach: number }) {
        const spawn = this.spawns.get(f.index)!;
        for (let i = 0; i < 2 && chebyshev(f, this.at) > reach; i++) {
            const to = { x: f.x + Math.sign(this.at.x - f.x), z: f.z + Math.sign(this.at.z - f.z) };
            if (chebyshev(to, spawn) <= tiles) Object.assign(f, to);
        }
        return chebyshev(f, this.at) <= reach;
    }

    private hit(foe: Troll, t: number) {
        if (this.anothers.has(foe.index)) {
            this.said.push({ tick: t, text: 'Someone else is fighting that.' });
            this.target = null;
        } else if (this.lastHit >= 0 && t - this.lastHit < 8 && this.hitter !== foe.index) {
            this.said.push({ tick: t, text: BUSY });
            this.target = null;
        } else if (t >= this.ready) {
            this.swings.push({ tick: t, index: foe.index });
            this.ready = t + 4;
            if (foe.tough) return;
            this.xp += 40;
            this.hurt = foe;
        }
    }

    private run(to: { x: number; z: number }, within: number) {
        for (let i = 0; i < 2 && chebyshev(this.at, to) > within; i++)
            this.at = { x: this.at.x + Math.sign(to.x - this.at.x), z: this.at.z + Math.sign(to.z - this.at.z) };
    }

    /** `arrived`: the client shows no target on the tick the bot comes to it, as recorded. */
    private show(t: number, arrived = false): BotWorldState {
        let w = this.base
            .tick(t)
            .player({ at: this.at, inCombat: true, lastDamageTick: this.lastHit })
            .skill('Attack', 80, this.xp);
        for (const f of this.trolls) {
            if (f.hp <= 0 || (f.comes ?? 0) > t) continue;
            const attacking = f.faces === true || (f.from !== undefined && t >= f.from);
            w = w.npc(f.name, f.x, f.z, {
                index: f.index,
                options: ['Attack'],
                combatLevel: f.level ?? 67,
                attacking,
                inCombat: attacking,
                ...(f.reachable === false && { reachable: false }),
            });
        }
        w = this.more(w).fighting(arrived ? false : (this.target ?? false));
        const s = w.build();
        const said = this.said.map(m => ({ type: 0, sender: '', fromSelf: false, ...m }));
        return {
            ...s,
            player: s.player && {
                ...s.player,
                combat: { ...s.player.combat, inCombat: true, lastDamageTick: this.lastHit },
            },
            gameMessages: [...s.gameMessages, ...said],
        };
    }
}

const start = world()
    .player({ at: HOME, combatLevel: 125, hp: 60, maxHp: 99 })
    .skill('Attack', 80, 0)
    .combatStyle(0)
    .inv('Shark', 5, { id: 385, options: [{ text: 'Eat', opIndex: 1 }] });
const thrower = (more: Partial<Troll> = {}): Troll => ({
    index: THROWER,
    name: 'Thrower Troll',
    x: 2868,
    z: 3593,
    hp: 5,
    from: 1,
    ...more,
});
const mountain = (more: Partial<Troll> = {}): Troll => ({
    index: TROLL,
    name: 'Mountain Troll',
    x: 2873,
    z: 3585,
    hp: 30,
    level: 69,
    ...more,
});

/** Codex's scene: a reachable thrower that throws on while every swing misses. */
const alone = (more: Partial<Troll> = {}) => thrower({ tough: true, ...more });

async function run(
    trolls: Troll[],
    {
        ticks = 200,
        params = {},
        more,
        at,
    }: { ticks?: number; params?: object; more?: (w: World) => World; at?: typeof HOME } = {},
) {
    const driver = new TrollDriver(trolls, start, more, at);
    const r = await simulate(combat, {
        params: {
            target: 'Mountain Troll',
            area: AREA,
            maxLevelGap: 60,
            food: ['Shark'],
            eatBelow: 0.2,
            fightBack: true,
            ...params,
        },
        driver,
        stops: [{ kind: 'ticks', ticks }],
    });
    const hit = (index: number) => driver.swings.filter(s => s.index === index);
    return { ...r, driver, hit };
}

/** A look at the bot with one thrower on it, at this fight XP. */
const lookAt = (tick: number, xp: number, index: number, hp = 9) =>
    world()
        .tick(tick)
        .player({ at: HOME })
        .skill('Attack', 80, xp)
        .npc('Thrower Troll', 2868, 3593, { index, options: ['Attack'], attacking: true, hp, maxHp: 95 })
        .build();

describe('combat: an attacker that can only be hit from outside the area', () => {
    test('the recorded trap: the thrower is killed out there, then the Mountain Trolls are fought', async () => {
        const { driver, hit } = await run([thrower(), mountain()]);
        expect(hit(THROWER)).toHaveLength(5);
        // One walk back, after the kill.
        expect(driver.walksBack).toHaveLength(1);
        expect(hit(TROLL)[0]!.tick).toBeLessThan(45);
    });

    // The Slayer Tower's Bloodvelds (lib/slayer/spots.ts: no `fightBack`, no Nose peg): an aberrant specter follows 7 tiles from its
    // spawn and its goo reaches 8, so a bot back in its area is out of it. Beside it the bot is hit until the fish are gone.
    test("where the spot does not ask for it the bot walks back in, out of a specter's reach", async () => {
        const specter = thrower({ x: 2872, z: 3603, tough: true, hp: 90, follows: { tiles: 7, reach: 8 } });
        const { driver, hit } = await run([specter, mountain({ x: 2872, z: 3588 }), mountain({ index: 7, hp: 60 })], {
            params: { fightBack: false },
            at: { x: 2872, z: 3590 },
            ticks: 300,
        });
        expect(driver.hits.length).toBeLessThanOrEqual(6);
        expect(driver.ticksOut).toBeLessThan(30);
        expect(hit(TROLL).length + hit(7).length).toBeGreaterThan(40);
    });

    test('a spell, a bow and a wilderness spot keep to the walk back: only a melee bot told to fight back goes out to stay', () => {
        const s = world()
            .player({ at: HOME })
            .npc('Thrower Troll', 2868, 3593, { index: THROWER, options: ['Attack'], attacking: true })
            .build();
        const noted = (params: object) => {
            const ctx = {
                params: {
                    targetRange: 'area',
                    area: AREA,
                    fightBack: true,
                    wilderness: false,
                    skill: 'Attack',
                    ...params,
                },
                memory: { outside: null },
            } as unknown as Ctx;
            noteOutside(ctx, s, s.nearbyNpcs[0]!, true);
            return ctx.memory.outside !== null;
        };
        expect(noted({})).toBe(true);
        for (const p of [
            { fightBack: false },
            { skill: 'Magic', spell: 'Fire Bolt' },
            { skill: 'Ranged' },
            { ammo: 'Iron arrow' },
            { wilderness: true },
            { targetRange: 'visible' },
        ])
            expect(noted(p), JSON.stringify(p)).toBe(false);
    });

    test('a second thrower that faces the bot, and then takes over: both are killed, one after the other', async () => {
        const second = thrower({ index: SECOND, x: 2864, z: 3595, from: 40 });
        const { driver, hit } = await run([thrower(), second, mountain()]);
        expect(hit(THROWER)).toHaveLength(5);
        expect(hit(SECOND)).toHaveLength(5);
        expect(driver.walksBack.length).toBeLessThanOrEqual(2);
        expect(hit(TROLL).length).toBeGreaterThan(5);
    });

    test('of two that face the bot, the nearer not the one that hits: the other is found without a walk back and forth', async () => {
        const { driver, hit } = await run([
            thrower({ from: undefined, faces: true }),
            thrower({ index: SECOND, x: 2864, z: 3595 }),
            mountain(),
        ]);
        expect(hit(SECOND)).toHaveLength(5);
        expect(driver.walksBack.length).toBeLessThanOrEqual(3);
        expect(hit(TROLL).length).toBeGreaterThan(0);
    });

    test("another player beside the bot changes nothing; a thrower on that player is that player's", async () => {
        const beside = await run([thrower(), mountain()], { more: w => w.otherPlayer('Bob', 2) });
        expect(beside.hit(THROWER)).toHaveLength(5);
        expect(beside.driver.walksBack).toHaveLength(1);
        const his = await run([thrower({ from: undefined }), mountain()], {
            more: w => w.otherPlayer('Bob', 2, { x: 2869, z: 3592 }),
        });
        expect(his.hit(THROWER)).toEqual([]);
        expect(his.driver.walksBack).toEqual([]);
        expect(his.hit(TROLL).length).toBeGreaterThan(5);
    });

    test('one that cannot be reached is not gone for: the refused run ends, with no walk back and forth', async () => {
        const { result, driver, hit } = await run([thrower({ reachable: false }), mountain()], { ticks: 900 });
        expect(result.reason).toContain(BUSY);
        expect(hit(THROWER)).toEqual([]);
        expect(driver.walksBack).toEqual([]);
        expect(driver.state().tick).toBeLessThan(60);
    });

    test('one above the level limit is not gone for either', async () => {
        const { result, driver } = await run([thrower({ level: 246 }), mountain()], { ticks: 900 });
        expect(result.status).toBe('failed');
        expect(driver.walksBack).toEqual([]);
    });

    test('one out there that is hit with no XP is given up; refused at home for it, the run ends on `losing-fight`', async () => {
        const { result, driver } = await run([thrower({ tough: true }), mountain()], { ticks: 900 });
        expect(result.reason).toContain(BUSY);
        expect(result.code).toBe('losing-fight');
        expect(driver.state().tick).toBeLessThan(2 * OUTSIDE_STALL_TICKS);
        expect(driver.walksBack).toHaveLength(1);
    });

    describe('nobody else to fight and no XP out there', () => {
        /** Two trips of 100 ticks with 100 between them, and the way out and back. */
        const END = 3 * OUTSIDE_STALL_TICKS + 30;

        test('the second trip in a row ends the run on `losing-fight`', async () => {
            const { result, driver } = await run([alone()], { ticks: 900 });
            expect(result.code).toBe('losing-fight');
            expect(driver.state().tick).toBeGreaterThan(3 * OUTSIDE_STALL_TICKS);
            expect(driver.state().tick).toBeLessThan(END);
            expect(driver.walksBack).toHaveLength(1);
        });

        test('Prayer XP does not start the clock again', async () => {
            const { result, driver } = await run([alone()], {
                ticks: 900,
                more: w => w.skill('Prayer', 60, 5 * w.build().tick),
            });
            expect(result.code).toBe('losing-fight');
            expect(driver.state().tick).toBeLessThan(END);
        });

        test('two that take turns count as one', async () => {
            const { result, driver } = await run(
                [alone({ gone: 150 }), alone({ index: SECOND, x: 2866, z: 3594, from: 153 })],
                { ticks: 900 },
            );
            expect(result.code).toBe('losing-fight');
            expect(driver.state().tick).toBeLessThan(END);
        });

        test('gone before the second trip is over: the run does not end for an attacker that is not there', async () => {
            const { result, driver } = await run([alone({ gone: 225 })], { ticks: 900 });
            expect(result.code).not.toBe('losing-fight');
            expect(driver.state().tick).toBeGreaterThan(END);
        });

        test('out of view for a moment as the second trip runs out: its clock is kept', async () => {
            const back = alone({ index: SECOND, comes: 312, from: 312 });
            const { result, driver } = await run([alone({ gone: 295 }), back], { ticks: 900 });
            expect(result.code).toBe('losing-fight');
            expect(driver.state().tick).toBeLessThan(END);
        });

        test('XP of the fight between two trips: the count starts again', async () => {
            const { result, driver } = await run([alone()], {
                ticks: 900,
                more: w => w.skill('Hitpoints', 80, w.build().tick >= 150 ? 10 : 0),
            });
            expect(result.code).toBe('losing-fight');
            expect(driver.state().tick).toBeGreaterThan(END);
        });
    });

    test('one killed, then a lull: a fresh one is gone for at once', async () => {
        const late = { comes: 160, from: 160 };
        const trolls = [thrower(), thrower({ index: SECOND, ...late }), mountain({ comes: 160 })];
        const { driver, hit } = await run(trolls, { ticks: 400, params: { respawnWaitTicks: 200 } });
        expect(hit(SECOND)).toHaveLength(5);
        expect(hit(SECOND)[0]!.tick).toBeLessThan(180);
        expect(hit(TROLL)).toHaveLength(30);
        expect(driver.walksBack).toHaveLength(2);
    });

    test("a look on the tick between the kill's XP and the death leaves nothing given up", () => {
        const ctx = {
            params: { targetRange: 'area', area: AREA, fightBack: true, wilderness: false, skill: 'Attack' },
            memory: { outside: null },
        } as unknown as Ctx;
        const first = lookAt(1, 0, THROWER);
        noteOutside(ctx, first, first.nearbyNpcs[0]!, true);
        lookOutside(ctx, lookAt(20, 40, THROWER));
        lookOutside(ctx, lookAt(21, 40, THROWER, 0));
        const fresh = lookAt(160, 40, SECOND);
        expect(withoutGivenUp(ctx, fresh).nearbyNpcs).toHaveLength(1);
        noteOutside(ctx, fresh, fresh.nearbyNpcs[0]!, true);
        expect(ctx.memory.outside).toMatchObject({ index: SECOND, tick: 160, fruitless: 0 });
    });

    test('killed, it is forgotten: back on a player the client does not list, it is not gone for again', async () => {
        const trolls = [1, 2, 3, 4].map(index => mountain({ index }));
        const { driver, hit } = await run([thrower({ respawn: 30 }), ...trolls], {
            ticks: 600,
            more: w => w.otherPlayer('Bob', 2, { x: 2874, z: 3582 }),
        });
        expect(hit(THROWER)).toHaveLength(5);
        expect(driver.walksBack).toHaveLength(1);
        for (const { index } of trolls) expect(hit(index)).toHaveLength(30);
    });

    test('food gone out there: the run ends at the no-food limit, with no way back and forth', async () => {
        const { result, driver } = await run([thrower({ tough: true, hp: 60 }), mountain()], {
            ticks: 900,
            params: { food: ['Lobster'] },
        });
        expect(result.status).toBe('failed');
        expect(driver.walksBack.length).toBeLessThanOrEqual(1);
    });

    test('a target that attacks from outside is fought out there too', async () => {
        const { driver, hit } = await run([mountain({ x: 2868, z: 3593, hp: 5, from: 1 }), mountain({ index: 7 })]);
        expect(hit(TROLL)).toHaveLength(5);
        expect(driver.walksBack).toHaveLength(1);
        expect(hit(7).length).toBeGreaterThan(5);
    });
});
