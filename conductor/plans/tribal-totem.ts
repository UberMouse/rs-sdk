// Tribal Totem (server/content/scripts/quests/quest_totem, quest id totem, varp totemquest 0-5). Kangai Mau (Brimhaven pub,
// ~(2791,3182)) starts it; the ship to Ardougne (Customs officer, 30 coins). At the RPDT depot (east Ardougne, ~(2650,3272))
// the horn crate (2650,3273) gives a label (Investigate), the label is used on the teleport crate (2650,3271), the RPDT
// employee is asked when the crate is delivered, and Wizard Cromperty (2683,3326) teleports the player to the crate's
// delivery address: inside Handelmort Mansion (2638,3321). The mansion's combination door (2634,3323) takes the fixed word
// KURT (combolock task); the stairs (2631,3322) are trapped unless Investigated first (Thieving 21), then Climb-up; the
// chest upstairs (2638,3324, level 1) is Opened then Searched for the totem; Kangai Mau takes it (ship back first).
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, F, interactUse, locOp, openLoc, stairs, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { hasId as has, lvl, px, pz, ran, started as questStarted } from '@conductor/plans/lib/view';
import combolock from '@conductor/tasks/combolock';

const ID = 'totem';
const TOTEM = 1857;
const LABEL = 1858;
const brimhaven = (v: PlanView) => px(v) >= 2740;
const ardougne = (v: PlanView) => px(v) < 2740;
/** On a ship's deck (level 1 at a quay), not upstairs in the mansion (x 2631). */
const onDeck = (v: PlanView) => lvl(v) === 1 && px(v) >= 2670;
const inMansion = (v: PlanView) => lvl(v) === 0 && px(v) >= 2625 && px(v) <= 2645 && pz(v) >= 3315;
const upstairs = (v: PlanView) => lvl(v) === 1 && px(v) >= 2625 && px(v) <= 2645;
const started = (v: PlanView) => questStarted(v, ID);
const R = F(6);
const M3 = { maxFails: 3 };
const M4 = { maxFails: 4 };

const KANGAI = { npc: '^Kangai Mau$', at: at(2791, 3182, 3) };
const gangplank = (name: string, x: number, z: number, when: (v: PlanView) => boolean) =>
    locOp(name, '^Gangplank$', 'Cross', undefined, when, M3, { tile: tile(x, z, 1) });
const AT_STAIRS = at(2631, 3325, 1, 0);

export default questPlan(ID, {
    name: 'tribal-totem',
    description:
        'Tribal Totem: Kangai Mau, ship to Ardougne, RPDT crate label swapped, Cromperty teleport into Handelmort Mansion, KURT door, trapped stairs searched, chest, ship back, Kangai Mau.',
    // The quest tab, the totem and its label, and the side of the sea or the mansion floor the bot is on.
    progress: v =>
        [
            v.quest(ID),
            has(v, LABEL) ? 'label' : '',
            has(v, TOTEM) ? 'totem' : '',
            inMansion(v) ? 'mansion' : upstairs(v) ? 'upstairs' : brimhaven(v) ? 'brimhaven' : 'ardougne',
        ].join('|'),
    phases: [
        talkTo('finish', { ...KANGAI }, v => has(v, TOTEM) && brimhaven(v) && lvl(v) === 0, M4),
        gangplank('disembark-brimhaven', 2774, 3234, v => onDeck(v) && brimhaven(v)),
        locOp('down', '^Stair', '^Climb-down$', undefined, v => has(v, TOTEM) && upstairs(v), M3, {
            tile: tile(2631, 3322, 1),
        }),
        walk(
            'leave',
            { x: 2679, z: 3275, level: 0 },
            v => has(v, TOTEM) && px(v) >= 2625 && px(v) <= 2645 && pz(v) >= 3315,
            M3,
            { tolerance: 3, minFood: 0 },
        ),
        talkTo(
            'sail-home',
            { npc: '^Captain Barnaby$', at: at(2679, 3275, 3) },
            v => has(v, TOTEM) && ardougne(v) && lvl(v) === 0,
            M4,
            { choices: ['Yes please'], travels: true },
        ),
        walk(
            'to-chest',
            { x: 2638, z: 3323, level: 1 },
            v => upstairs(v) && v.runs('to-chest') === 0 && !has(v, TOTEM),
            M3,
            { tolerance: 1, minFood: 0 },
        ),
        // The chest: Open turns it into the open chest, whose Search lags the Open (a failing Search first).
        locOp('search-chest', '^Chest$', '^Search$', undefined, v => ran(v, 'step-back') && !has(v, TOTEM), R),
        // A step away and back lets the open chest's Search show (it lags the Open by more than 10 s standing still).
        walk(
            'step-back',
            { x: 2638, z: 3321, level: 1 },
            v => ran(v, 'open-chest') && v.runs('step-back') === 0 && !has(v, TOTEM),
            R,
            { tolerance: 1, minFood: 0 },
        ),
        openLoc(
            'open-chest',
            '^Chest$',
            undefined,
            v => ran(v, 'to-chest') && v.runs('open-chest') === 0 && !has(v, TOTEM),
            R,
        ),
        stairs(
            'climb',
            '^Stairs$',
            '^Climb-up$',
            AT_STAIRS,
            v => ran(v, 'trap') && v.runs('climb') === 0 && lvl(v) === 0 && !has(v, TOTEM),
            M3,
        ),
        locOp('trap', '^Stairs$', '^Investigate$', AT_STAIRS, v => ran(v, 'door') && v.runs('trap') === 0, M3),
        phase(
            combolock,
            { door: 'tribal' },
            { name: 'door', when: v => inMansion(v) && ran(v, 'approach') && v.runs('door') === 0, ...M3 },
        ),
        walk('approach', { x: 2634, z: 3322, level: 0 }, v => inMansion(v) && v.runs('approach') === 0, M3, {
            tolerance: 1,
            minFood: 0,
        }),
        talkTo(
            'teleport',
            { npc: '^Wizard Cromperty$', at: at(2683, 3326, 3) },
            v => ran(v, 'employee') && v.runs('teleport') === 0,
            M3,
            { choices: ['So what have you invented', 'Can I be teleported', 'Yes, that sounds good'] },
        ),
        talkTo(
            'employee',
            { npc: '^RPDT employee$', at: at(2645, 3274, 4) },
            v => ran(v, 'mark') && v.runs('employee') === 0,
            M4,
            { choices: ['when are you going to deliver'] },
        ),
        interactUse('mark', { id: LABEL }, '^Crate$', undefined, v => has(v, LABEL) && v.runs('mark') === 0, M3, {
            tile: tile(2650, 3271, 0),
        }),
        locOp(
            'label',
            '^Crate$',
            '^Investigate$',
            at(2649, 3273, 2),
            v => started(v) && ardougne(v) && lvl(v) === 0 && !has(v, LABEL) && v.runs('mark') === 0,
            M3,
            { tile: tile(2650, 3273, 0) },
        ),
        gangplank('disembark-ardougne', 2683, 3269, v => onDeck(v) && ardougne(v)),
        talkTo(
            'sail-out',
            { npc: '^Customs officer$', at: at(2772, 3228, 3) },
            v => started(v) && brimhaven(v) && lvl(v) === 0 && !has(v, TOTEM),
            M4,
            { choices: ['Can I journey', 'Search away', '^Ok'], travels: true },
        ),
        talkTo('start', KANGAI, v => v.quest(ID) === 'none', M3, {
            choices: ["I'm in search of adventure", 'Ok, I will get it back'],
        }),
    ],
});
