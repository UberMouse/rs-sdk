// The temple task: which piece it works, going on by itself, and how a level-up, an empty pool and a refusal end a swing.
import { describe, expect, test } from 'bun:test';
import { pickPiece, REPAIR_QUIET_TICKS } from '../../actions/repair';
import temple, { TEMPLE_MIN_CRAFTING } from '../../tasks/temple';
import { simulate, type Simulation } from '../simulate';
import { type World, world } from '../world';

const A = { x: 3504, z: 3315 };
const B = { x: 3504, z: 3317 };
const broken = (w: World, at = A) => w.loc('Broken Wall', at.x, at.z, { id: 4068, options: ['Repair'] });
const whole = (w: World, at = A) => w.loc('Temple wall', at.x, at.z, { id: 4089, options: ['Reinforce'] });
const bot = (level = 82) =>
    world()
        .player({ at: { x: 3503, z: 3315 }, hp: 10 })
        .skill('Crafting', level, 0)
        .inv('Flamtaer hammer', 1, { id: 3678 });
const POOL = 'To repair the temple you need to increase your material resource pool.';
/** A swing that pays every 4 ticks. */
const paying = (w: World, i: number, level = 82) => w.skill('Crafting', level, 400 * Math.floor(i / 4));
/** The z of each piece clicked. */
const clicked = (r: Simulation) =>
    r.commands.flatMap(c =>
        c.type === 'send' && c.action.type === 'interactLoc' ? [(c.action as unknown as { z: number }).z] : [],
    );

const picked = (w: World, current: typeof A | null = null) => {
    const p = pickPiece(w.build(), current);
    return p && { x: p.x, z: p.z };
};

describe('pickPiece', () => {
    test('stays on the piece under way, and leaves a finished one for an unfinished one', () => {
        expect(picked(broken(broken(bot()), B))).toEqual(A);
        expect(picked(broken(broken(bot()), B), B)).toEqual(B);
        expect(picked(broken(whole(bot()), B), A)).toEqual(B);
        expect(picked(whole(whole(bot()), B), B)).toEqual(B);
        expect(picked(bot())).toBeNull();
    });
});

describe('temple', () => {
    test('one click swings on by itself until the pool is empty, which ends the run with its code', async () => {
        const r = await simulate(temple, {
            params: {},
            timeline: broken(bot()).series(60, (w, i) => {
                const s = paying(w, Math.min(i, 40));
                return i >= 41 ? s.dialog({ text: POOL }).message(POOL) : s;
            }),
        });
        expect(r.result.code).toBe('pool-empty');
        expect(clicked(r)).toEqual([A.z]);
    });

    test('clicks again under the level-up box, not before it opens', async () => {
        const clickedAt: number[] = [];
        const r = await simulate(temple, {
            params: { ticks: 30 },
            timeline: broken(bot()).series(60, (w, i) => {
                const s = paying(w, i, i >= 8 ? 83 : 82);
                return i === 10 ? s.dialog({ text: 'Congratulations' }) : s;
            }),
            react: (action, state) => {
                if (action.type === 'interactLoc') clickedAt.push(state.tick);
                return undefined;
            },
        });
        expect(r.result.status).toBe('done');
        expect(clickedAt).toEqual([0, 10]);
    });

    test('goes on to the next piece when one is finished, by the bot or by another player', async () => {
        const r = await simulate(temple, {
            params: { ticks: 30 },
            timeline: broken(bot(), B).series(60, (w, i) => paying(i >= 12 ? whole(w) : broken(w), i)),
        });
        expect(clicked(r)).toEqual([A.z, B.z]);
    });

    test('works a temple others have finished, and goes to a piece that falls meanwhile', async () => {
        const stands = await simulate(temple, {
            params: { ticks: 30 },
            timeline: whole(whole(bot()), B).series(60, (w, i) => paying(w, i)),
        });
        expect(clicked(stands)).toEqual([A.z]);
        expect(stands.result.xpGained.Crafting).toBeGreaterThan(0);
        const falls = await simulate(temple, {
            params: { ticks: 30 },
            timeline: whole(bot()).series(60, (w, i) => paying(i >= 12 ? broken(w, B) : whole(w, B), i)),
        });
        expect(clicked(falls)).toEqual([A.z, B.z]);
    });

    test('gives up on clicks that never pay, each after its quiet spell', async () => {
        const r = await simulate(temple, { params: {}, timeline: broken(bot()).series(REPAIR_QUIET_TICKS * 8) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('no swing paid');
    });

    test('is refused without a hammer or the level', async () => {
        const none = await simulate(temple, { params: {}, timeline: world().player({ hp: 10 }).series(1) });
        expect(none.result.reason).toContain('no Flamtaer hammer or Hammer');
        const low = await simulate(temple, { params: {}, timeline: bot(TEMPLE_MIN_CRAFTING - 1).series(1) });
        expect(low.result.reason).toContain(`needs crafting ${TEMPLE_MIN_CRAFTING}`);
    });
});
