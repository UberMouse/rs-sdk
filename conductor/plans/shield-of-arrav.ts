// Shield of Arrav for the main account, in the Phoenix Gang (quest id blackarmgang; wiki/quests/shield-of-arrav.md):
// Reldo, the book, Reldo, Baraek (20 coins), Straven, Jonny the Beard's report, Straven (joined, the weapon store's key),
// the half shield in the hideout, both handed to the partner (plans/shield-of-arrav-partner.ts), a certificate back from
// him before the king, King Roald.
//
// The stage is read from the journal. Joined, the pack says the rest: key and half still to hand over, or neither, which
// is after it. An account that lost both looks the same, so a certificate that does not come sends it back to Straven
// for a new key, and it and the partner take turns at the two places until they meet.
// In a route it is two calls: plans/shield-of-arrav-first.ts ends with the first deal, and this one, any time later, goes to
// the throne room for the second. Room for the book, the report, the key, the half and the certificate it makes at a bank.
// Needs 20 coins, and a weapon for Jonny (level 2). The wait for the partner is bounded, by PARTNER_TICKS as his
// is: the plan then fails at `certificate` or `hand-half` with code no-partner, and can be run again any time later.
import { stageStale } from '@conductor/lib/quest-stage';
import { AT_KING, AT_STORE, CERTIFICATE, HALF_AND_KEY, holds, ID, KEEP, shows } from '@conductor/plans/lib/arrav';
import {
    all,
    did,
    any,
    bank,
    begun,
    type Cond,
    cont,
    dialogOpen,
    down,
    up,
    posZ,
    fight,
    fightFirst,
    fromBank,
    roomFor,
    inBox,
    inv,
    not,
    op,
    open,
    questSteps,
    ran,
    search,
    stage,
    started,
    talk,
    task,
    who,
    written,
} from '@conductor/plans/lib/quest-steps';
import { PARTNER_NO_GAIN, partnerItemId, patience } from '@conductor/lib/partner';
import handOver from '@conductor/tasks/hand-over';
import journal from '@conductor/tasks/journal';
import read from '@conductor/tasks/read';

/** The phases that move the stage. */
const MOVERS = ['reldo-start', 'read-book', 'reldo-book', 'baraek', 'straven-offer', 'straven-report'];
// The Phoenix side of the journal: its varp is none of the stages quest-stage.ts knows.
const toBook = written(ID, /hidden in one of the books/i);
const toReldo = written(ID, /I should ask \S*Reldo/i);
const toBaraek = written(ID, /Reldo told me that the fur trader/i);
const toStraven = written(ID, /I should find them and join/i);
const joined = written(ID, /allowed me to join/i);
const toJonny = all(written(ID, /join the Gang in return for killing/i), not(joined));

const RELDO = who('Reldo', [3209, 3495, 4, 0]);
const STRAVEN = who('Straven', [3246, 9781, 2, 0]);
const report = inv('Scroll');
const key = holds('phoenixkey2');
const half = holds('arravshield1');
const certificate = holds('arravcertificate');
/** South of Straven's door. */
const inHideout = inBox(3225, 3256, 9740, 9779);
const CHEST = [3235, 9761, 0] as const;
const below = posZ.gt(6400);
const LADDER = { on: [3244, 3383, 0] as const };
const DOOR = { on: [3247, 9779, 0] as const };

// The two places by turns: the store first while there is something to give, the king first when there is not.
// A first wait that ends is taken up again: he is late, and at the king he has nothing to give yet.
const giveTurn: Cond = v => ran('certificate')(v) === 0 || ran('hand-half')(v) <= ran('certificate')(v);
const askTurn: Cond = v => ran('certificate')(v) <= ran('straven-key')(v);

const HALF_TICKS = 600;
const CERTIFICATE_TICKS = 1500;

/** The first deal may still be ahead. */
const firstDeal = all(joined, certificate.none, did('hand-half').none);
/** Joined, and the key or the half still to be had there. */
const wantsIn = all(
    joined,
    certificate.none,
    any(all(key.some, half.none), all(key.none, not(askTurn)), all(key.none, half.some)),
);

/** The first deal is made: the key and the half are the partner's, or lost, which looks the same. */
export const dealt = all(joined, key.none, half.none, certificate.none);

const room = roomFor({
    keep: KEEP,
    ahead: [
        [1, all(any(not(begun(ID)), toBook), inv('Book').none)],
        [1, all(any(not(begun(ID)), toBook, toReldo, toBaraek), inv('Coins').none)],
        // Jonny's report, whose slot the store's key takes, and the half.
        [2, any(not(begun(ID)), toBook, toReldo, toBaraek, toStraven, toJonny)],
        [1, all(dealt, askTurn)],
        [1, all(joined, certificate.none, key.none, not(all(dealt, askTurn)))],
        [1, all(joined, certificate.none, half.none, not(all(dealt, askTurn)))],
    ],
});

export default questSteps(ID, {
    name: 'shield-of-arrav',
    description:
        'Shield of Arrav in the Phoenix Gang, with a partner account in the Black Arm Gang (shield-of-arrav-partner): gives him the weapon store key and the Phoenix half, gets a certificate back.',
    // Not `skip`: most steps have no other beside them, and the plan would end on the first failure.
    fails: { retry: 6 },
    maxIdlePhases: patience(HALF_TICKS) + 5,
    noGain: PARTNER_NO_GAIN,
    flags: {
        book: toReldo,
        baraek: toBaraek,
        straven: toStraven,
        jonny: toJonny,
        joined,
        report: report.some,
        half: half.some,
        certificate: certificate.some,
    },
    steps: [
        cont('dialog', dialogOpen, { skip: true }),
        fightFirst(ID),
        task('journal-read', journal, { quest: ID }, [started(ID), stageStale(ID, MOVERS)], { retry: 6 }),
        fromBank(
            'reldo-start',
            {
                certificate: { item: 'Certificate', id: partnerItemId('arravcertificate'), wanted: dealt },
                key: { item: 'Key', id: partnerItemId('phoenixkey2'), wanted: firstDeal },
                half: { item: 'Broken shield', id: partnerItemId('arravshield1'), wanted: firstDeal },
            },
            KEEP,
            not(below),
        ),
        room.steps(not(below)),
        talk('king', who('King Roald', [3222, 3475, 4, 0]), certificate.some),
        talk('reldo-start', RELDO, not(begun(ID)), { ch: ["I'm in search of a quest"] }),
        stage(
            toBook,
            task('read-book', read, { item: '^Book$', lastPage: 'Shield of Arrav' }, inv('Book').some),
            op('take-book', 'Bookcase', 'Check', [3212, 3494, 2, 0], inv('Book').none, {
                on: [3212, 3493, 0],
                obtains: ['Book'],
            }),
        ),
        talk('reldo-book', RELDO, toReldo),
        stage(
            toBaraek,
            bank('fare', undefined, { take: [{ item: 'Coins', count: 20 }] }, inv('Coins').lt(20)),
            talk('baraek', who('Baraek', [3218, 3434, 3, 0]), inv('Coins').ge(20), {
                ch: ['Can you tell me where I can find the Phoenix Gang', 'Have 20 gold coins'],
            }),
        ),
        // The hideout's ladder is on no walk's map: down when Straven or his chest is next, up when neither is.
        down('hideout-down', [3243, 3382, 1], [not(below), any(toStraven, all(toJonny, report.some), wantsIn)], LADDER),
        up(
            'hideout-up',
            [3244, 9782, 2],
            [below, not(inHideout), any(all(toJonny, report.none), all(joined, any(room.short, not(wantsIn))))],
        ),
        talk('straven-offer', STRAVEN, toStraven, {
            ch: ['I know who you are', "I'd like to offer you my services"],
        }),
        stage(
            toJonny,
            talk('straven-report', STRAVEN, report.some),
            fight('jonny', 'Jonny the beard', [3223, 3395, 10], report.none, {
                // The report lies there some ticks after the kill, and only the fight that made it may take it.
                p: { loot: ['Scroll'] },
                until: report.some,
                skip: 6,
            }),
        ),
        stage(
            [joined, certificate.none],
            // Out of the gang's rooms first: no walk knows that door.
            open('hideout-out', 'Door', [3247, 9779, 1], [inHideout, any(half.some, key.none, room.short)], DOOR),
            task(
                'hand-half',
                handOver,
                { area: AT_STORE, give: [...HALF_AND_KEY], waitTicks: HALF_TICKS },
                [not(below), key.some, half.some, giveTurn],
                // Again at once: before the first look for a certificate there is no other place to be.
                { retry: patience(HALF_TICKS) },
            ),
            stage(
                [key.some, half.none],
                open('hideout-in', 'Door', [3247, 9780, 1], not(inHideout), DOOR),
                open('chest', 'Chest', [3235, 9762, 1], not(shows(CHEST, 'Search')), { on: CHEST }),
                search('search-chest', 'Chest', [3235, 9762, 1], shows(CHEST, 'Search'), {
                    on: CHEST,
                    obtains: ['Broken shield'],
                }),
            ),
            task(
                'certificate',
                handOver,
                { area: AT_KING, get: [...CERTIFICATE], waitTicks: CERTIFICATE_TICKS },
                [not(below), any(all(key.none, half.none, askTurn), all(key.some, half.some, not(giveTurn)))],
                // One for each death on either side that took a key or a half, and the partner's own delays.
                { skip: patience(CERTIFICATE_TICKS) },
            ),
            talk('straven-key', STRAVEN, key.none, { obtains: ['Key'] }),
        ),
    ],
});
