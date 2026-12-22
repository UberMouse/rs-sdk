import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import { attackers, type GuardRun, isAttacked, lowHpGuard } from '../../lib/interrupts';
import { poisonOnly } from '../../lib/poison';
import { facingPlayer, hpBelow, isLowHp, LOW_HP_FRACTION, LOW_HP_MAX_FRACTION, lowHpFraction } from '../../lib/threat';
import { world } from '../world';

const at = (hp: number) => world().player({ maxHp: 49, hp }).build();

describe('lowHpFraction', () => {
    test('is one half for none or one attacker', () => {
        expect(lowHpFraction()).toBe(LOW_HP_FRACTION);
        expect(lowHpFraction(1)).toBe(LOW_HP_FRACTION);
    });

    test('rises with each further attacker and is capped', () => {
        expect(lowHpFraction(2)).toBeCloseTo(0.65);
        expect(lowHpFraction(3)).toBeCloseTo(0.8);
        expect(lowHpFraction(9)).toBe(LOW_HP_MAX_FRACTION);
    });
});

describe('hpBelow', () => {
    test('is false with no player', () => {
        expect(hpBelow({ ...at(1), player: null }, 0.5)).toBe(false);
    });

    test('is false when max HP is 0', () => {
        expect(hpBelow(world().player({ maxHp: 0, hp: 0 }).build(), 0.5)).toBe(false);
    });

    test('is true only strictly below the fraction', () => {
        expect(hpBelow(at(24), 0.5)).toBe(true);
        expect(hpBelow(at(24.5), 0.5)).toBe(false);
    });
});

describe('isLowHp', () => {
    test('30/49 is fine alone and low against three', () => {
        expect(isLowHp(at(30))).toBe(false);
        expect(isLowHp(at(30), 1)).toBe(false);
        expect(isLowHp(at(30), 2)).toBe(true);
        expect(isLowHp(at(45), 3)).toBe(false);
        expect(isLowHp(at(38), 3)).toBe(true);
    });
});

const crowd = (inCombat: boolean) =>
    world()
        .player({ maxHp: 50, hp: 30, inCombat })
        .npcBeside('Goblin', { attacking: true })
        .npcBeside('Goblin', { attacking: true })
        .npcBeside('Goblin', { attacking: true })
        .build();

describe('lowHpGuard line', () => {
    test('does not eat at 60% beside three NPCs fighting someone else', () => {
        expect(lowHpGuard.when(crowd(false), {} as GuardRun)).toBe(false);
    });

    test('eats at 60% with three attackers on the bot', () => {
        expect(lowHpGuard.when(crowd(true), {} as GuardRun)).toBe(true);
    });
});

describe('a poisoned bot beside an NPC that only faces it', () => {
    const talked = world()
        .player({ inCombat: true, lastDamageTick: 0 })
        .npcBeside('Trufitus', { options: ['Talk-to'], attacking: true });

    test('is not attacked: the hit is the poison', () => {
        const s = talked.message('You have been poisoned!').build();
        expect(attackers(s)).toEqual([]);
        expect(poisonOnly(s)).toBe(true);
        expect(isAttacked(s)).toBe(false);
    });

    test('a Ghast, which has no Attack option while invisible, still counts', () => {
        const s = world()
            .player({ inCombat: true, lastDamageTick: 0 })
            .npcBeside('Ghast', { options: [], attacking: true })
            .message('You have been poisoned!')
            .build();
        expect(attackers(s).map(n => n.name)).toEqual(['Ghast']);
        expect(poisonOnly(s)).toBe(false);
        expect(isAttacked(s)).toBe(true);
    });

    test('with no poisoning, one with no Attack option that lands hits still counts', () => {
        const s = talked.build();
        expect(attackers(s).map(n => n.name)).toEqual(['Trufitus']);
        expect(isAttacked(s)).toBe(true);
    });
});

describe('a recorded run refused beside Trufitus', () => {
    // c5time5, 2026-12-22T19-38-07Z: an interact phase of the jungle-potion plan, poisoned by the vines and just done
    // talking, ended "in combat at (2808,3085); handle the attacker first".
    const dec = new StateDecoder();
    const states = readRecording(
        join(import.meta.dir, '../fixtures/poisoned-beside-trufitus.ticks.ndjson.gz'),
    ).records.flatMap(r => (r.k === 'p' ? [dec.decode(r.d, r.x)] : []));
    const refusedOn = states.at(-1)!;

    test('was in combat, hit, with Trufitus facing it', () => {
        expect(refusedOn.player?.combat.inCombat).toBe(true);
        expect(facingPlayer(refusedOn).map(n => n.name)).toContain('Trufitus');
    });

    test('is not attacked', () => {
        expect(attackers(refusedOn)).toEqual([]);
        expect(isAttacked(refusedOn)).toBe(false);
    });
});
