// Goblin Diplomacy (server/content/scripts/quests/quest_gobdip, areas/area_draynor/scripts/aggie.rs2,
// area_falador/scripts/wyson_the_gardener.rs2, area_port_sarim/scripts/bartender.rs2):
//   3 Goblin mail (Lumbridge goblins) -> 2 Onions (Lumbridge field) -> 3 Redberries (ground spawns SE Varrock)
//   -> 2 Woad leaves (Wyson, Falador park, 20 gp) -> Aggie in Draynor makes red, yellow and blue dye (5 gp each, by
//   dialog) -> red on yellow = orange dye -> orange and blue dye onto two mails -> Bartender in Port Sarim starts the
//   quest -> Wartface/Bentnoze: pick-a-colour, then hand in orange, blue and last the plain (brown) mail.
// Start state: 35+ coins, a weapon, food. Restart-safe: phases come from the held items, the quest tab and the
// position (the plain mail is handed in only when it is the last mail held and the bot stands at the generals).
// The Varrock leg avoids the stone circle dark wizards (learnings/hazards.md) via (3260,3335).
import {
    all,
    any,
    type Cond,
    fight,
    get,
    go,
    inv,
    mix,
    not,
    posX,
    posZ,
    questSteps,
    started,
    talk,
    task,
    total,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import pick from '@conductor/tasks/pick';

const ID = 'gobdip';
const on = started(ID);
const GENERALS = who(/General Wartface/, [2957, 3511, 4, 0]);
const AGGIE = who(/Aggie/, [3086, 3259, 3, 0]);
const atGenerals = within(2957, 3511, 20, 0);

const plain = inv('Goblin mail');
const orange = inv('Orange goblin mail');
const blue = inv('Blue goblin mail');
const mails = total(plain, orange, blue);
// Ingredients are gathered only with all three mails held and nothing handed in yet (a hand-in lowers the count).
const gathering = mails.is(3);
const allColours = all(orange.some, blue.some, plain.some);
// What each colour still needs: raw ingredients, or its dye / mail already made.
const hasRed = any(inv('Redberries').ge(3), 'Red dye', 'Orange dye', orange.some);
const hasYellow = any(inv('Onion').ge(2), 'Yellow dye', 'Orange dye', orange.some);
const hasBlue = any(inv('Woad leaf').ge(2), 'Blue dye', blue.some);
const coins = inv('Coins');

/** Aggie makes one dye; once every colour's ingredients are held (one visit). */
const dye = (colour: 'red' | 'yellow' | 'blue', from: Cond) =>
    talk(
        `aggie-${colour}`,
        AGGIE,
        [hasRed, hasYellow, hasBlue, from, `!${colour[0]!.toUpperCase()}${colour.slice(1)} dye`, coins.ge(5)],
        { ch: ['dyes for me', `make ${colour} dye`, `make me some ${colour} dye`], skip: true },
    );

export default questSteps(ID, {
    name: 'goblin-diplomacy',
    description:
        'Goblin Diplomacy: 3 goblin mails, onions, redberries, woad, Aggie dyes, dye two mails, start at the Port Sarim bartender, hand orange, blue, brown to the goblin generals.',
    // The dyed mails gathered; fetching more of the same does not count.
    flags: {
        red: hasRed,
        yellow: hasYellow,
        blue: hasBlue,
        orange: orange.some,
        bluemail: blue.some,
        mails: gathering,
    },
    steps: [
        // The last mail (plain = brown) once orange and blue are in: the only state with one plain mail at the generals.
        talk('turnin-brown', GENERALS, [on, mails.is(1), plain.is(1), atGenerals], { skip: 6 }),
        // With all three colours held the quest is at stage 1 (or 2 after a restart: then this talk hands in the
        // orange mail and ends early, which is fine).
        talk('generals-pick', GENERALS, [on, allColours], { ch: ['pick an armour colour'], skip: 6 }),
        talk('turnin-dyed', GENERALS, [on, any(orange.some, blue.some)], { skip: 6 }),
        talk('start', who(/Bartender/, [3045, 3257, 3, 0]), [v => v.quest(ID) === 'none', allColours], {
            ch: ['Not very busy'],
        }),
        mix('dye-orange', 'Orange dye', 'Goblin mail', 'Orange goblin mail', ['Orange dye', 'Goblin mail']),
        mix('dye-blue', 'Blue dye', 'Goblin mail', 'Blue goblin mail', ['Blue dye', 'Goblin mail']),
        mix('mix-orange', 'Red dye', 'Yellow dye', 'Orange dye', ['Red dye', 'Yellow dye']),
        dye('red', inv('Redberries').ge(3)),
        dye('yellow', inv('Onion').ge(2)),
        dye('blue', inv('Woad leaf').ge(2)),

        // --- the ingredients ---
        task('onions', pick, { loc: 'Onion', item: 'Onion', count: 2, area: { x: 3190, z: 3267, radius: 8 } }, [
            gathering,
            not(hasYellow),
        ]),
        go(
            'to-berries',
            { x: 3268, z: 3364, level: 0 },
            [gathering, not(hasRed), hasYellow, not(within(3272, 3370, 14, 0))],
            {
                tol: 4,
                p: { waypoints: [{ x: 3260, z: 3335 }] },
            },
        ),
        get('berries', [3272, 3370, 10], [{ item: 'Redberries', count: 3 }], [gathering, not(hasRed), hasYellow]),
        // Back west by the Lumbridge-Draynor road, not along z 3376 past the stone circle.
        go(
            'to-draynor',
            { x: 3092, z: 3268, level: 0 },
            [gathering, hasRed, hasYellow, not(hasBlue), posX.gt(3130), posZ.gt(3300)],
            {
                tol: 6,
                p: { waypoints: [{ x: 3260, z: 3335 }] },
            },
        ),
        talk('woad', who(/Wyson/, [3027, 3379, 4, 0]), [gathering, hasRed, hasYellow, not(hasBlue), coins.ge(20)], {
            ch: ['looking for woad', '20 coins'],
            skip: 4,
        }),
        // Goblin mail: only while nothing is dyed or handed in.
        fight(
            'mails',
            'Goblin',
            [3254, 3236, 20],
            [mails.lt(3), orange.none, blue.none, not(all(plain.is(1), atGenerals))],
            {
                p: {
                    food: ['Salmon', 'Trout', 'Tuna', 'Lobster', 'Swordfish'],
                    loot: ['Goblin mail'],
                    lootMakeRoom: 'eat',
                    skill: 'Strength',
                    allowMaxed: true,
                },
                until: mails.ge(3),
            },
        ),
    ],
});
