// The Fremennik Trials (quest id viking; server/content/scripts/quests/quest_viking). Seven trials give one council vote
// each (Brundt wants 7): Swensen's maze, Manni's drinking contest (cheat route), Olaf's lyre, Thorvald's Koschei (unarmed,
// the fourth form's killing blow is a fake death that still counts), Peer's riddle house, Sigmund's trading chain and
// Sigli's Draugen (stub: needs the locate task).
// The client sees no stage numbers, and most trial dialogs leave no item behind, so progress rides on a LEDGER: a stack
// of Bones in the pack, one dropped at each finished step (the count is the stage; a restart reads it back). Phase 1
// (Rellekka, empty hands, because Thorvald's arena and Peer's house refuse weapons, armour, logs and, for Peer, any
// item) carries 10 Bones and 12 Lobster; Peer's deposit spell banks the whole pack, so phase 2 starts at the Seers'
// bank, which hands out the tools and a fresh ledger.
import type { PlanView } from '@conductor/lib/plan';
import type { Who } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    ask,
    bank,
    begun,
    type Cond,
    cont,
    dialogOpen,
    down,
    drop,
    fight,
    floor,
    get,
    give,
    go,
    type If,
    inBox,
    inCombat,
    inv,
    item,
    ledger,
    mix,
    not,
    one,
    op,
    open,
    packed,
    questSteps,
    rep,
    said,
    stack,
    stage,
    talk,
    task,
    tick,
    total,
    unsaid,
    up,
    use,
    wear,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { px, pz } from '@conductor/plans/lib/view';
import bankTask from '@conductor/tasks/bank';
import combolock from '@conductor/tasks/combolock';
import locate from '@conductor/tasks/locate';

const ID = 'viking';

const B = ledger('Bones');
const L = ledger('Big bones');

const inMaze: Cond = v => pz(v) > 9900 && pz(v) < 10060 && px(v) > 2620 && px(v) < 2690;
const inArena: Cond = v => floor(2)(v) && pz(v) > 10000;
const prayer = (v: PlanView) => v.state.skills.find(x => x.name === 'Prayer')?.level ?? 0;
const npcNear =
    (name: string, ok: (n: PlanView['state']['nearbyNpcs'][number]) => boolean = () => true): Cond =>
    v =>
        v.state.nearbyNpcs.some(x => x.name === name && ok(x));

// Where the bot stands to talk to each.
const brundt = who('Brundt the Chieftain', [2659, 3669, 3]);
const manni = who('Manni the Reveller', [2660, 3673, 3]);
const olaf = who('Olaf the Bard', [2673, 3683, 3]);
const swensen = who('Swensen the Navigator', [2646, 3660, 3]);
const thorvald = who('Thorvald the Warrior', [2666, 3693, 3]);
const peer = who('Peer the Seer', [2634, 3668, 3]);
const sigmund = who('Sigmund The Merchant', [2641, 3680, 3]);
const sailor = who('Sailor', [2629, 3693, 3]);
const yrsa = who('Yrsa', [2625, 3675, 3]);
const skul = who('Skulgrimen', [2663, 3694, 3]);
const fisher = who('Fisherman', [2641, 3699, 3]);
const thora = who('Thora the Barkeep', [2662, 3673, 3], { option: '^talk[ -]?to$' });
const askeladden = who('Askeladden', [2658, 3660, 3]);
const sigli = who('Sigli the Huntsman', [2660, 3653, 3]);
const lalli = who('Lalli', [2770, 3622, 3]);
const SEERS_BANK = { x: 2727, z: 3493, radius: 4 };
const DRAUGEN = { x: 2695, z: 3620 };
const KOSCHEI = 'Koschei the deathless';
const MERCHANT = ['Merchant'];

const absorbed = said(/absorb the Draugen's essence/i);
const draugenHere = npcNear('The Draugen');
const draugenIdle = npcNear('The Draugen', x => x.distance <= 3);
const hunting = all(B.is(5), not(absorbed));
const mazeDone = said(/finished my maze|genuinely impressed/i);
const koscheiDone = said(/warrior'?s trial|warriors trial/i);
const bardDone = said(/completed the Bard's Trial/i);
const askeladdenSpoke = said(/call itself Askeladden/i);
const lyreAny = stack(/^(Unstrung lyre|Lyre|Enchanted lyre)$/);
const VEG = ['Onion', 'Potato', 'Cabbage'];

// ---- Peer's house (levels 0 and 2 of the footprint x 2628..2639, z 3659..3667), told apart by what the pack holds ----
const house = (level: number) => inBox(2628, 2639, 3659, 3666, level);
const upstairs = house(2);
const nearPeerDoor = inBox(2625, 2641, 3667, 3674, 0);
const peerDone = said(/solved my puzzle so quickly|unlock the door with your key/i);
const disk = inv('Red disk');
const wood = inv('Wooden disk');
const herring = inv('Red herring');
const goop = inv('Sticky red goop');
const lid = inv('Vase lid');
const vase = inv('Vase');
const vaseWater = inv('Vase of water');
const sealed = inv('Sealed vase');
const iceKey = inv('Frozen key');
const seerKey = inv("Seers' key");
const emptyBucket = inv('Empty bucket');
const fullBucket = inv('Full bucket');
const bucket2 = inv('2/5ths full bucket');
const bucket4 = inv('4/5ths full bucket');
const emptyJug = inv('Empty jug');
const fullJug = inv('Full jug');
const jug2 = inv('2/3rds full jug');
const anyJug = stack(/ jug$/);
const anyBucket = stack(/ bucket$/);
const afterLid = total(lid, sealed, iceKey, seerKey).some;
// The water leg is finished once the vase exists (or anything after it).
const waterDone = total(vase, vaseWater, sealed, iceKey, seerKey).some;
const dry = not(waterDone);
const wantEast = any(seerKey.some, all(disk.ge(2), lid.none));
const east0: Cond = v => house(0)(v) && px(v) >= 2635;
// A visible loc at that tile that offers Open and nothing else of an opened one (Search, Shut, Close): a closed
// cupboard or chest. Stale copies of the loc at the same tile are tolerated.
const closed =
    (x: number, z: number): Cond =>
    v => {
        const here = v.state.nearbyLocs.filter(l => l.x === x && l.z === z && l.level === v.state.player?.level);
        return (
            here.some(l => l.options.some(o => /^Open$/i.test(o))) &&
            !here.some(l => l.options.some(o => /^(Search|Shut|Close)$/i.test(o)))
        );
    };
// A loc on level 2 at (x, z), the bot standing at (sx, sz).
type Loc2 = readonly [x: number, z: number, sx: number, sz: number];
const use2 = (name: string, it: string, loc: string, [x, z, sx, sz]: Loc2, w: If) =>
    use(name, it, loc, [sx, sz, 1, 2], w, { on: [x, z, 2] });
const op2 = (name: string, loc: string, option: string, [x, z, sx, sz]: Loc2, w: If, skip?: number) =>
    op(name, loc, option, [sx, sz, 1, 2], w, { on: [x, z, 2], ...(skip ? { skip } : {}) });

// Sigmund's chain, back: each NPC takes the item the last one gave and hands over the next.
const SWAPS: [step: string, npc: Who, gives: string][] = [
    ['chain-sailor', sailor, 'Fremennik ballad'],
    ['chain-olaf', olaf, 'Sturdy boots'],
    ['chain-yrsa', yrsa, 'Fiscal statement'],
    ['chain-brundt', brundt, 'Hunters map'],
    ['chain-sigli', sigli, 'Custom bow string'],
    ['chain-skul', skul, 'Unusual fish'],
    ['chain-fisher', fisher, 'Sea fishing map'],
    ['chain-swensen', swensen, 'Weather forecast'],
    ['chain-peer', peer, "Warriors' contract"],
    ['chain-thorvald', thorvald, 'Champions token'],
    ['chain-manni', manni, 'Legendary cocktail'],
    ['chain-thora', thora, 'Promissory note'],
];
// Sigmund's chain, forward: thirteen dialogs that leave no item, one ledger count each (8 -> 20), by the line each ends on.
const ASKS: [step: string, npc: Who, endsOn: RegExp, choices?: string[]][] = [
    ['chain-thora-ask', thora, /nothing but a pest|exchange for some cash|reminder of a life/i],
    ['chain-manni-ask', manni, /5000 battles|let another drop of alcohol|give up my token/i],
    ['chain-thorvald-ask', thorvald, /babysit|Champions Table|Know you not who I am/i],
    ['chain-peer-ask', peer, /divination of the weather|require a bodyguard/i],
    ['chain-swensen-ask', swensen, /always too busy|weather forecast from our Seer|maps secure/i],
    ['chain-fisher-ask', fisher, /bad eating|best fishing spots that the navigator|self sufficient/i],
    [
        'chain-skul-ask',
        skul,
        /weird looking fish|rumour that one of the fishermen|good trophy|got a deal|give you the bowstring/i,
    ],
    ['chain-sigli-ask', sigli, /custom bowstring|end of my livelihood|new string for my hunting bow/i],
    ['chain-brundt-ask', brundt, /reduction on sales taxes|tax break|shortfall/i],
    ['chain-yrsa-ask', yrsa, /foolish bard|ear of the chieftain|sales tax placed|pair of sturdy boots for Olaf/i],
    ['chain-olaf-ask', olaf, /worn out shoes|sturdy boots|wander the lands|seductively/i],
    ['chain-sailor-ask', sailor, /mysterious flower|musical bone|fair deal/i],
    ['chain-sigmund-start', sigmund, /insular clan|simply require a flower|extremely rare flower/i, ['^Yes$']],
];

// The maze: a portal chain. Local tile (x,z) in map square 41_156 is world (2624+x, 9984+z); `from` is where the
// previous portal lands.
const PORTALS: [step: string, x: number, z: number, fromX: number, fromZ: number][] = [
    ['maze-p7', 2666, 10029, 2668, 10026],
    ['maze-p6', 2656, 10037, 2653, 10035],
    ['maze-p5', 2630, 10023, 2630, 10028],
    ['maze-p4', 2665, 10018, 2667, 10015],
    ['maze-p3', 2656, 10004, 2651, 10004],
    ['maze-p2', 2639, 10015, 2642, 10017],
    ['maze-p1', 2631, 10002, 2631, 10004],
];

export default questSteps(ID, {
    name: 'fremennik-trials',
    description:
        'The Fremennik Trials: Brundt, then Manni/Olaf/Swensen starts, the maze, Thorvald and Koschei unarmed, Peer (bank, riddle, house), then the Seers kit for the drinking contest, lyre and trading chain.',
    fails: { retry: 4 },
    // The quest tab and the trials' milestones and key items; drinking, bucket and jug fiddling cycles do not count.
    flags: {
        maze: mazeDone,
        koschei: koscheiDone,
        draugen: absorbed,
        peer: peerDone,
        vase: waterDone,
        seerkey: seerKey.some,
        lyre: 'Enchanted lyre',
        fleece: 'Golden fleece',
        cocktail: 'Legendary cocktail',
        statement: 'Fiscal statement',
    },
    steps: [
        // The walker cannot plan from an upper floor: climb down the wheel house's ladder first.
        down('seers-down', [2715, 3470, 1, 1], [floor(1), within(2712, 3471, 8, 1)]),
        // Yrsa's shop door (2627,3675) is not one the walker opens: open it once she shows but cannot be reached.
        open(
            'yrsa-door',
            'Door',
            [2628, 3675],
            [any(B.is(17), 'Fiscal statement'), npcNear('Yrsa', x => x.reachable === false), within(2627, 3675, 6, 0)],
            { on: [2627, 3675], skip: 8 },
        ),
        // ---- Sigli, then Brundt ----
        B.when(4, begun(ID), talk('brundt-finish', brundt, { retry: 6 })),
        B.at(
            5,
            // White wolves in the forest hunt: finish whatever has hold of the bot before the next talk.
            fight(
                'wolf-fight',
                'Wolf',
                [2640, 3630, 60],
                npcNear('Wolf', x => x.distance <= 8),
                {
                    skip: 10,
                    p: { food: ['Lobster'], eatBelow: 0.5, maxLevelGap: 20 },
                },
            ),
            ask('sigli-finish', sigli, /honoured to speak out for you/i, absorbed),
        ),
        // The Draugen can stand idle beside the bot (flagged in combat, so `combat` will not pick it): walk off so it follows and attacks.
        go('draugen-lure', [2660, 3640], [hunting, not(inCombat), draugenIdle, not(within(2660, 3640, 6, 0))], {
            tol: 3,
            skip: 6,
        }),
        go('draugen-lure-b', [2690, 3630], [hunting, not(inCombat), draugenIdle, within(2660, 3640, 6, 0)], {
            tol: 3,
            skip: 6,
        }),
        fight('draugen-fight', 'The Draugen', [DRAUGEN.x, DRAUGEN.z, 40], [hunting, draugenHere], {
            skip: 8,
            p: { skill: 'Attack', food: ['Lobster'], eatBelow: 0.5 },
        }),
        fight('draugen-fight-b', 'The Draugen', [DRAUGEN.x, DRAUGEN.z, 80], [hunting, draugenHere], {
            skip: 8,
            p: { skill: 'Attack', food: ['Lobster'], eatBelow: 0.5 },
        }),
        cont('draugen-wait', [hunting, draugenHere], { skip: 60 }),
        // A hint can point across a cliff or river (the ledge south of Rellekka): go back to the west side and wait out the
        // butterfly's timer (at most 1000 ticks), after which the talisman re-spawns it somewhere else.
        get(
            'draugen-wait-timer',
            [2640, 3640, 3],
            [{ item: 'Wait token' }],
            [hunting, not(draugenHere), within(2640, 3640, 5, 0)],
            { skip: 20, wait: 600 },
        ),
        go('draugen-reset', [2640, 3640], [hunting, not(draugenHere), inBox(2660, 2705, 3575, 3614, 0)], { tol: 3 }),
        rep('draugen-locate', 3, name =>
            task(
                name,
                locate,
                {
                    item: "^Hunters' talisman$",
                    option: '^Locate$',
                    stop: 'Draugen is here',
                    target: 'The Draugen',
                    area: { ...DRAUGEN, radius: 75 },
                },
                [hunting, not(draugenHere)],
                { skip: 6 },
            ),
        ),
        wear('equip-scimitar', ['Rune scimitar'], 'Rune scimitar', { retry: 3 }),
        B.at(6, ask('sigli-start', sigli, /Take care of the talisman/i, { ch: ['Draugen', '^Yes$'], skip: 6 })),
        B.at(7, tick('tick-sigmund-done', said(/merchanting skills might even match my own/i))),
        // ---- Sigmund's chain, back ----
        talk('chain-sigmund', sigmund, 'Exotic flower'),
        ...SWAPS.map(([name, npc, gives]) => talk(name, npc, gives, { ch: MERCHANT, skip: 6 })),
        talk(
            'chain-askeladden',
            askeladden,
            [B.is(7), inv('Coins').ge(5000), '!Promissory note', '!Legendary cocktail'],
            { ch: [...MERCHANT, '^Yes$'] },
        ),
        // ---- Sigmund's chain, forward ----
        ...ASKS.map(([name, npc, endsOn, ch], i) =>
            B.at(8 + i, ask(name, npc, endsOn, { ch: ch ?? MERCHANT, skip: 6 })),
        ),
        // ---- Olaf's bard trial, end ----
        B.at(21, cont('olaf-after', dialogOpen, { skip: 6 }), tick('tick-olaf', bardDone)),
        item('olaf-play', 'Enchanted lyre', 'Play', ['Enchanted lyre', not(bardDone)], {
            expect: "completed the Bard's Trial",
            at: [2658, 3683],
        }),
        open('olaf-door', 'Door', [2668, 3683], ['Enchanted lyre', not(inBox(2655, 2666, 3680, 3686, 0))], {
            on: [2667, 3683],
            skip: 6,
        }),
        drop(
            'drop-tools',
            ['Rune axe', 'Knife', 'Tinderbox'],
            [any(B.count.le(2), B.count.ge(19)), lyreAny.some, any('Rune axe', 'Knife', 'Tinderbox')],
            {
                retry: 3,
            },
        ),
        // Second Seers visit: the wheel is upstairs next to the bank; the bank gives the Sigmund / Sigli ledger.
        task(
            'bank-2',
            bankTask,
            {
                area: SEERS_BANK,
                deposit: [{ item: 'Bones' }],
                withdraw: [{ item: 'Bones', count: 21 }, ...one('Rune scimitar'), { item: 'Lobster', count: 2 }],
            },
            [B.is(1), any('Golden wool', 'Lyre', 'Enchanted lyre'), floor(0)],
            { retry: 3 },
        ),
        use('olaf-altar', 'Raw shark', 'Strange altar', [2626, 3597, 2], ['Lyre', 'Raw shark']),
        mix('olaf-string', 'Golden wool', 'Unstrung lyre', 'Lyre', ['Golden wool', 'Unstrung lyre']),
        use('olaf-spin', 'Golden fleece', 'Spinning wheel', [2712, 3471, 1, 1], 'Golden fleece'),
        talk('olaf-fleece', lalli, [
            B.is(1),
            ...VEG.map(x => `!${x}`),
            inv('Pet rock').none,
            lyreAny.some,
            '!Golden fleece',
            '!Golden wool',
        ]),
        use('stew-rock', 'Pet rock', "Lalli's Stew", [2771, 3623, 2], ['Pet rock', ...VEG.map(x => `!${x}`)]),
        ...VEG.map(x => use(`stew-${x.toLowerCase()}`, x, "Lalli's Stew", [2771, 3623, 2], ['Pet rock', x])),
        talk('olaf-rock', askeladden, [B.is(1), ...VEG, inv('Pet rock').none, 'Unstrung lyre']),
        B.at(2, tick('tick-olaf-lalli', askeladdenSpoke)),
        talk('olaf-lalli', lalli, [B.is(2), 'Unstrung lyre', not(askeladdenSpoke)], { ch: ['Other human'] }),
        mix('olaf-craft', 'Knife', 'Branch', 'Unstrung lyre', 'Branch'),
        op(
            'olaf-branch',
            'Swaying tree',
            'Cut-branch',
            [2738, 3638, 3],
            [B.is(2), lyreAny.none, '!Branch', 'Rune axe'],
        ),
        // ---- Manni's drinking contest (cheat route) ----
        B.at(3, tick('tick-manni', said(/completed the Revellers' trial/i))),
        talk(
            'manni-drink',
            manni,
            [B.is(3), 'Keg of beer', '!Low alcohol keg', unsaid(/completed the Revellers' trial/i)],
            { ch: ['^Yes$'], skip: 4 },
        ),
        mix('manni-swap', 'Low alcohol keg', 'Keg of beer', undefined, ['Keg of beer', 'Low alcohol keg'], {
            at: [2660, 3677],
        }),
        get(
            'manni-keg',
            [2660, 3676, 3],
            [{ item: 'Keg of beer', count: 1 }],
            [B.is(3), 'Low alcohol keg', '!Keg of beer', '!Strange object', '!Lit strange object', '!Beer'],
        ),
        op('manni-pipe', 'Pipe', 'Put-inside', [2662, 3674], 'Lit strange object', { retry: 3 }),
        mix('manni-light', 'Tinderbox', 'Strange object', 'Lit strange object', ['Strange object', 'Tinderbox'], {
            at: [2662, 3674],
            retry: 3,
        }),
        give('manni-workman', 'Council workman', 'Beer', [2655, 3592, 3], ['Beer', 'Low alcohol keg']),
        talk(
            'manni-keg-buy',
            who('Poison Salesman', [2695, 3495, 3]),
            [B.is(3), inv('Coins').ge(250), '!Low alcohol keg', '!Keg of beer'],
            { ch: ['Fremennik Trials', '^Yes$'] },
        ),
        bank(
            'bank-1',
            SEERS_BANK,
            {
                keep: [],
                take: [
                    { item: 'Bones', count: 3 },
                    { item: 'Coins', count: 6000 },
                    ...one('Tinderbox', 'Beer', 'Rune axe', 'Knife', 'Raw shark', 'Cabbage', 'Potato', 'Onion'),
                ],
            },
            [L.is(0), inv('Coins').none, B.is(0), not(house(0)), not(upstairs), any(peerDone, not(nearPeerDoor))],
            { retry: 3 },
        ),

        // ---- phase 1b: Peer's riddle and house, empty-handed (the stage is told by what the pack holds) ----
        open('peer-exit', 'Door', [2636, 3665], [seerKey.some, floor(0)], { on: [2636, 3667] }),
        use2('peer-melt', 'Frozen key', 'Cooking range', [2629, 3663, 2630, 3663], iceKey.some),
        use2('peer-freeze', 'Sealed vase', 'Frozen table', [2638, 3665, 2638, 3664], sealed.some),
        mix('peer-seal', 'Vase lid', 'Vase of water', undefined, [lid.some, vaseWater.some]),
        use2('peer-vase-water', 'Vase', 'Tap', [2629, 3661, 2630, 3661], [vase.some, upstairs]),
        use2('peer-scales', '4/5ths full bucket', 'Chest', [2632, 3665, 2632, 3664], [bucket4.some, dry, upstairs]),
        mix('peer-pour-4', 'Full bucket', '2/3rds full jug', undefined, [fullBucket.some, jug2.some, dry]),
        use2(
            'peer-fill-2',
            'Empty bucket',
            'Tap',
            [2629, 3661, 2630, 3661],
            [emptyBucket.some, jug2.some, dry, upstairs],
        ),
        mix('peer-pour-2', '2/5ths full bucket', 'Empty jug', undefined, [bucket2.some, emptyJug.some, dry]),
        use2('peer-drain', 'Full jug', 'Drain', [2629, 3662, 2630, 3662], [fullJug.some, bucket2.some, upstairs]),
        mix('peer-pour-1', 'Full bucket', 'Empty jug', undefined, [fullBucket.some, emptyJug.some, dry]),
        use2(
            'peer-fill-1',
            'Empty bucket',
            'Tap',
            [2629, 3661, 2630, 3661],
            [emptyBucket.some, emptyJug.some, dry, upstairs],
        ),
        stage(
            [upstairs, dry],
            op2(
                'peer-bucket-search',
                'Cupboard',
                'Search',
                [2629, 3660, 2630, 3661],
                [anyBucket.none, not(closed(2629, 3660))],
                6,
            ),
            cont('peer-bucket-settle', [anyBucket.none, closed(2629, 3660), within(2629, 3660, 3, 2)], { skip: 8 }),
            op2(
                'peer-bucket-open',
                'Cupboard',
                'Open',
                [2629, 3660, 2630, 3661],
                [anyBucket.none, closed(2629, 3660)],
                6,
            ),
            op2(
                'peer-jug-search',
                'Chest',
                'Search',
                [2635, 3660, 2635, 3661],
                [anyJug.none, not(closed(2635, 3660))],
                6,
            ),
            cont('peer-jug-settle', [anyJug.none, closed(2635, 3660), within(2635, 3660, 3, 2)], { skip: 8 }),
            op2('peer-jug-open', 'Chest', 'Open', [2635, 3660, 2635, 3661], [anyJug.none, closed(2635, 3660)], 6),
        ),
        // Discs: unicorn eye (red), bull eye (wooden, dyed with the red goop of a cooked red herring), both into the mural.
        mix('peer-dye', 'Sticky red goop', 'Wooden disk', 'Red disk', [goop.some, wood.some]),
        stage(
            upstairs,
            use2('peer-cook', 'Red herring', 'Cooking range', [2629, 3663, 2630, 3663], herring.some),
            op2(
                'peer-herring',
                'Bookcase',
                'Search',
                [2634, 3665, 2634, 3664],
                [wood.some, herring.none, goop.none, disk.is(1), not(afterLid)],
            ),
            op2(
                'peer-bull',
                "Bull's head",
                'Study',
                [2634, 3660, 2634, 3661],
                [disk.is(1), wood.none, herring.none, goop.none, not(afterLid)],
            ),
            op2(
                'peer-unicorn',
                "Unicorn's head",
                'Study',
                [2632, 3660, 2632, 3661],
                [total(disk, wood, herring, goop).none, not(afterLid)],
            ),
            op2('peer-down', 'Trapdoor', 'Climb-down', [2636, 3663, 2636, 3664], [wantEast, not(closed(2636, 3663))]),
            cont('peer-trapdoor-settle', [wantEast, closed(2636, 3663), within(2636, 3663, 3, 2)], { skip: 8 }),
            op2('peer-trapdoor', 'Trapdoor', 'Open', [2636, 3663, 2636, 3664], [wantEast, closed(2636, 3663)]),
        ),
        // The mural is in the wall between the rooms: only the east room (reached by the trapdoor) can use it.
        use('peer-mural', 'Red disk', 'Abstract mural', [2635, 3664], [east0, disk.some, lid.none], {
            on: [2634, 3663],
            retry: 6,
        }),
        up('peer-east-up', [2636, 3664], [east0, lid.some, seerKey.none], { on: [2636, 3663] }),
        up('peer-up', [2631, 3664], [house(0), v => px(v) <= 2634, seerKey.none, B.is(0)], { on: [2631, 3663] }),
        open(
            'peer-enter',
            'Door',
            [2631, 3669],
            [packed.none, nearPeerDoor, floor(0), not(peerDone), said(/solved the riddle/i)],
            {
                on: [2631, 3667],
            },
        ),
        task('peer-riddle', combolock, {}, [
            packed.none,
            nearPeerDoor,
            floor(0),
            not(peerDone),
            unsaid(/solved the riddle/i),
        ]),
        // ---- phase 1: Rellekka, ledger 10 bones -> 3 (then Peer's deposit empties the pack) ----
        L.at(3, talk('peer-start', peer, { ch: ['^Yes$', '^Yes$'] })),
        L.at(
            4,
            tick('tick-koschei', [koscheiDone, floor(0)]),
            up('koschei-exit', [2672, 10099, 1, 2], [inArena, koscheiDone]),
            cont('koschei-after', [floor(1), dialogOpen], { skip: 6 }),
            rep('koschei-down', 3, name => down(name, [2667, 3694, 1, 1], [floor(1), koscheiDone], { skip: 6 })),
            rep('koschei-last', 3, name =>
                fight(name, KOSCHEI, [2671, 10098, 25, 2], [inArena, not(koscheiDone), v => prayer(v) === 0], {
                    skip: 40,
                    p: { respawnWaitTicks: 200, maxLevelGap: 400 },
                }),
            ),
            fight('koschei-fight', KOSCHEI, [2671, 10098, 25, 2], [inArena, not(koscheiDone), v => prayer(v) > 0], {
                skip: 6,
                p: { prayers: ['Protect from Melee'], respawnWaitTicks: 200, maxLevelGap: 400 },
            }),
            down('koschei-enter', [2667, 3694], [floor(0), not(koscheiDone)]),
        ),
        L.at(5, ask('thorvald-start', thorvald, /recommend that you speak to the seer/i, { ch: ['^Yes$'] })),
        L.at(
            6,
            tick('tick-maze', [within(2649, 3661, 3, 0), mazeDone]),
            up('maze-exit', [2665, 10038], within(2665, 10038, 3, 0), { on: [2665, 10037] }),
            ...PORTALS.map(([name, x, z, fromX, fromZ]) =>
                op(name, 'Portal', 'Use', [x, z + 1, 2], [inMaze, within(fromX, fromZ, 7, 0)], { on: [x, z] }),
            ),
            down('maze-enter', [2644, 3658], [not(inMaze), not(all(within(2649, 3661, 3, 0), mazeDone))], {
                on: [2644, 3657],
            }),
        ),
        // The Navigator's house door is not one the walker opens: open it first, from the road (z >= 3663).
        open(
            'swensen-door',
            'Door',
            [2646, 3664],
            [
                any(
                    all(L.is(7), unsaid(/fiendish complexity/i)),
                    all(L.is(6), not(inMaze), not(within(2649, 3661, 3, 0))),
                ),
                floor(0),
                not(inBox(2644, 2651, 3657, 3662)),
            ],
            { on: [2645, 3663], skip: 8 },
        ),
        L.at(7, ask('swensen-start', swensen, /fiendish complexity/i, { ch: ['^Yes$'] })),
        L.at(8, ask('olaf-start', olaf, /more music lovers/i, { ch: ['^Yes$'] })),
        L.at(9, ask('manni-start', manni, /one of us can drink no more/i, { ch: ['^Yes$'] })),
        L.at(
            10,
            ask('brundt-start', brundt, /support of seven of the twelve/i, {
                ch: ['any quests', 'Yes, I am interested', 'I want to become'],
            }),
        ),
    ],
});
