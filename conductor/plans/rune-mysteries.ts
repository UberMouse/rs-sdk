// Rune Mysteries (wiki/quests/rune-mysteries.md) as talk phases, chosen from the inventory so it resumes
// at any stage: Duke Horacio (Lumbridge castle, 2nd floor) gives the air talisman; Sedridor (Wizards' Tower
// basement, via the ground floor ladder, never upstairs: a lesser demon lives on the top floor) takes it and
// gives the research package; Aubury (Varrock rune shop) takes the package, and on a second talk gives the
// research notes; Sedridor takes the notes: the quest is complete and the talisman comes back.
// While at Aubury it also buys what the Waterfall Quest's 6 air, 6 earth and 6 water runes are short of (4 gp each at his
// default stock), so that quest needs no trip to Betty: they ride in the pack to the next bank run. The coins are taken from
// the bank first (the pack holds none on the fresh route), which also shows which runes the bank already holds. Skipped once
// Waterfall has begun.
// Dialog texts from server/content/scripts/areas/{area_lumbridge/duke_horacio,area_wizard_tower/sedridor,area_varrock/aubury}.rs2.
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    bank,
    did,
    inv,
    questSteps,
    ran,
    raw,
    staged,
    started,
    talk,
    upTo,
    who,
} from '@conductor/plans/lib/quest-steps';
import shop from '@conductor/tasks/shop';

// The NPC names are unanchored patterns, as the plan always matched them.
const duke = who(/Duke Horacio/, { x: 3211, z: 3221, level: 1 });
const sedridor = who(/Sedridor/, { x: 3104, z: 9570, level: 0, tolerance: 2 });
const aubury = who(/Aubury/, { x: 3252, z: 3402, tolerance: 2 });
const notes = inv(/^notes$/i);
const pkg = inv('Research package');
const RUNES = ['Air rune', 'Earth rune', 'Water rune'];
const RUNE_COUNT = 6;
const RUNE_COINS = 100;
const runeShortfall = (v: PlanView) =>
    RUNES.map(item => ({ item, count: RUNE_COUNT - v.inv(item) - (v.bank(item) ?? 0) })).filter(r => r.count > 0);
const wantsRunes = (v: PlanView) => v.quest('waterfall') === 'none' && runeShortfall(v).length > 0;
const nearAubury = (v: PlanView) => v.within({ x: 3252, z: 3402, radius: 10 });

export default questSteps('runemysteries', {
    name: 'rune-mysteries',
    description:
        'Rune Mysteries: Duke Horacio -> Sedridor -> Aubury (package, then notes) -> Sedridor, buying the Waterfall runes there; resumes from the inventory.',
    // The quest tab and the item handed on: talisman, package, notes.
    fails: { retry: 3 },
    flags: { talisman: 'Air talisman', package: 'Research package', notes: notes.some },
    steps: [
        // Coins for the Waterfall runes, before the first talk: the fresh route starts this beside the Edgeville bank.
        bank(
            'rune-coins',
            undefined,
            { take: [upTo('Coins', RUNE_COINS)] },
            [v => v.runs('rune-coins') === 0, v => v.coins < RUNE_COINS, wantsRunes, did('duke').none],
            { skip: 1 },
        ),
        // Before Sedridor, while the bot is still beside the shop.
        raw(c =>
            phase(shop, v => ({ npc: 'Aubury', at: { x: 3253, z: 3402 }, buy: runeShortfall(v) }), {
                name: 'waterfall-runes',
                when: staged(c, notes.some, wantsRunes, nearAubury, v => v.coins >= RUNE_COINS / 2),
                onFail: 'continue',
                maxFails: 2,
            }),
        ),
        // The finish: Sedridor takes the notes (no choices) and completes the quest.
        talk('sedridor-notes', sedridor, notes.some),
        // Aubury has the package: talk again for his notes.
        talk('aubury-notes', aubury, [ran('aubury-package').some, pkg.none, notes.none], { obtains: ['Notes'] }),
        talk('aubury-package', aubury, pkg.some, { ch: ['sent here with a package'] }),
        talk('sedridor-talisman', sedridor, ['Air talisman', did('sedridor-talisman').none], {
            ch: ['looking for the head wizard', 'Ok, here you are', 'Yes, certainly'],
        }),
        // Begun with nothing in hand: a restart forgot aubury-package and he holds the notes, or the notes were lost and he has
        // duplicates. At any other stage he opens his shop menu and the talk fails: Sedridor is asked next.
        // Not after a talk cut with the talisman handed over: Sedridor, beside the bot, still has the package to give.
        talk(
            'aubury-again',
            aubury,
            [
                started('runemysteries'),
                '!Air talisman',
                ran('aubury-again').lt(2),
                v => !(v.lastFailed('sedridor-talisman') && v.runs('sedridor-again') === 0),
            ],
            { obtains: ['Notes'], skip: 3 },
        ),
        // He declined: a lost package is replaced (no choice, so the talk fails with it in the pack), and a package not yet
        // accepted is offered again. The Duke is for a lost talisman.
        talk('sedridor-again', sedridor, [started('runemysteries'), '!Air talisman', ran('sedridor-again').none], {
            ch: ['Yes, certainly'],
            obtains: ['Research package'],
            skip: 3,
        }),
        // The quest begun and the talisman lost: he gives another, with nothing to accept.
        talk('duke-again', duke, started('runemysteries'), { ch: ['quests for me'], obtains: ['Air talisman'] }),
        // With a full pack he drops it (agility-99 can end on 24 fish and the teleport runes): `obtains` frees a slot.
        talk('duke', duke, { ch: ['quests for me', 'Sure, no problem'], obtains: ['Air talisman'] }),
    ],
});
