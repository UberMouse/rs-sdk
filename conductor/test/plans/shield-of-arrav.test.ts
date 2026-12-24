// Shield of Arrav begun again on either side with the dialog history lost: the journal (blackarmgang_journal.rs2) and the
// pack say how far each account is, whatever has become of the other one.
import { describe, expect, test } from 'bun:test';
import { type PartnerItem, partnerItemId } from '../../lib/partner';
import main from '../../plans/shield-of-arrav';
import partner from '../../plans/shield-of-arrav-partner';
import { withQuestJournal } from '../journal';
import { simulatePlan } from '../simulate';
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
    resumed(plan, { quest: 'blackarmgang', at, held, ids, journal, ...more });

describe('shield-of-arrav begun again', () => {
    const TOLD = 'He offered to let me join the Gang in return for killing Jonny the Beard';
    const JOINED = `${TOLD} I gave this Report to Straven and he allowed me to join the Phoenix Gang.`;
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

    test('nobody took the half: he is late, unless he had one before', () => {
        const held = { key: 1, phoenixHalf: 1 };
        expect(next(main, SQUARE, held, JOINED, { failed: 'hand-half' })).toBe('hand-half');
        const again = { failed: 'hand-half', ran: ['certificate', 'hand-half'] };
        expect(next(main, SQUARE, held, JOINED, again)).toBe('certificate');
    });
});

describe('shield-of-arrav-partner begun again', () => {
    const KATRINE = 'He directed me to speak to Katrine in the gang HQ.';
    const ASKED = `He directed me to speak to Katrine in the Gang Headquarters. She offered to let me join the gang in return for stealing two Phoenix Crossbows from the Phoenix Gang.`;
    const SEEK = `${ASKED} I should seek help by asking a Fellow Adventurer to infiltrate the Phoenix Gang.`;
    const KEY = `${ASKED} With the help of a Fellow Adventurer, I was able to obtain a Key to the Phoenix Gang's Weapon Stash south east of the Blue Moon Inn. I should now be able to steal the Crossbows`;
    const BOWS = `${ASKED} With the help of a Fellow Adventurer, I was able to obtain these Crossbows. I should now return them to Katrine.`;
    const JOINED = `${ASKED} With the help of a Fellow Adventurer, I was able to obtain two Phoenix Crossbows. I gave them to Katrine and she allowed me to join the Black Arm Gang.`;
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
        ['his own certificate', SQUARE, { certificate: 1 }, JOINED, 'king'],
        ['joined, the Phoenix half lost', SQUARE, { blackArmHalf: 1 }, JOINED, 'take-half'],
    ])('%s', (_name, at, held, journal, phase) => {
        expect(next(partner, at, held, journal)).toBe(phase);
    });

    // The main account can be offline: nothing else is there for him to do meanwhile.
    test.each([
        ['take-half', { x: 3250, z: 3388 }, {}, SEEK],
        ['certificate', { x: 3222, z: 3475 }, { certificate: 2 }, JOINED],
    ])('the partner waits 15,000 ticks at %s, not one wait', async (phase, at, held, journal) => {
        const before = process.env.RS_PARTNER;
        process.env.RS_PARTNER = 'mainbot';
        try {
            const { state } = resumedView(partner, {
                quest: 'blackarmgang',
                at,
                held: held as Record<string, number>,
                ids,
            });
            const read = withQuestJournal(state, 'blackarmgang', [journal]);
            const plan = { ...partner, phases: partner.phases.filter(p => p.name !== 'journal-read') };
            const r = await simulatePlan(plan, { timeline: [read, state] });
            expect(r.runs.map(x => x.phase)).toEqual(Array.from({ length: 10 }, () => phase));
            expect(r.result.code).toBe('repeat-fail');
        } finally {
            if (before === undefined) delete process.env.RS_PARTNER;
            else process.env.RS_PARTNER = before;
        }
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
