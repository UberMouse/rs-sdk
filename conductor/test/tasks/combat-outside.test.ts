// combat with an attacker that can only be hit from outside the area: the Thrower Troll of c6fresh3's slayer-99 (2026-12-23,
// tick 149,184 on), which stood at (2868,3593) while the bot walked between it and its area for 38,000 ticks.
import { describe, expect, test } from 'bun:test';
import type { ActionResult, BotAction, BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { chebyshev } from '../../lib/util';
import combat from '../../tasks/combat';
import { OUTSIDE_STALL_TICKS } from '../../tasks/combat/outside';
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
}

/** The server's rules in small (player_combat.rs2, death_troll_thrower.rs2): trolls stand still, the bot runs 2 tiles a tick and swings every 4. */
class TrollDriver extends TimelineDriver {
    readonly swings: { tick: number; index: number }[] = [];
    readonly walksBack: number[] = [];
    private at = HOME;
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
    ) {
        super([base.build()]);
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

    private step(t: number): BotWorldState {
        for (const a of this.inbox.splice(0)) {
            if (a.type === 'interactNpc') [this.target, this.walk] = [a.npcIndex, null];
            if (a.type === 'walkTo') {
                [this.target, this.walk] = [null, { x: a.x, z: a.z }];
                if (chebyshev(a, AREA) < 3) this.walksBack.push(t);
            }
        }
        for (const f of this.trolls)
            if (f.hp > 0 && f.from !== undefined && t >= f.from && (t - f.from) % 7 === 0)
                [this.lastHit, this.hitter] = [t, f.index];
        let arrived = false;
        const foe = this.trolls.find(f => f.index === this.target && f.hp > 0);
        if (foe) {
            const far = chebyshev(this.at, foe) > 1;
            this.run(foe, 1);
            arrived = far && chebyshev(this.at, foe) <= 1;
            if (!far) this.hit(foe, t);
        } else if (this.walk) this.run(this.walk, 0);
        return this.show(t, arrived);
    }

    private hit(foe: Troll, t: number) {
        if (this.lastHit >= 0 && t - this.lastHit < 8 && this.hitter !== foe.index) {
            this.said.push({ tick: t, text: BUSY });
            this.target = null;
        } else if (t >= this.ready) {
            this.swings.push({ tick: t, index: foe.index });
            this.ready = t + 4;
            if (foe.tough) return;
            foe.hp -= 1;
            this.xp += 40;
            if (foe.hp === 0) this.target = null;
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
            if (f.hp <= 0) continue;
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

async function run(
    trolls: Troll[],
    { ticks = 200, params = {}, more }: { ticks?: number; params?: object; more?: (w: World) => World } = {},
) {
    const driver = new TrollDriver(trolls, start, more);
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

describe('combat: an attacker that can only be hit from outside the area', () => {
    test('the recorded trap: the thrower is killed out there, then the Mountain Trolls are fought', async () => {
        const { driver, hit } = await run([thrower(), mountain()]);
        expect(hit(THROWER)).toHaveLength(5);
        // One walk back, after the kill.
        expect(driver.walksBack).toHaveLength(1);
        expect(hit(TROLL)[0]!.tick).toBeLessThan(45);
    });

    test('without `fightBack`, single-way combat makes it the target all the same', async () => {
        const { driver, hit } = await run([thrower(), mountain()], { params: { fightBack: false } });
        expect(hit(THROWER)).toHaveLength(5);
        expect(driver.walksBack).toHaveLength(1);
        expect(hit(TROLL).length).toBeGreaterThan(5);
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

    test('one out there that is hit with no XP is given up, and the run ends', async () => {
        const { result, driver } = await run([thrower({ tough: true }), mountain()], { ticks: 900 });
        expect(result.reason).toContain(BUSY);
        expect(driver.state().tick).toBeLessThan(2 * OUTSIDE_STALL_TICKS);
        expect(driver.walksBack).toHaveLength(1);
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
