// priest-in-peril: stages 1-3 share a pack (a Pot, no Bucket), so the knock and the dog's end tell them apart; and the
// cell door is talked through although the client calls it unreachable.
import { describe, expect, test } from 'bun:test';
import { planParams, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/priest-in-peril';
import { ended } from '../view';
import { type World, world } from '../world';
import { resumed } from './resumed';

const DOOR = { x: 3405, z: 3489 };
/** By the dog, below the ladder landing. */
const DOG_ROOM = { x: 3405, z: 9904 };
const AGREED = ['Okey-dokey, one dead dog coming up.'];
const REMINDER = ['Ah! I want you to go kill the horrible dog in the', 'mausoleum for me!'];
const DEAD = ['HAHAHAHA nothing buddy!', 'Yeah, maybe you should go tell the King', 'what a great job you did'];
const HELPLESS = 'You have no reason to attack a helpless dog!';

const noJournal = { text: () => null, age: () => null };
const viewOf = (
    w: World,
    last: PlanView['last'] = null,
    journal: unknown = noJournal,
    ran: string[] = [],
    bank: Record<string, number> | null = null,
    more: ReadonlyMap<string, ReturnType<typeof ended>> = new Map(),
) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map([...plan.phases.map(p => [p.name, ended(ran.includes(p.name) ? 1 : 0)] as const), ...more]),
        last,
        bank: bank && new Map(Object.entries(bank)),
        journal: journal as never,
        slayer: undefined,
    });
/** A journal showing `text`. */
const says = (text: string) => ({ text: () => text, age: () => 1 });
/** The phase the runner would start: the first whose `when` holds (and whose `until` does not). */
const picks = (v: PlanView) => plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name ?? 'none';
const phase = (name: string) => plan.phases.find(p => p.name === name)!;
const early = (at: { x: number; z: number }) =>
    world().player({ at }).quests({ priestperil: 'started' }).inv('Pot').inv('Coins', 300);
/** At the cell door on the top floor, stage 4: the Pot, the Bucket and the Golden key held. */
const atCellDoor = world()
    .player({ at: { x: 3414, z: 3489, level: 2 } })
    .quests({ priestperil: 'started' })
    .inv('Pot')
    .inv('Bucket', 1, { id: 1925 })
    .inv('Golden key', 1, { id: 2944 });
const ranDog = (): PlanView['last'] => ({
    phase: 'dog',
    status: 'done',
    reason: 'fight',
});

/** What comes behind a fight, with the journal as it was before it. */
const unread = (w: World) => picks(viewOf(w, ranDog(), says('an annoying dog below'), ['dog']));

describe('priest-in-peril: the dog', () => {
    test('with nothing heard the door is knocked at, from anywhere, before any fight', () => {
        expect(picks(viewOf(early(DOOR)))).toBe('knock');
        expect(picks(viewOf(early(DOG_ROOM)))).toBe('knock');
    });

    test('the knock at stage 2 (agreeing, or the reminder) sends the bot to the dog for one kill', () => {
        const fed = early(DOOR).inv('Swordfish', 5, { id: 373 });
        for (const page of [AGREED, REMINDER]) expect(picks(viewOf(fed.recentDialog(page)))).toBe('dog');
        const i = plan.phases.indexOf(phase('dog'));
        expect(planParams(plan).phases[i]?.params).toMatchObject({ kills: 1 });
    });

    test.each([0, 1])(
        'under the last blow, %p Bucket held, the journal says whose kill it was, a box answered first',
        n => {
            const fed = early(DOG_ROOM).recentDialog(AGREED).inv('Swordfish', 5, { id: 373 });
            const w = n > 0 ? fed.inv('Bucket', 1, { id: 1925 }) : fed;
            const hit = w.player({ at: DOG_ROOM, inCombat: true, lastDamageTick: w.build().tick });
            expect(unread(hit)).toBe('journal-dog');
            expect(unread(hit.dialog({ text: 'Congratulations, you just advanced a Strength level!' }))).toBe(
                'dog-box',
            );
        },
    );

    test('killed with the Bucket already in the pack, the way out of the crypt is taken', () => {
        const w = early(DOG_ROOM).inv('Bucket', 1, { id: 1925 }).inv('Swordfish', 5, { id: 373 });
        const dead = says('an annoying dog below the temple, and asked me to kill it, which I did easily.');
        expect(picks(viewOf(w, ranDog(), dead, ['dog']))).toBe('leave-crypt');
    });

    test('without a journal the dog it has just killed is dead by its refusal', () => {
        const w = early(DOG_ROOM).recentDialog(AGREED).inv('Swordfish', 5, { id: 373 });
        expect(picks(viewOf(w, ranDog(), noJournal, ['dog']))).toBe('journal-dog');
        const looked = new Map([['journal-dog', ended(2)]]);
        expect(picks(viewOf(w, ranDog(), noJournal, ['dog'], null, looked))).toBe('dog');
        expect(picks(viewOf(w.message(HELPLESS), ranDog(), noJournal, ['dog'], null, looked))).toBe('bucket');
    });

    test("the dog's refusal ends the fight and reads as dead", () => {
        const w = early(DOG_ROOM).recentDialog(AGREED).message(HELPLESS);
        expect(phase('dog').until!(viewOf(w))).toBe(true);
        expect(picks(viewOf(w))).toBe('bucket');
    });

    test('the refusal counts whatever ran last: a rerun after a stop, or a failed Bucket buy', () => {
        const w = early(DOG_ROOM).recentDialog(AGREED).message(HELPLESS);
        expect(picks(viewOf(w))).toBe('bucket');
        expect(picks(viewOf(w, { phase: 'bucket', status: 'failed', reason: 'no shop' }))).toBe('bucket');
    });

    test('a rerun after the dog is dead: the knock says so, and no second fight starts', () => {
        expect(picks(viewOf(early(DOOR)))).toBe('knock');
        expect(picks(viewOf(early(DOOR).recentDialog(DEAD)))).toBe('bucket');
    });
});

const dogDead = early(DOOR).recentDialog(DEAD);
const drops = (bank: Record<string, number> | null) =>
    (phase('drop-marker').params as (v: PlanView) => { drop: { item: string }[] })(
        viewOf(atCellDoor, null, noJournal, [], bank),
    ).drop.map(d => d.item);
const afterDog = (ran: string[], bank: Record<string, number>) => picks(viewOf(dogDead, null, noJournal, ran, bank));

describe('priest-in-peril: the Bucket', () => {
    test('the banked one is taken only once the shop has had none', () => {
        expect(afterDog([], { Bucket: 1 })).toBe('bucket');
        expect(afterDog(['bucket'], { Bucket: 1 })).toBe('banked-bucket');
        expect(afterDog(['bucket'], { Coins: 1 })).toBe('bucket');
    });
    test('it is dropped with the Pot while another is banked, else kept', () => {
        expect(drops({ Bucket: 9 })).toEqual(['^Pot$', '^Bucket$']);
        for (const bank of [{ Coins: 1 }, null]) expect(drops(bank)).toEqual(['^Pot$']);
    });
});

describe('priest-in-peril: the cell door', () => {
    test('a failed run left on the top floor picks the door again', () => {
        expect(picks(viewOf(atCellDoor))).toBe('cell-door');
    });

    test('it is sent although the client has no route to the door', () => {
        const i = plan.phases.indexOf(phase('cell-door'));
        expect(planParams(plan).phases[i]?.params).toMatchObject({ unreachable: true, option: '^Talk-through$' });
    });
});

describe('priest-in-peril: the leftover essence', () => {
    const left = world()
        .player({ at: { x: 3439, z: 9896 } })
        .quests({ priestperil: 'done' })
        .inv('Rune essence', 22, { id: 1436 });

    test('is dropped before the barrier is passed', () => {
        expect(picks(viewOf(left.recentDialog(['I will keep it equipped whenever I fight werewolves'])))).toBe(
            'drop-essence',
        );
        expect(picks(viewOf(left))).toBe('drop-essence');
    });

    test('a later run outside the dungeon drops no essence', () => {
        expect(picks(viewOf(left.player({ at: DOOR })))).not.toBe('drop-essence');
    });
});

/** The talk with Drezel at the barrier as the last run. */
const talked = (status: 'done' | 'failed') => ({ phase: 'drezel-61', status, reason: 'talk' });

describe('priest-in-peril: the way out, after a restart', () => {
    test('Drezel says another line to one he has warned: after one talk the barrier is tried', () => {
        const w = world()
            .player({ at: { x: 3439, z: 9894 } })
            .quests({ priestperil: 'done' });
        expect(picks(viewOf(w))).toBe('drezel-61');
        expect(picks(viewOf(w, talked('done')))).toBe('pass-try');
        expect(picks(viewOf(w, talked('failed')))).toBe('drezel-61');
    });
});

describe('priest-in-peril: the essence trips', () => {
    const late = world().player({ at: DOOR }).quests({ priestperil: 'started' }).inv('Coins', 298);
    const fish = (n: number) => late.inv('Swordfish', n, { id: 373 });

    /** Food dropped before the mine is entered, running whatever drop phase is picked. */
    const dropped = (n: number) => {
        let held = n;
        while (picks(viewOf(fish(held).inv('Bronze pickaxe'))).startsWith('slim-pack')) held--;
        expect(picks(viewOf(fish(held).inv('Bronze pickaxe')))).toBe('enter-mine');
        return n - held;
    };

    test('food is dropped only to reach the 25 free slots two trips need, never more than 2', () => {
        expect([1, 2, 3].map(dropped)).toEqual([0, 1, 2]);
        expect([4, 5, 6].map(dropped)).toEqual([0, 0, 0]);
    });
});

describe('priest-in-peril: banking the junk', () => {
    test('every pickaxe is kept', () => {
        const i = plan.phases.indexOf(phase('bank-junk'));
        expect(planParams(plan).phases[i]?.params).toMatchObject({
            depositAllExcept: expect.arrayContaining(['Bronze pickaxe', 'Mithril pickaxe', 'Rune pickaxe']),
        });
    });
});

// Begun again with the dialog history lost: the quest journal (priestperil_journal.rs2) says how far it is.
describe('priest-in-peril begun again', () => {
    const KNOCKED = 'He told me that there was an annoying dog below the temple, and has asked me to kill it for him';
    const KILLED =
        'He told me that there was an annoying dog below the temple, and asked me to kill it, which I did easily.';
    const CELL = `${KILLED} I returned to the temple and found the real Drezel locked in a makeshift cell upstairs`;
    const TOLD = `${KILLED} When I told Roald what I had done, he was furious.`;
    const ROALD = { x: 3222, z: 3475 };
    const SHOP = { x: 3218, z: 3413 };
    const TEMPLE = { x: 3408, z: 3489 };
    const TOP = { x: 3415, z: 3489, level: 2 };
    const WELL = { x: 3423, z: 9889 };
    const KEYED = ['Pot', 'Bucket', 'Golden key'];

    test.each([
        ['nothing read yet', TEMPLE, ['Pot'], undefined, 'journal-read'],
        ['the door is not knocked at', TEMPLE, ['Pot'], 'Drezel lives in a temple to the east', 'knock'],
        ['the dog is alive', TEMPLE, ['Pot', 'Swordfish'], KNOCKED, 'dog'],
        ['the dog is dead', TEMPLE, ['Pot'], KILLED, 'bucket'],
        ['Drezel has not been found', TOP, KEYED, KILLED, 'cell-door'],
        ['Drezel has been found', TOP, KEYED, CELL, 'down-ladder'],
        ['at the well', WELL, KEYED, CELL, 'fill'],
        // Roald's second talk is made from wherever a run ended, and the monks wait for it: the temple is locked
        ['Roald has not heard of the dog, at the temple', TEMPLE, ['Pot', 'Bucket'], KILLED, 'roald-dog'],
        ['Roald has not heard of the dog, by his side', ROALD, ['Pot', 'Bucket'], KILLED, 'roald-dog'],
        ['Roald has not heard of the dog, at the shop', SHOP, ['Pot', 'Bucket'], KILLED, 'to-palace'],
        ['Roald has heard of it', ROALD, ['Pot', 'Bucket', 'Swordfish'], TOLD, 'monks'],
        ['a lost fight ate the food', TEMPLE, ['Pot', 'Bucket'], TOLD, 'refit'],
        ['a lost fight ate the food, inside', { x: 3413, z: 3488 }, ['Pot', 'Bucket'], TOLD, 'leave-temple'],
        ['the dog ate the food', TEMPLE, ['Pot'], KNOCKED, 'refit'],
    ])('%s', (_name, at, held, journal, next) => {
        expect(resumed(plan, { quest: 'priestperil', at, held, ids: { Bucket: 1925 }, journal })).toBe(next);
    });

    test('without a journal Roald is asked once, and his answer of either stage sends the bot to the monks', () => {
        const w = early({ x: 3222, z: 3475 }).inv('Bucket', 1, { id: 1925 }).inv('Swordfish', 5, { id: 373 });
        expect(picks(viewOf(w))).toBe('roald-dog');
        for (const page of [
            ['do whatever is necessary to safeguard', 'my kingdom from attack'],
            ["YOU! Why haven't you ensured the border", 'with Morytania is secure yet?'],
        ])
            expect(picks(viewOf(w.recentDialog(page)))).toBe('monks');
    });

    test('out of the temple for food, it goes back in to the monks', () => {
        const hungry = early(TEMPLE).inv('Bucket', 1, { id: 1925 });
        const inside = hungry.player({ at: { x: 3413, z: 3488 } });
        expect(picks(viewOf(inside, null, says(TOLD)))).toBe('leave-temple');
        expect(picks(viewOf(hungry, null, says(TOLD)))).toBe('refit');
        for (const w of [hungry, inside])
            expect(picks(viewOf(w.inv('Swordfish', 5, { id: 373 }), null, says(TOLD)))).toBe('monks');
        // a bank without food: the fight says so, and no walk in and out
        expect(picks(viewOf(inside, null, says(TOLD), ['refit']))).toBe('monks');
    });

    test('a client that publishes no journal text: two failed reads and the plan goes on', () => {
        const start = { quest: 'priestperil', at: TEMPLE, held: ['Pot'] };
        expect(resumed(plan, { ...start, reads: 1 })).toBe('journal-read');
        expect(resumed(plan, { ...start, reads: 2 })).not.toBe('journal-read');
    });
});

describe('priest-in-peril: after a death, the pack gone', () => {
    const DOG = says(
        'I spoke to King Roald. He told me that there was an annoying dog below the temple, and has asked me to kill it for him',
    );
    const ESSENCE = says('I spoke to King Roald. I need to bring Drezel fifty rune essences to undo the damage');
    const dead = world()
        .player({ at: { x: 3222, z: 3218 } })
        .quests({ priestperil: 'started' });

    test('before the essence: the bank, a new Pot, and the quest goes on where it was', () => {
        expect(picks(viewOf(dead, null, DOG))).toBe('refit');
        const coins = dead.inv('Coins', 300);
        expect(picks(viewOf(coins, null, DOG, ['refit']))).toBe('pot-again');
        expect(picks(viewOf(coins.inv('Pot'), null, DOG, ['refit']))).toBe('dog');
    });

    test('in the essence era: a pickaxe, from the bank or from Bob, and the mine', () => {
        expect(picks(viewOf(dead, null, ESSENCE))).toBe('refit');
        const coins = dead.inv('Coins', 300);
        expect(picks(viewOf(coins, null, ESSENCE, ['refit']))).toBe('pickaxe-again');
        expect(picks(viewOf(coins.inv('Bronze pickaxe'), null, ESSENCE))).toBe('enter-mine');
    });

    test('in the essence era no Pot is fetched: one held says the quest is at its start', () => {
        const i = plan.phases.indexOf(phase('refit'));
        expect(JSON.stringify(planParams(plan).phases[i]?.params)).not.toMatch(/Pot/);
    });

    const OPEN =
        'I returned to the temple and found the real Drezel locked in a makeshift cell upstairs, guarded by a vampire. I used a key from the monument to open the cell door';
    const VAMPIRE = says(`${OPEN} but I still have to do something about that vampire`);
    const TRAPPED = says(
        `${OPEN} and used Holy Water to trap the vampire in his coffin. I should speak to Drezel again`,
    );
    const again = dead.inv('Pot').inv('Bucket', 1, { id: 1925 });
    const top = { x: 3412, z: 3488, level: 2 };

    test('with the cell open the water is fetched and poured, and no key', () => {
        expect(picks(viewOf(again, null, VAMPIRE))).toBe('fill');
        const murky = dead.inv('Pot').inv('Bucket', 1, { id: 2953 });
        expect(picks(viewOf(murky, null, VAMPIRE))).toBe('enter-temple');
        expect(picks(viewOf(murky.player({ at: top }), null, VAMPIRE))).toBe('bless');
        // a key the death left is no reason to go to the door or the monument
        const keyed = murky.inv('Iron key', 1, { id: 2945 }).player({ at: top });
        expect(picks(viewOf(keyed, null, VAMPIRE))).toBe('bless');
        // the journal read at the start still says so after the water is poured
        expect(picks(viewOf(again.player({ at: top }), null, VAMPIRE, ['pour']))).toBe('cell-7');
    });

    test('with the vampire trapped only Drezel is left to talk to, upstairs', () => {
        expect(picks(viewOf(again, null, TRAPPED))).toBe('enter-temple');
        expect(picks(viewOf(again.player({ at: top }), null, TRAPPED))).toBe('cell-7');
    });

    test('in the cell the marker goes only once Drezel has been talked to, not after a talk that failed', () => {
        const cell = again.player({ at: { x: 3417, z: 3490, level: 2 } });
        const failed = { phase: 'cell-7', status: 'failed' as const, reason: 'talk' };
        expect(picks(viewOf(cell, null, TRAPPED))).toBe('cell-7');
        expect(picks(viewOf(cell, failed, TRAPPED))).toBe('cell-7');
        // a dialog that closes early ends the talk done all the same
        expect(picks(viewOf(cell, { ...failed, status: 'done' }, TRAPPED, ['cell-7']))).toBe('cell-7');
        const MEET = ['is trapped for good. I will meet you', 'down by the monument.'];
        expect(picks(viewOf(cell.recentDialog(MEET), null, TRAPPED))).toBe('drop-marker');
        const freed = says(
            `${OPEN} and used Holy Water to trap the vampire in his coffin. I should head downstairs to the monument`,
        );
        expect(picks(viewOf(cell, null, freed))).toBe('drop-marker');
    });

    test('the Pot dropped by the plan itself after an early journal is no death', () => {
        const w = dead.player({ at: { x: 3440, z: 9895 } });
        expect(picks(viewOf(w, null, DOG, ['drop-marker']))).toBe('leave-dungeon');
    });
});
