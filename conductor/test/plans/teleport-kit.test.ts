// The teleport runes stay in the pack through the quest legs' bank phases, and do not count as arms or junk.
import { type ItemSpec, pattern } from '../../lib/intents';
import { describe, expect, test } from 'bun:test';
import { planParams, type PlanDef, type PlanView } from '../../lib/plan';
import { TELEPORTS } from '../../actions/teleport';
import { TELEPORT_KIT } from '../../lib/teleport-kit';
import agility from '../../plans/agility-99';
import crafting from '../../plans/crafting80';
import druidic from '../../plans/druidic-ritual';
import ewPrep from '../../plans/ew-prep';
import fm from '../../plans/fm-wc-99';
import prep from '../../plans/grail-prep';
import guildIronman from '../../plans/guild-runes-ironman';
import grail from '../../plans/holy-grail';
import lost from '../../plans/lost-city';
import magic from '../../plans/magic-blast-giants';
import merlins from '../../plans/merlins-prep';
import priest from '../../plans/priest-in-peril';
import part6 from '../../routes/ironman-6-magic-smithing';

const keeps = (plan: PlanDef, name: string) => {
    const i = plan.phases.findIndex(p => p.name === name);
    const params = planParams(plan).phases[i]?.params as { depositAllExcept?: string[] };
    return params.depositAllExcept ?? [];
};

// Five coal mined, the tools held.
const coalPack = (free: number, inventory = ['Pot']) =>
    ({
        free,
        inv: (item: string) => (item === 'Coal' ? 5 : 1),
        state: { inventory: inventory.map(name => ({ name })) },
    }) as unknown as PlanView;

const nineSharks = (item: ItemSpec) => (pattern(item).test('Shark') ? 9 : 0);

describe('teleport kit', () => {
    test('the plans that keep the kit leave it to the route whether their walks cast', () => {
        for (const plan of [agility, crafting, druidic, fm, guildIronman, prep, grail, lost, merlins, priest])
            expect(plan.spells).toBeUndefined();
    });

    test("the walk to the Magic Guild may cast with the runes of part 6's coin stop", () => {
        const prepLeg = part6.legs[0]!.prep!.find(p => p.name === 'pickaxe-coins')!;
        const { depositAllExcept, withdraw } = prepLeg.params as {
            depositAllExcept: string[];
            withdraw: { item: string; count: number; upTo?: boolean }[];
        };
        for (const { name, count } of TELEPORTS.camelot.runes) {
            expect(depositAllExcept).toContain(name);
            expect(withdraw.find(w => w.item === name)).toMatchObject({ upTo: true });
            expect(withdraw.find(w => w.item === name)!.count).toBeGreaterThanOrEqual(count);
        }
        // the coins end the stop
        expect(withdraw.at(-1)!.item).toBe('Coins');
    });

    test.each([
        [agility, 'bank-draynor'],
        [agility, 'runes-back'],
        [druidic, 'bank-junk'],
        [fm, 'bank-start'],
        [prep, 'make-room'],
        [prep, 'bank-all'],
        [grail, 'bank-arms'],
        [magic, 'restock'],
        [magic, 'bank-east'],
        [merlins, 'bank-prep'],
    ] as [PlanDef, string][])('%# the bank phase keeps every teleport rune', (plan, name) => {
        expect(keeps(plan, name)).toEqual(expect.arrayContaining(TELEPORT_KIT));
    });

    test('a pack too full for the coal banks the junk and the runes Camelot does not take', () => {
        const makeRoomParams = ewPrep.phases.find(p => p.name === 'make-room')!.params as (v: PlanView) => {
            depositAllExcept: string[];
        };
        const kept = makeRoomParams(coalPack(7)).depositAllExcept;
        expect(kept).toEqual(expect.arrayContaining(['Law rune', 'Air rune', 'Coal', 'Bronze pickaxe']));
        for (const gone of ['Water rune', 'Earth rune', 'Fire rune', 'Pot', 'Swordfish'])
            expect(kept).not.toContain(gone);

        const makeRoom = ewPrep.phases.find(p => p.name === 'make-room')!;
        expect(makeRoom.when!(coalPack(7))).toBe(true);
        expect(makeRoom.when!(coalPack(8))).toBe(false);
        // slimmed already, a kept blade aside: not chosen again, whatever the count says
        expect(makeRoom.when!(coalPack(7, ['Knife', 'Swordfish', 'Bronze pickaxe', 'Law rune']))).toBe(false);
    });

    test('the Wilderness legs board and lap without the runes', () => {
        for (const [plan, name] of [
            [agility, 'bank-edge'],
            [lost, 'stash'],
        ] as [PlanDef, string][])
            for (const rune of TELEPORT_KIT) expect(keeps(plan, name)).not.toContain(rune);
    });

    test('a crowded pack fed with sharks is slimmed too', () => {
        const makeRoom = ewPrep.phases.find(p => p.name === 'make-room')!;
        const params = makeRoom.params as (v: PlanView) => { deposit: { item: string }[] };
        const sharks = { free: 0, inv: nineSharks } as unknown as PlanView;
        expect(params(sharks).deposit).toEqual([{ item: 'Shark' }]);
        expect(makeRoom.when!({ ...coalPack(0), inv: item => nineSharks(item) || coalPack(0).inv(item) })).toBe(true);
    });

    test('none of the kit goes into the Wilderness', () => {
        for (const rune of TELEPORT_KIT) expect(keeps(agility, 'bank-edge')).not.toContain(rune);
    });

    test('the essence trips keep the Varrock runes alone', () => {
        const kept = keeps(priest, 'bank-junk');
        expect(kept).toEqual(expect.arrayContaining(['Law rune', 'Air rune', 'Fire rune']));
        expect(kept).not.toContain('Water rune');
    });
});
