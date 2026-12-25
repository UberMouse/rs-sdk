import { describe, expect, test } from 'bun:test';
import {
    PICKPOCKET_ACK_TICKS,
    PICKPOCKET_APPROACH_TICKS,
    PICKPOCKET_RESEND_TICKS,
    pickpocket,
} from '../../actions/pickpocket';
import { world } from '../world';
import { runOp } from './harness';

const at = { x: 3222, z: 3218 };
const INDEX = 7;
const base = world().skill('Thieving', 1, 0);
const street = base.npc('Man', at.x, at.z, { index: INDEX, options: ['Talk-to', 'Attack', 'Pickpocket'] });
const man = street.build().nearbyNpcs[0]!;
const attempt = "You attempt to pick the man's pocket.";

describe('pickpocket', () => {
    test('sends Pickpocket (option 3) and succeeds on the message, then waits for the XP', async () => {
        const picked = "You pick the man's pocket.";
        const { result, sends, driver } = await runOp(
            street.series(12, (w, i) => {
                if (i >= 5) return w.message(attempt).message(picked).skill('Thieving', 1, 8);
                if (i >= 4) return w.message(attempt).message(picked);
                return i >= 1 ? w.message(attempt) : w;
            }),
            ctx => pickpocket(ctx, man),
        );
        expect(result).toEqual({ ok: true, outcome: 'success' });
        expect(sends).toEqual([{ type: 'interactNpc', npcIndex: INDEX, optionIndex: 3, reason: 'Pickpocket Man' }]);
        expect(driver.state().tick).toBe(5);
        expect(driver.state().skills.find(k => k.name === 'Thieving')!.experience).toBe(8);
    });

    test("the previous attempt's late XP is not read as this one's success", async () => {
        const { result, driver } = await runOp(
            street.series(12, (w, i) => {
                if (i >= 4) return w.message(attempt).message("You've been stunned!").skill('Thieving', 1, 8);
                return i >= 1 ? w.message(attempt).skill('Thieving', 1, 8) : w;
            }),
            ctx => pickpocket(ctx, man),
        );
        expect(result).toEqual({ ok: true, outcome: 'caught' });
        expect(driver.state().tick).toBe(4);
    });

    test('the stun message is a caught attempt, not a failure', async () => {
        const { result } = await runOp(
            street.series(12, (w, i) =>
                i >= 4 ? w.message(attempt).message("You've been stunned!") : i >= 2 ? w.message(attempt) : w,
            ),
            ctx => pickpocket(ctx, man),
        );
        expect(result).toEqual({ ok: true, outcome: 'caught' });
    });

    test('one killed before the attempt ran is gone, at once', async () => {
        const { result, sends, driver } = await runOp(
            street.series(40, (w, i) => (i >= 2 ? w.message(attempt).message("Too late, they're dead.") : w)),
            ctx => pickpocket(ctx, man),
        );
        expect(result).toMatchObject({ ok: false, reason: 'target-gone' });
        expect(sends).toHaveLength(1);
        expect(driver.state().tick).toBe(2);
    });

    test('a send the server drops is sent once more after two idle ticks', async () => {
        const { result, sends } = await runOp(
            street.series(12, (w, i) =>
                i >= PICKPOCKET_RESEND_TICKS + 1 ? w.message(attempt).message("You pick the man's pocket.") : w,
            ),
            ctx => pickpocket(ctx, man),
        );
        expect(result).toEqual({ ok: true, outcome: 'success' });
        expect(sends.length).toBe(2);
    });

    test('the wait for the attempt runs on while the bot is still walking after the NPC', async () => {
        const { result, driver } = await runOp(
            street.series(20, (w, i) => {
                if (i >= 11) return w.message(attempt).message("You pick the man's pocket.");
                return w.player({ at: { x: at.x + Math.min(i, 9), z: at.z } });
            }),
            ctx => pickpocket(ctx, man),
        );
        expect(result).toEqual({ ok: true, outcome: 'success' });
        expect(driver.state().tick).toBeGreaterThan(PICKPOCKET_ACK_TICKS);
    });

    test('an NPC never caught up with ends not-started at the approach cap', async () => {
        const { result, driver } = await runOp(
            street.series(40, (w, i) => w.player({ at: { x: at.x + i, z: at.z } })),
            ctx => pickpocket(ctx, man),
        );
        expect(result).toMatchObject({ ok: false, reason: 'not-started' });
        expect(driver.state().tick).toBe(PICKPOCKET_APPROACH_TICKS);
    });

    test('a refusal for combat is in-combat', async () => {
        const { result } = await runOp(
            street.series(12, (w, i) => (i >= 2 ? w.message("You can't pickpocket during combat.") : w)),
            ctx => pickpocket(ctx, man),
        );
        expect(result).toMatchObject({ ok: false, reason: 'in-combat' });
    });

    test('messages from before the send do not count', async () => {
        const old = street.message("You've been stunned!").tick(1);
        const { result } = await runOp(old.series(1), ctx => pickpocket(ctx, man));
        expect(result).toMatchObject({ ok: false, reason: 'not-started' });
    });
});
