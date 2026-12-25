import { describe, expect, test } from 'bun:test';
import { cast } from '../../actions/cast';
import { Spells } from '../../../sdk/spells';
import { world } from '../world';
import { runOp } from './harness';
import { CAST_ITEM_WAIT_TICKS, castOnItem } from '../../actions/cast-item';

const INDEX = 7;
const base = world().skill('Magic', 1, 0);
const coop = base.npc('Chicken', 3232, 3295, { index: INDEX, options: ['Attack'] });
const chicken = coop.build().nearbyNpcs[0]!;
const run = (states: ReturnType<typeof coop.series>, opts = {}) =>
    runOp(states, ctx => cast(ctx, chicken, Spells.WIND_STRIKE, 'Wind Strike'), opts);

describe('cast', () => {
    test('sends the spell on the NPC and succeeds on the Magic XP the cast pays', async () => {
        const { result, sends, driver } = await run(coop.series(10, (w, i) => (i >= 3 ? w.skill('Magic', 1, 55) : w)));
        expect(result).toEqual({ ok: true, xpGained: 55 });
        expect(sends).toEqual([
            { type: 'spellOnNpc', npcIndex: INDEX, spellComponent: 1152, reason: 'cast Wind Strike on Chicken' },
        ]);
        expect(driver.state().tick).toBe(3);
    });

    test('Magic XP from before the cast is no evidence', async () => {
        const { result } = await run(coop.skill('Magic', 1, 55).series(1));
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    });

    test("the server's rune refusal is no-runes", async () => {
        const msg = 'You do not have enough Air Runes to cast this spell.';
        const { result } = await run([coop.build(), coop.tick(2).message(msg).build()]);
        expect(result).toEqual({ ok: false, reason: 'no-runes', message: msg });
    });

    test("the server's can't-reach is cant-reach, and an old one is ignored", async () => {
        const old = coop.message("I can't reach that!").tick(1);
        const gone = await run([old.build(), old.tick(2).message("I can't reach that!").build()]);
        expect(gone.result).toMatchObject({ ok: false, reason: 'cant-reach' });
        const stale = await run(old.series(1));
        expect(stale.result).toMatchObject({ ok: false, reason: 'timeout' });
    });

    test('the NPC leaving view first is target-gone', async () => {
        const { result } = await run([coop.build(), base.tick(2).build()]);
        expect(result).toMatchObject({ ok: false, reason: 'target-gone' });
    });
});

const smith = world().skill('Magic', 43, 0).inv('Iron ore', 2, { id: 440 }).inv('Nature rune', 5);
const ore = smith.build().inventory[0]!;
const onOre = (states: ReturnType<typeof smith.series>, delay?: number, opts = {}) =>
    runOp(states, ctx => castOnItem(ctx, ore, Spells.SUPERHEAT, 'Superheat Item', delay), opts);

describe('castOnItem', () => {
    test('sends the spell on the item slot and succeeds on the Magic XP the cast pays', async () => {
        const { result, sends, driver } = await onOre(
            smith.series(10, (w, i) => (i >= 2 ? w.skill('Magic', 43, 1325) : w)),
        );
        expect(result).toEqual({ ok: true, xpGained: 1325 });
        expect(sends).toEqual([
            { type: 'spellOnItem', slot: 0, spellComponent: 1173, reason: 'cast Superheat Item on Iron ore' },
        ]);
        expect(driver.state().tick).toBe(2);
    });

    test('the spell delay is waited out after the XP, a tick longer when the state is not late', async () => {
        const { driver } = await onOre(
            smith.series(10, (w, i) => (i >= 2 ? w.skill('Magic', 43, 1325) : w)),
            1,
        );
        expect(driver.state().tick).toBe(3);
        const whole = smith.series(10, (w, i) => (i >= 2 ? w.skill('Magic', 43, 1325) : w));
        const fresh = await onOre(
            whole.map(s => ({ ...s, tickEnd: true as const })),
            1,
        );
        expect(fresh.driver.state().tick).toBe(4);
    });

    test('Magic XP from before the cast is no evidence: a timeout after the wait budget', async () => {
        const { result, driver } = await onOre(smith.skill('Magic', 43, 1325).series(1));
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(driver.state().tick).toBe(CAST_ITEM_WAIT_TICKS);
    });

    test("the server's refusals are told apart, and an old message is ignored", async () => {
        const cases: [string, string][] = [
            ['You do not have enough Fire Runes to cast this spell.', 'no-runes'],
            ['Your Magic level is not high enough for this spell.', 'level'],
            ['You need to cast superheat item on ore.', 'refused'],
            ['You need a smithing level of at least 30 to smelt steel.', 'refused'],
            ['Even this spell is not hot enough to heat this item.', 'refused'],
            ['Coins are already made of gold.', 'refused'],
            ['Ugly parasites have feelings too!', 'refused'],
            ['The magic of the monkeys defies alchemy.', 'refused'],
            ['This spell can only be cast on Emerald Amulets and Rings.', 'refused'],
        ];
        for (const [msg, reason] of cases) {
            const { result } = await onOre([smith.build(), smith.tick(2).message(msg).build()]);
            expect(result).toEqual({ ok: false, reason, message: msg } as typeof result);
        }
        const stale = await onOre(smith.message('You need to cast superheat item on ore.').tick(1).series(1));
        expect(stale.result).toMatchObject({ ok: false, reason: 'timeout' });
    });
});
