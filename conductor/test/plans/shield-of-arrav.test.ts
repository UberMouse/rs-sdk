// Shield of Arrav begun again on either side with the dialog history lost: the journal (blackarmgang_journal.rs2) and the
// pack say how far each account is, whatever has become of the other one.
import { describe, expect, test } from 'bun:test';
import { type PartnerItem, partnerItemId, PARTNER_TICKS } from '../../lib/partner';
import main from '../../plans/shield-of-arrav';
import first from '../../plans/shield-of-arrav-first';
import partner from '../../plans/shield-of-arrav-partner';
import { withQuestJournal } from '../journal';
import { simulatePlan } from '../simulate';
import { ARRAV, ARRAV_PARTNER } from './gang-journals';
import { type Resumed, resumed, resumedView } from './resumed';

const goods = {
    key: 'phoenixkey2',
    phoenixHalf: 'arravshield1',
    blackArmHalf: 'arravshield2',
    certificate: 'arravcertificate',
} as const satisfies Record<string, PartnerItem>;
const ids = Object.fromEntries(Object.entries(goods).map(([name, item]) => [name, partnerItemId(item)]));

const SQUARE = { x: 3212, z: 3424 };
const HIDEOUT = { x: 3235, z: 9762 };
const next = (plan: typeof main, at: Resumed['at'], held: Resumed['held'], journal?: string, more = {}) =>
    resumed(plan, { quest: 'blackarmgang', at, held, ids, journal, bank: {}, ...more });

describe('shield-of-arrav begun again', () => {
    const { TOLD, JOINED } = ARRAV;
    test.each([
        ['nothing read yet', SQUARE, {}, undefined, 'journal-read'],
        ['the book is asked for', SQUARE, {}, 'a quest hidden in one of the books in his library', 'take-book'],
        ['the book is read', SQUARE, {}, 'I should ask Reldo in the Varrock palace library', 'reldo-book'],
        ['Baraek next', SQUARE, { Coins: 20 }, 'Reldo told me that the fur trader in Varrock', 'baraek'],
        ['Baraek next, no coins', SQUARE, {}, 'Reldo told me that the fur trader in Varrock', 'fare'],
        ['Straven next', SQUARE, {}, 'as the VTAM Corporation. I should find them and join.', 'hideout-down'],
        ['Jonny lives', SQUARE, {}, TOLD, 'jonny'],
        ['the report is held', SQUARE, { Scroll: 1 }, TOLD, 'hideout-down'],
        ['joined, in front of Straven', { x: 3247, z: 9781 }, { key: 1 }, JOINED, 'hideout-in'],
        ['joined, half in the chest', HIDEOUT, { key: 1 }, JOINED, 'chest'],
        ['half taken', HIDEOUT, { key: 1, phoenixHalf: 1 }, JOINED, 'hideout-out'],
        ['half taken, up again', SQUARE, { key: 1, phoenixHalf: 1 }, JOINED, 'hand-half'],
        ['both handed over', SQUARE, {}, JOINED, 'certificate'],
        ['the certificate is held', SQUARE, { certificate: 1 }, JOINED, 'king'],
    ])('%s', (_name, at, held, journal, phase) => {
        expect(next(main, at, held, journal)).toBe(phase);
    });

    // The pack looks the same whether the partner has both or a death took them.
    test('no certificate came: a new key from Straven, and the half again', () => {
        expect(next(main, SQUARE, {}, JOINED, { ran: ['certificate'] })).toBe('hideout-down');
        expect(next(main, { x: 3247, z: 9781 }, {}, JOINED, { ran: ['certificate'] })).toBe('straven-key');
    });

    // One death on each side, each with the half in the pack, is two certificates in a row that do not come.
    test('a second one did not come: the key and the half a third time', () => {
        const again = { failed: 'certificate', ran: ['certificate', 'straven-key', 'hand-half'] };
        expect(next(main, SQUARE, {}, JOINED, again)).toBe('hideout-down');
        for (const name of ['certificate', 'hand-half'])
            expect(main.phases.find(p => p.name === name)?.maxFails).toBeGreaterThan(3);
    });

    test('nobody took the half: he is late, unless he had one before', () => {
        const held = { key: 1, phoenixHalf: 1 };
        expect(next(main, SQUARE, held, JOINED, { failed: 'hand-half' })).toBe('hand-half');
        const again = { failed: 'hand-half', ran: ['certificate', 'hand-half'] };
        expect(next(main, SQUARE, held, JOINED, again)).toBe('certificate');
    });

    test('key and half in the bank are fetched after a failed wait too, and not once the deal is made', () => {
        const bank = { Key: 1, 'Broken shield': 1 };
        const fetched = next(main, SQUARE, {}, JOINED, { bank });
        expect(fetched).toStartWith('fetch-');
        expect(next(main, SQUARE, {}, JOINED, { bank, fell: ['hand-half'] })).toBe(fetched!);
        expect(next(main, SQUARE, {}, JOINED, { bank, ran: ['hand-half'] })).toBe('certificate');
    });
});

// The route goes on between the two deals.
describe('shield-of-arrav-first ends with the first deal', () => {
    const { JOINED } = ARRAV;
    const over = (held: Resumed['held'], more: Partial<Resumed> = {}) =>
        first.until!(resumedView(first, { quest: 'blackarmgang', at: SQUARE, held, ids, journal: JOINED, ...more }));
    test('not before it', () => {
        expect(next(first, SQUARE, { key: 1, phoenixHalf: 1 }, JOINED)).toBe('hand-half');
        expect(over({ key: 1, phoenixHalf: 1 })).toBe(false);
        // both on offer in the open trade: they have left the pack, and the partner has nothing yet
        expect(over({})).toBe(false);
        expect(over({ key: 1, phoenixHalf: 1 }, { failed: 'hand-half' })).toBe(false);
    });
    test('once the hand-over is done, or begun again with neither held', () => {
        expect(over({}, { ran: ['hand-half'] })).toBe(true);
        expect(next(first, SQUARE, {}, JOINED)).toBe('given-before');
        expect(over({}, { ran: ['given-before'] })).toBe(true);
    });
    test('then the other plan goes to the throne room', () => {
        expect(next(main, SQUARE, {}, JOINED)).toBe('certificate');
    });
    test('the partner waits there as long', () => {
        const p = partner.phases.find(x => x.name === 'certificate')!;
        expect((p.params as { waitTicks: number }).waitTicks * p.maxFails!).toBe(PARTNER_TICKS);
        expect(partner.noGain!.ticks).toBeGreaterThan(PARTNER_TICKS);
    });
});

/** The partner with one certificate in the pack. */
const one = (held: Resumed['held'], more: Partial<Resumed> = {}) =>
    next(partner, SQUARE, { certificate: 1, ...held }, ARRAV_PARTNER.JOINED, more);

describe('shield-of-arrav-partner begun again', () => {
    const { KATRINE, SEEK, KEY, BOWS, JOINED } = ARRAV_PARTNER;
    const UPSTAIRS = { x: 3247, z: 3383, level: 1 };
    test.each([
        ['nothing read yet', SQUARE, {}, undefined, 'journal-read'],
        ['Katrine next', SQUARE, {}, KATRINE, 'katrine-start'],
        ['no key yet: waits for the main account', SQUARE, {}, SEEK, 'take-half'],
        ['the key is held', SQUARE, { key: 1, phoenixHalf: 1 }, KEY, 'store-in'],
        ['in the store', { x: 3251, z: 3384 }, { key: 1, phoenixHalf: 1 }, KEY, 'store-up'],
        ['upstairs, he is dead', UPSTAIRS, { key: 1, phoenixHalf: 1 }, KEY, 'crossbows'],
        ['the key was lost upstairs', UPSTAIRS, {}, SEEK, 'store-down'],
        ['both crossbows', SQUARE, { 'Phoenix crossbow': 2, phoenixHalf: 1 }, BOWS, 'katrine-crossbows'],
        ['joined', SQUARE, { phoenixHalf: 1 }, JOINED, 'hq-in'],
        ['both halves', SQUARE, { phoenixHalf: 1, blackArmHalf: 1 }, JOINED, 'curator'],
        ['two certificates', SQUARE, { certificate: 2 }, JOINED, 'certificate'],
        ['joined, the Phoenix half lost', SQUARE, { blackArmHalf: 1 }, JOINED, 'take-half'],
    ])('%s', (_name, at, held, journal, phase) => {
        expect(next(partner, at, held, journal)).toBe(phase);
    });

    // The main account can be offline: nothing else is there for him to do meanwhile.
    // And the partner can be late: the main account's first wait is as long.
    const HALF = { key: 1, phoenixHalf: 1 };
    test.each([
        ['take-half', 'the partner', partner, { x: 3250, z: 3388 }, {}, SEEK, 16],
        ['certificate', 'the partner', partner, { x: 3222, z: 3475 }, { certificate: 2 }, JOINED, 16],
        ['hand-half', 'the main account', main, { x: 3250, z: 3388 }, HALF, ARRAV.JOINED, 40],
        ['hand-half', 'the main account, first deal only', first, { x: 3250, z: 3388 }, HALF, ARRAV.JOINED, 40],
    ])('PARTNER_TICKS at %s, not one wait: %s', async (phase, _who, of, at, held, journal, waits) => {
        const before = process.env.RS_PARTNER;
        process.env.RS_PARTNER = 'mainbot';
        try {
            const { state } = resumedView(of, {
                quest: 'blackarmgang',
                at,
                held: held as Record<string, number>,
                ids,
            });
            const read = withQuestJournal(state, 'blackarmgang', [journal]);
            const plan = { ...of, phases: of.phases.filter(p => !/^(journal-read|fetch-)/.test(p.name)) };
            const r = await simulatePlan(plan, { timeline: [read, state] });
            expect(new Set(r.runs.map(x => x.phase))).toEqual(new Set([phase]));
            expect(r.runs.length).toBeGreaterThanOrEqual(waits);
            const { waitTicks } = of.phases.find(p => p.name === phase)!.params as { waitTicks: number };
            expect(waitTicks * waits).toBe(PARTNER_TICKS);
            expect(of.noGain!.ticks).toBeGreaterThan(PARTNER_TICKS);
            expect(r.result.code).toBe('repeat-fail');
        } finally {
            if (before === undefined) delete process.env.RS_PARTNER;
            else process.env.RS_PARTNER = before;
        }
    });

    describe('one certificate', () => {
        const waited = Array<string>(10).fill('take-half');
        test('the other one handed over in this run: to the king', () => {
            expect(one({}, { ran: ['certificate'] })).toBe('king');
        });
        // Finished on it, he would leave the main account stuck for good.
        test('the other one lost, or given away before a restart: he waits for key and half, then for the king', () => {
            expect(one({})).toBe('take-half');
            expect(one({}, { fell: waited.slice(1), failed: 'take-half' })).toBe('take-half');
            expect(one({}, { fell: waited })).toBe('king');
            // a page the reader cannot place leaves no stage: the same
            expect(next(partner, SQUARE, { certificate: 1 }, 'a text no page has')).toBe('take-half');
            expect(next(partner, SQUARE, { certificate: 1 }, 'a text no page has', { fell: waited })).toBe('king');
        });
        test('the main account came: the other half, the Curator, and one of three is handed over', () => {
            expect(one({ key: 1, phoenixHalf: 1 })).toBe('hq-in');
            expect(one({ key: 1, phoenixHalf: 1, blackArmHalf: 1 })).toBe('curator');
            expect(one({ certificate: 3, key: 1 })).toBe('certificate');
            expect(one({ certificate: 2, key: 1 }, { ran: ['certificate'] })).toBe('king');
        });
    });

    test('the Weaponsmaster is back', () => {
        const back = { npcs: ['Weaponsmaster'] };
        expect(next(partner, UPSTAIRS, { key: 1, phoenixHalf: 1 }, KEY, back)).toBe('weaponsmaster');
    });
});

// A trade with anything but the seven items in it ends Iron Man status for both accounts.
test('no plan of the quest names a crossbow in a trade', () => {
    for (const plan of [main, partner])
        for (const { task, params } of plan.phases)
            if (task.name === 'hand-over') expect(JSON.stringify(params)).not.toMatch(/crossbow/i);
});
