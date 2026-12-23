// Tribal Totem (server/content/scripts/quests/quest_totem, quest id totem, varp totemquest 0-5). Kangai Mau (Brimhaven pub,
// ~(2791,3182)) starts it; the ship to Ardougne (Customs officer, 30 coins). At the RPDT depot (east Ardougne, ~(2650,3272))
// the horn crate (2650,3273) gives a label (Investigate), the label is used on the teleport crate (2650,3271), the RPDT
// employee is asked when the crate is delivered, and Wizard Cromperty (2683,3326) teleports the player to the crate's
// delivery address: inside Handelmort Mansion (2638,3321). The mansion's combination door (2634,3323) takes the fixed word
// KURT (combolock task); the stairs (2631,3322) are trapped unless Investigated first (Thieving 21), then Climb-up; the
// chest upstairs (2638,3324, level 1) is Opened then Searched for the totem; Kangai Mau takes it (ship back first).
import {
    all,
    begun,
    type Cond,
    floor,
    go,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    did,
    ran,
    stage,
    stairs,
    started,
    talk,
    task,
    use,
    who,
} from '@conductor/plans/lib/quest-steps';
import { hasId } from '@conductor/plans/lib/view';
import combolock from '@conductor/tasks/combolock';

const ID = 'totem';
const TOTEM = 1857;
const LABEL = 1858;
const totem: Cond = v => hasId(v, TOTEM);
const label: Cond = v => hasId(v, LABEL);
const brimhaven = posX.ge(2740);
const ardougne = posX.lt(2740);
const mansionX = [posX.ge(2625), posX.le(2645)];
/** On a ship's deck (level 1 at a quay), not upstairs in the mansion (x 2631). */
const onDeck = all(floor(1), posX.ge(2670));
const inMansion = all(floor(0), ...mansionX, posZ.ge(3315));
const upstairs = all(floor(1), ...mansionX);

const KANGAI = who('Kangai Mau', [2791, 3182, 3]);
const gangplank = (name: string, x: number, z: number, when: Cond[]) =>
    op(name, 'Gangplank', /Cross/, undefined, when, { on: [x, z, 1] });
const AT_STAIRS = [2631, 3325, 1, 0] as const;
const noFood = { minFood: 0 };

export default questSteps(ID, {
    name: 'tribal-totem',
    description:
        'Tribal Totem: Kangai Mau, ship to Ardougne, RPDT crate label swapped, Cromperty teleport into Handelmort Mansion, KURT door, trapped stairs searched, chest, ship back, Kangai Mau.',
    fails: { retry: 3 },
    // The quest tab, the totem and its label, and the side of the sea or the mansion floor the bot is on.
    progress: v =>
        [
            v.quest(ID),
            label(v) ? 'label' : '',
            totem(v) ? 'totem' : '',
            inMansion(v) ? 'mansion' : upstairs(v) ? 'upstairs' : brimhaven(v) ? 'brimhaven' : 'ardougne',
        ].join('|'),
    steps: [
        talk('finish', KANGAI, [totem, brimhaven, floor(0)], { retry: 4 }),
        gangplank('disembark-brimhaven', 2774, 3234, [onDeck, brimhaven]),
        op('down', '^Stair', 'Climb-down', undefined, [totem, upstairs], { on: [2631, 3322, 1] }),
        go('leave', { x: 2679, z: 3275, level: 0 }, [totem, ...mansionX, posZ.ge(3315)], { tol: 3, p: noFood }),
        talk('sail-home', who('Captain Barnaby', [2679, 3275, 3]), [totem, ardougne, floor(0)], {
            retry: 4,
            ch: ['Yes please'],
            p: { travels: true },
        }),
        stage(
            not(totem),
            go('to-chest', { x: 2638, z: 3323, level: 1 }, [upstairs, did('to-chest').none], { tol: 1, p: noFood }),
            // The chest: Open turns it into the open chest, whose Search lags the Open (a failing Search first).
            op('search-chest', 'Chest', 'Search', undefined, ran('step-back').some, { skip: 6 }),
            // A step away and back lets the open chest's Search show (it lags the Open by more than 10 s standing still).
            go('step-back', { x: 2638, z: 3321, level: 1 }, [ran('open-chest').some, ran('step-back').none], {
                skip: 6,
                tol: 1,
                p: noFood,
            }),
            open('open-chest', 'Chest', undefined, [did('to-chest').some, ran('open-chest').none], { skip: 6 }),
            stairs('climb', 'Stairs', 'Climb-up', AT_STAIRS, [did('trap').some, did('climb').none, floor(0)]),
        ),
        op('trap', 'Stairs', 'Investigate', AT_STAIRS, [did('door').some, did('trap').none]),
        task('door', combolock, { door: 'tribal' }, [inMansion, did('approach').some, did('door').none]),
        go('approach', { x: 2634, z: 3322, level: 0 }, [inMansion, did('approach').none], { tol: 1, p: noFood }),
        talk('teleport', who('Wizard Cromperty', [2683, 3326, 3]), [did('employee').some, did('teleport').none], {
            ch: ['So what have you invented', 'Can I be teleported', 'Yes, that sounds good'],
        }),
        talk('employee', who('RPDT employee', [2645, 3274, 4]), [did('mark').some, did('employee').none], {
            retry: 4,
            ch: ['when are you going to deliver'],
        }),
        use('mark', { id: LABEL }, 'Crate', undefined, [label, did('mark').none], { on: [2650, 3271, 0] }),
        op(
            'label',
            'Crate',
            'Investigate',
            [2649, 3273, 2],
            [started(ID), ardougne, floor(0), not(label), did('mark').none],
            {
                on: [2650, 3273, 0],
            },
        ),
        gangplank('disembark-ardougne', 2683, 3269, [onDeck, ardougne]),
        talk('sail-out', who('Customs officer', [2772, 3228, 3]), [started(ID), brimhaven, floor(0), not(totem)], {
            retry: 4,
            ch: ['Can I journey', 'Search away', '^Ok'],
            p: { travels: true },
        }),
        talk('start', KANGAI, not(begun(ID)), { ch: ["I'm in search of adventure", 'Ok, I will get it back'] }),
    ],
});
