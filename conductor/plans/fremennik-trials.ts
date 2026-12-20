// The Fremennik Trials (quest id viking; server/content/scripts/quests/quest_viking). Seven trials give one council vote
// each (Brundt wants 7): Swensen's maze, Manni's drinking contest (cheat route), Olaf's lyre, Thorvald's Koschei (unarmed,
// the fourth form's killing blow is a fake death that still counts), Peer's riddle house, Sigmund's trading chain and
// Sigli's Draugen (stub: needs the locate task).
// The client sees no stage numbers, and most trial dialogs leave no item behind, so progress rides on a LEDGER: a stack
// of Bones in the pack, one dropped at each finished step (the count is the stage; a restart reads it back). Phase 1
// (Rellekka, empty hands, because Thorvald's arena and Peer's house refuse weapons, armour, logs and, for Peer, any
// item) carries 10 Bones and 12 Lobster; Peer's deposit spell banks the whole pack, so phase 2 starts at the Seers'
// bank, which hands out the tools and a fresh ledger.
import { phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import {
    at,
    bankAt,
    combine,
    dialog,
    F,
    interactUse,
    itemOp,
    ladderDown,
    ladderUp,
    locOp,
    one,
    type Opts,
    openLoc,
    talkTo,
    tile,
    walk,
    wear,
    type Who,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    begun,
    box,
    count as n,
    dialogOpen,
    has,
    heardPage as heard,
    inCombat,
    lvl,
    near,
    px,
    pz,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import combolock from '@conductor/tasks/combolock';
import bank from '@conductor/tasks/bank';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import locate from '@conductor/tasks/locate';
import pickup from '@conductor/tasks/pickup';

const ID = 'viking';

const bones = (v: PlanView) => v.inv('Bones');
const lead = (v: PlanView) => v.inv('Big bones');
const inMaze = (v: PlanView) => pz(v) > 9900 && pz(v) < 10060 && px(v) > 2620 && px(v) < 2690;
const inArena = (v: PlanView) => lvl(v) === 2 && pz(v) > 10000;

type NpcAt = Who & { option?: string };
const npcAt = (npc: string, x: number, z: number): NpcAt => ({ npc, at: at(x, z, 3) });
const brundt = npcAt('^Brundt the Chieftain$', 2659, 3669);
const manni = npcAt('^Manni the Reveller$', 2660, 3673);
const olaf = npcAt('^Olaf the Bard$', 2673, 3683);
const swensen = npcAt('^Swensen the Navigator$', 2646, 3660);
const thorvald = npcAt('^Thorvald the Warrior$', 2666, 3693);
const peer = npcAt('^Peer the Seer$', 2634, 3668);

// ---- Peer's house (levels 0 and 2 of the footprint x 2628..2639, z 3659..3667), told apart by what the pack holds ----
const noItems = (v: PlanView) => v.state.inventory.length === 0;
const inHouse = (v: PlanView, level: number) => box(v, 2628, 2639, 3659, 3666, level);
const wantEast = (v: PlanView) => seerKey(v) > 0 || (disk(v) >= 2 && lid(v) === 0);
const east0 = (v: PlanView) => inHouse(v, 0) && px(v) >= 2635;
const nearPeerDoor = (v: PlanView) => box(v, 2625, 2641, 3667, 3674, 0);
const peerDone = (v: PlanView) => heard(v, /solved my puzzle so quickly|unlock the door with your key/i);
const disk = (v: PlanView) => n(v, /^Red disk$/);
const wood = (v: PlanView) => n(v, /^Wooden disk$/);
const herring = (v: PlanView) => n(v, /^Red herring$/);
const goop = (v: PlanView) => n(v, /^Sticky red goop$/);
const lid = (v: PlanView) => n(v, /^Vase lid$/);
const vase = (v: PlanView) => n(v, /^Vase$/);
const vaseWater = (v: PlanView) => n(v, /^Vase of water$/);
const sealed = (v: PlanView) => n(v, /^Sealed vase$/);
const iceKey = (v: PlanView) => n(v, /^Frozen key$/);
const seerKey = (v: PlanView) => n(v, /^Seers' key$/);
const afterLid = (v: PlanView) => lid(v) + sealed(v) + iceKey(v) + seerKey(v) > 0;
const emptyBucket = (v: PlanView) => n(v, /^Empty bucket$/);
const fullBucket = (v: PlanView) => n(v, /^Full bucket$/);
const bucket2 = (v: PlanView) => n(v, /^2\/5ths full bucket$/);
const bucket4 = (v: PlanView) => n(v, /^4\/5ths full bucket$/);
const emptyJug = (v: PlanView) => n(v, /^Empty jug$/);
const fullJug = (v: PlanView) => n(v, /^Full jug$/);
const jug2 = (v: PlanView) => n(v, /^2\/3rds full jug$/);
const anyJug = (v: PlanView) => n(v, / jug$/);
const anyBucket = (v: PlanView) => n(v, / bucket$/);
// The water leg is finished once the vase exists (or anything after it).
const waterDone = (v: PlanView) => vase(v) + vaseWater(v) + sealed(v) + iceKey(v) + seerKey(v) > 0;
// A visible loc at that tile that offers Open and nothing else of an opened one (Search, Shut, Close): a closed
// cupboard or chest. Stale copies of the loc at the same tile are tolerated.
const isClosed = (v: PlanView, x: number, z: number) => {
    const here = v.state.nearbyLocs.filter(l => l.x === x && l.z === z && l.level === lvl(v));
    return (
        here.some(l => l.options.some(o => /^Open$/i.test(o))) &&
        !here.some(l => l.options.some(o => /^(Search|Shut|Close)$/i.test(o)))
    );
};
// L2 locs, standing at (sx, sz).
const up2 = (x: number, z: number) => at(x, z, 1, 2);
const loc2 = (
    name: string,
    loc: string,
    option: string,
    [x, z, sx, sz]: [number, number, number, number],
    when: Predicate,
    opts: Opts,
) => locOp(name, loc, option, up2(sx, sz), when, opts, { tile: tile(x, z, 2) });
const use2 = (
    name: string,
    item: string,
    loc: string,
    [x, z, sx, sz]: [number, number, number, number],
    when: Predicate,
) => interactUse(name, item, loc, up2(sx, sz), when, { maxFails: 4 }, { tile: tile(x, z, 2) });

// ---- phase 2 (after Peer): the Seers' kit, Manni's cheat, Olaf's lyre, Sigmund's chain, Sigli ----
const SEERS_BANK = { x: 2727, z: 3493, radius: 4 };
const sigmund = npcAt('^Sigmund The Merchant$', 2641, 3680);
const sailor = npcAt('^Sailor$', 2629, 3693);
const yrsa = npcAt('^Yrsa$', 2625, 3675);
const skul = npcAt('^Skulgrimen$', 2663, 3694);
const fisher = npcAt('^Fisherman$', 2641, 3699);
const thora = { ...npcAt('^Thora the Barkeep$', 2662, 3673), option: '^talk[ -]?to$' };
const askeladden = npcAt('^Askeladden$', 2658, 3660);
const sigli = npcAt('^Sigli the Huntsman$', 2660, 3653);
const lalli = npcAt('^Lalli$', 2770, 3622);
const MERCHANT = ['Merchant'];
const veg = (v: PlanView) => (has(v, 'Cabbage') ? 1 : 0) + (has(v, 'Potato') ? 1 : 0) + (has(v, 'Onion') ? 1 : 0);
const lyreAny = (v: PlanView) => n(v, /^(Unstrung lyre|Lyre|Enchanted lyre)$/);
const absorbed = (v: PlanView) => heard(v, /absorb the Draugen's essence/i);
const draugenHere = (v: PlanView) => v.state.nearbyNpcs.some(x => x.name === 'The Draugen');
const hunting = (v: PlanView) => bones(v) === 5 && !absorbed(v);
// An item swap with an NPC that shows in the pack: no ledger needed.
const swap = (name: string, who: NpcAt, holds: string) =>
    talkTo(name, who, v => has(v, holds), F(6), { choices: MERCHANT });

// The loc list lags the game by a selection: after an Open, wait out one cheap failing phase so the open is not
// picked a second time (a done phase picked twice in a row ends the plan).
const settle = (name: string, when: Predicate) => dialog(name, when, F(8));

// One Bones dropped: the ledger steps down.
const tick = (name: string, when: Predicate) =>
    phase(items, { drop: [{ item: '^Bones$', count: 1 }] }, { name, when, maxFails: 4 });

const tick1 = (name: string, when: Predicate) =>
    phase(items, { drop: [{ item: '^Big bones$', count: 1 }] }, { name, when, maxFails: 4 });
const talkStep1 = (name: string, ledger: number, who: NpcAt, choices: string[], marker: RegExp) => [
    tick1(`tick-${name}`, v => lead(v) === ledger && heard(v, marker)),
    talkTo(name, who, v => lead(v) === ledger && !heard(v, marker), { maxFails: 4 }, { choices }),
];
// A talk that changes no item: the talk runs while its closing line is not in the dialog history, the tick follows
// once it is (the ledger is the memory across a restart; the history only bridges the two phases).
const talkStep = (name: string, ledger: number, who: NpcAt, choices: string[], marker: RegExp) => [
    tick(`tick-${name}`, v => bones(v) === ledger && heard(v, marker)),
    talkTo(name, who, v => bones(v) === ledger && !heard(v, marker), F(6), { choices }),
];

// The maze: a portal chain. Local tile (x,z) in map square 41_156 is world (2624+x, 9984+z); `from` is where the
// previous portal lands.
const portal = (name: string, tx: number, tz: number, from: [number, number]) =>
    locOp(
        name,
        '^Portal$',
        '^Use$',
        at(tx, tz + 1, 2),
        v => lead(v) === 6 && inMaze(v) && near(v, from[0], from[1], 7, 0),
        { maxFails: 4 },
        { tile: tile(tx, tz) },
    );

const prayer = (v: PlanView) => v.state.skills.find(x => x.name === 'Prayer')?.level ?? 0;
// Hallifred only credits the maze when he stands within 5 tiles of the exit: his line proves it, else go round again.
const mazeDone = (v: PlanView) => heard(v, /finished my maze|genuinely impressed/i);
const koscheiDone = (v: PlanView) => heard(v, /warrior'?s trial|warriors trial/i);

const draugenFight = (name: string, radius: number) =>
    phase(
        combat,
        {
            target: 'The Draugen',
            skill: 'Attack',
            area: { x: 2695, z: 3620, radius },
            food: ['Lobster'],
            eatBelow: 0.5,
        },
        { name, when: v => hunting(v) && draugenHere(v), onFail: 'continue', maxFails: 8 },
    );
const draugenLocate = (name: string) =>
    phase(
        locate,
        {
            item: "^Hunters' talisman$",
            option: '^Locate$',
            stop: 'Draugen is here',
            target: 'The Draugen',
            area: { x: 2695, z: 3620, radius: 75 },
        },
        { name, when: v => hunting(v) && !draugenHere(v), onFail: 'continue', maxFails: 6 },
    );
const koscheiArea = { x: 2671, z: 10098, radius: 25, level: 2 };
const koscheiLast = (name: string) =>
    phase(
        combat,
        { target: 'Koschei the deathless', area: koscheiArea, respawnWaitTicks: 200, maxLevelGap: 400 },
        {
            name,
            when: v => lead(v) === 4 && inArena(v) && !koscheiDone(v) && prayer(v) === 0,
            maxFails: 40,
            onFail: 'continue',
        },
    );
const koscheiDown = (name: string) =>
    ladderDown(name, at(2667, 3694, 1, 1), v => lead(v) === 4 && lvl(v) === 1 && koscheiDone(v), F(6));

export default questPlan(ID, {
    name: 'fremennik-trials',
    description:
        'The Fremennik Trials: Brundt, then Manni/Olaf/Swensen starts, the maze, Thorvald and Koschei unarmed, Peer (bank, riddle, house), then the Seers kit for the drinking contest, lyre and trading chain.',
    phases: [
        // The walker cannot plan from an upper floor: climb down the wheel house's ladder first.
        ladderDown('seers-down', at(2715, 3470, 1, 1), v => lvl(v) === 1 && near(v, 2712, 3471, 8, 1), {
            maxFails: 4,
        }),
        // Yrsa's shop door (2627,3675) is not one the walker opens: open it once she shows but cannot be reached.
        openLoc(
            'yrsa-door',
            '^Door$',
            at(2628, 3675),
            v =>
                (bones(v) === 17 || has(v, 'Fiscal statement')) &&
                v.state.nearbyNpcs.some(x => x.name === 'Yrsa' && x.reachable === false) &&
                near(v, 2627, 3675, 6, 0),
            F(8),
            tile(2627, 3675),
        ),
        // ---- Sigli, then Brundt ----
        talkTo('brundt-finish', brundt, v => bones(v) === 4 && begun(v, ID), { maxFails: 6 }),
        // White wolves in the forest hunt: finish whatever has hold of the bot before the next talk.
        phase(
            combat,
            {
                target: 'Wolf',
                area: { x: 2640, z: 3630, radius: 60 },
                food: ['Lobster'],
                eatBelow: 0.5,
                maxLevelGap: 20,
            },
            {
                name: 'wolf-fight',
                when: v => bones(v) === 5 && v.state.nearbyNpcs.some(x => x.name === 'Wolf' && x.distance <= 8),
                onFail: 'continue',
                maxFails: 10,
            },
        ),
        tick('tick-sigli-finish', v => bones(v) === 5 && heard(v, /honoured to speak out for you/i)),
        talkTo(
            'sigli-finish',
            sigli,
            v => bones(v) === 5 && absorbed(v) && !heard(v, /honoured to speak out for you/i),
            { maxFails: 4 },
        ),
        // The Draugen can stand idle beside the bot (flagged in combat, so `combat` will not pick it): walk off so it follows and attacks.
        walk(
            'draugen-lure',
            { x: 2660, z: 3640 },
            v =>
                hunting(v) &&
                !inCombat(v) &&
                v.state.nearbyNpcs.some(x => x.name === 'The Draugen' && x.distance <= 3) &&
                !near(v, 2660, 3640, 6, 0),
            F(6),
            { tolerance: 3 },
        ),
        walk(
            'draugen-lure-b',
            { x: 2690, z: 3630 },
            v =>
                hunting(v) &&
                !inCombat(v) &&
                v.state.nearbyNpcs.some(x => x.name === 'The Draugen' && x.distance <= 3) &&
                near(v, 2660, 3640, 6, 0),
            F(6),
            { tolerance: 3 },
        ),
        draugenFight('draugen-fight', 40),
        draugenFight('draugen-fight-b', 80),
        dialog('draugen-wait', v => hunting(v) && draugenHere(v), F(60)),
        // A hint can point across a cliff or river (the ledge south of Rellekka): go back to the west side and wait out the
        // butterfly's timer (at most 1000 ticks), after which the talisman re-spawns it somewhere else.
        phase(
            pickup,
            { area: { x: 2640, z: 3640, radius: 3 }, items: [{ item: 'Wait token' }], maxWaitTicks: 600 },
            {
                name: 'draugen-wait-timer',
                when: v => hunting(v) && !draugenHere(v) && near(v, 2640, 3640, 5, 0),
                onFail: 'continue',
                maxFails: 20,
            },
        ),
        walk(
            'draugen-reset',
            { x: 2640, z: 3640 },
            v => hunting(v) && !draugenHere(v) && box(v, 2660, 2705, 3575, 3614, 0),
            { maxFails: 4 },
            { tolerance: 3 },
        ),
        draugenLocate('draugen-locate'),
        draugenLocate('draugen-locate-b'),
        draugenLocate('draugen-locate-c'),
        wear('equip-scimitar', ['Rune scimitar'], v => has(v, 'Rune scimitar'), { maxFails: 3 }),
        ...talkStep('sigli-start', 6, sigli, ['Draugen', '^Yes$'], /Take care of the talisman/i),
        tick('tick-sigmund-done', v => bones(v) === 7 && heard(v, /merchanting skills might even match my own/i)),
        // ---- Sigmund's chain, back: each NPC swaps the item for the next ----
        talkTo('chain-sigmund', sigmund, v => has(v, 'Exotic flower'), { maxFails: 4 }),
        swap('chain-sailor', sailor, 'Fremennik ballad'),
        swap('chain-olaf', olaf, 'Sturdy boots'),
        swap('chain-yrsa', yrsa, 'Fiscal statement'),
        swap('chain-brundt', brundt, 'Hunters map'),
        swap('chain-sigli', sigli, 'Custom bow string'),
        swap('chain-skul', skul, 'Unusual fish'),
        swap('chain-fisher', fisher, 'Sea fishing map'),
        swap('chain-swensen', swensen, 'Weather forecast'),
        swap('chain-peer', peer, "Warriors' contract"),
        swap('chain-thorvald', thorvald, 'Champions token'),
        swap('chain-manni', manni, 'Legendary cocktail'),
        swap('chain-thora', thora, 'Promissory note'),
        talkTo(
            'chain-askeladden',
            askeladden,
            v =>
                bones(v) === 7 && v.inv('Coins') >= 5000 && !has(v, 'Promissory note') && !has(v, 'Legendary cocktail'),
            { maxFails: 4 },
            { choices: [...MERCHANT, '^Yes$'] },
        ),
        // ---- Sigmund's chain, forward: thirteen dialogs that leave no item (ledger 18 -> 5) ----
        ...talkStep(
            'chain-thora-ask',
            8,
            thora,
            MERCHANT,
            /nothing but a pest|exchange for some cash|reminder of a life/i,
        ),
        ...talkStep(
            'chain-manni-ask',
            9,
            manni,
            MERCHANT,
            /5000 battles|let another drop of alcohol|give up my token/i,
        ),
        ...talkStep('chain-thorvald-ask', 10, thorvald, MERCHANT, /babysit|Champions Table|Know you not who I am/i),
        ...talkStep('chain-peer-ask', 11, peer, MERCHANT, /divination of the weather|require a bodyguard/i),
        ...talkStep(
            'chain-swensen-ask',
            12,
            swensen,
            MERCHANT,
            /always too busy|weather forecast from our Seer|maps secure/i,
        ),
        ...talkStep(
            'chain-fisher-ask',
            13,
            fisher,
            MERCHANT,
            /bad eating|best fishing spots that the navigator|self sufficient/i,
        ),
        ...talkStep(
            'chain-skul-ask',
            14,
            skul,
            MERCHANT,
            /weird looking fish|rumour that one of the fishermen|good trophy|got a deal|give you the bowstring/i,
        ),
        ...talkStep(
            'chain-sigli-ask',
            15,
            sigli,
            MERCHANT,
            /custom bowstring|end of my livelihood|new string for my hunting bow/i,
        ),
        ...talkStep('chain-brundt-ask', 16, brundt, MERCHANT, /reduction on sales taxes|tax break|shortfall/i),
        ...talkStep(
            'chain-yrsa-ask',
            17,
            yrsa,
            MERCHANT,
            /foolish bard|ear of the chieftain|sales tax placed|pair of sturdy boots for Olaf/i,
        ),
        ...talkStep('chain-olaf-ask', 18, olaf, MERCHANT, /worn out shoes|sturdy boots|wander the lands|seductively/i),
        ...talkStep('chain-sailor-ask', 19, sailor, MERCHANT, /mysterious flower|musical bone|fair deal/i),
        ...talkStep(
            'chain-sigmund-start',
            20,
            sigmund,
            ['^Yes$'],
            /insular clan|simply require a flower|extremely rare flower/i,
        ),
        // ---- Olaf's bard trial, end ----
        dialog('olaf-after', v => bones(v) === 21 && dialogOpen(v), F(6)),
        tick('tick-olaf', v => bones(v) === 21 && heard(v, /completed the Bard's Trial/i)),
        itemOp(
            'olaf-play',
            '^Enchanted lyre$',
            '^Play$',
            v => has(v, 'Enchanted lyre') && !heard(v, /completed the Bard's Trial/i),
            { maxFails: 4 },
            { expect: "completed the Bard's Trial", at: at(2658, 3683) },
        ),
        openLoc(
            'olaf-door',
            '^Door$',
            at(2668, 3683),
            v => has(v, 'Enchanted lyre') && !box(v, 2655, 2666, 3680, 3686, 0),
            F(6),
            tile(2667, 3683),
        ),
        phase(
            items,
            { drop: [{ item: '^Rune axe$' }, { item: '^Knife$' }, { item: '^Tinderbox$' }] },
            {
                name: 'drop-tools',
                when: v =>
                    (bones(v) <= 2 || bones(v) >= 19) &&
                    lyreAny(v) > 0 &&
                    (has(v, 'Rune axe') || has(v, 'Knife') || has(v, 'Tinderbox')),
                maxFails: 3,
            },
        ),
        // Second Seers visit: the wheel is upstairs next to the bank; the bank gives the Sigmund / Sigli ledger.
        phase(
            bank,
            {
                area: SEERS_BANK,
                deposit: [{ item: 'Bones' }],
                withdraw: [{ item: 'Bones', count: 21 }, ...one('Rune scimitar'), { item: 'Lobster', count: 2 }],
            },
            {
                name: 'bank-2',
                when: v =>
                    bones(v) === 1 &&
                    (has(v, 'Golden wool') || has(v, 'Lyre') || has(v, 'Enchanted lyre')) &&
                    lvl(v) === 0,
                maxFails: 3,
            },
        ),
        interactUse(
            'olaf-altar',
            '^Raw shark$',
            '^Strange altar$',
            at(2626, 3597, 2),
            v => has(v, 'Lyre') && has(v, 'Raw shark'),
            { maxFails: 4 },
        ),
        combine(
            'olaf-string',
            { use: '^Golden wool$', on: '^Unstrung lyre$', product: '^Lyre$' },
            v => has(v, 'Golden wool') && has(v, 'Unstrung lyre'),
            { maxFails: 4 },
        ),
        interactUse(
            'olaf-spin',
            '^Golden fleece$',
            '^Spinning wheel$',
            at(2712, 3471, 1, 1),
            v => has(v, 'Golden fleece'),
            { maxFails: 4 },
        ),
        talkTo(
            'olaf-fleece',
            lalli,
            v =>
                bones(v) === 1 &&
                veg(v) === 0 &&
                v.inv('Pet rock') === 0 &&
                lyreAny(v) > 0 &&
                !has(v, 'Golden fleece') &&
                !has(v, 'Golden wool'),
            { maxFails: 4 },
        ),
        interactUse(
            'stew-rock',
            '^Pet rock$',
            "^Lalli's Stew$",
            at(2771, 3623, 2),
            v => has(v, 'Pet rock') && veg(v) === 0,
            { maxFails: 4 },
        ),
        ...['Onion', 'Potato', 'Cabbage'].map(name =>
            interactUse(
                `stew-${name.toLowerCase()}`,
                `^${name}$`,
                "^Lalli's Stew$",
                at(2771, 3623, 2),
                v => has(v, 'Pet rock') && has(v, name),
                { maxFails: 4 },
            ),
        ),
        talkTo(
            'olaf-rock',
            askeladden,
            v => bones(v) === 1 && veg(v) === 3 && v.inv('Pet rock') === 0 && has(v, 'Unstrung lyre'),
            { maxFails: 4 },
        ),
        tick('tick-olaf-lalli', v => bones(v) === 2 && heard(v, /call itself Askeladden/i)),
        talkTo(
            'olaf-lalli',
            lalli,
            v => bones(v) === 2 && has(v, 'Unstrung lyre') && !heard(v, /call itself Askeladden/i),
            { maxFails: 4 },
            { choices: ['Other human'] },
        ),
        combine('olaf-craft', { use: '^Knife$', on: '^Branch$', product: '^Unstrung lyre$' }, v => has(v, 'Branch'), {
            maxFails: 4,
        }),
        locOp(
            'olaf-branch',
            '^Swaying tree$',
            '^Cut-branch$',
            at(2738, 3638, 3),
            v => bones(v) === 2 && lyreAny(v) === 0 && !has(v, 'Branch') && has(v, 'Rune axe'),
            { maxFails: 4 },
        ),
        // ---- Manni's drinking contest (cheat route) ----
        tick('tick-manni', v => bones(v) === 3 && heard(v, /completed the Revellers' trial/i)),
        talkTo(
            'manni-drink',
            manni,
            v =>
                bones(v) === 3 &&
                has(v, 'Keg of beer') &&
                !has(v, 'Low alcohol keg') &&
                !heard(v, /completed the Revellers' trial/i),
            F(4),
            { choices: ['^Yes$'] },
        ),
        combine(
            'manni-swap',
            { use: '^Low alcohol keg$', on: '^Keg of beer$' },
            v => has(v, 'Keg of beer') && has(v, 'Low alcohol keg'),
            { maxFails: 4 },
            { at: at(2660, 3677) },
        ),
        phase(
            pickup,
            { area: { x: 2660, z: 3676, radius: 3 }, items: [{ item: 'Keg of beer', count: 1 }] },
            {
                name: 'manni-keg',
                when: v =>
                    bones(v) === 3 &&
                    has(v, 'Low alcohol keg') &&
                    !has(v, 'Keg of beer') &&
                    !has(v, 'Strange object') &&
                    !has(v, 'Lit strange object') &&
                    !has(v, 'Beer'),
                maxFails: 4,
            },
        ),
        locOp('manni-pipe', '^Pipe$', '^Put-inside$', at(2662, 3674), v => has(v, 'Lit strange object'), {
            maxFails: 3,
        }),
        combine(
            'manni-light',
            { use: '^Tinderbox$', on: '^Strange object$', product: '^Lit strange object$' },
            v => has(v, 'Strange object') && has(v, 'Tinderbox'),
            { maxFails: 3 },
            { at: at(2662, 3674) },
        ),
        phase(
            interact,
            {
                target: 'npc',
                name: '^Council workman$',
                use: { item: '^Beer$' },
                at: { x: 2655, z: 3592, tolerance: 3 },
            },
            { name: 'manni-workman', when: v => has(v, 'Beer') && has(v, 'Low alcohol keg'), maxFails: 4 },
        ),
        talkTo(
            'manni-keg-buy',
            { npc: '^Poison Salesman$', at: at(2695, 3495, 3) },
            v => bones(v) === 3 && v.inv('Coins') >= 250 && !has(v, 'Low alcohol keg') && !has(v, 'Keg of beer'),
            { maxFails: 4 },
            { choices: ['Fremennik Trials', '^Yes$'] },
        ),
        bankAt(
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
            v =>
                lead(v) === 0 &&
                v.inv('Coins') === 0 &&
                bones(v) === 0 &&
                !inHouse(v, 0) &&
                !inHouse(v, 2) &&
                (peerDone(v) || !nearPeerDoor(v)),
            { maxFails: 3 },
        ),

        // ---- phase 1b: Peer's riddle and house, empty-handed (the stage is told by what the pack holds) ----
        openLoc(
            'peer-exit',
            '^Door$',
            at(2636, 3665),
            v => seerKey(v) > 0 && lvl(v) === 0,
            { maxFails: 4 },
            tile(2636, 3667),
        ),
        use2('peer-melt', '^Frozen key$', '^Cooking range$', [2629, 3663, 2630, 3663], v => iceKey(v) > 0),
        use2('peer-freeze', '^Sealed vase$', '^Frozen table$', [2638, 3665, 2638, 3664], v => sealed(v) > 0),
        combine('peer-seal', { use: '^Vase lid$', on: '^Vase of water$' }, v => lid(v) > 0 && vaseWater(v) > 0, {
            maxFails: 4,
        }),
        use2('peer-vase-water', '^Vase$', '^Tap$', [2629, 3661, 2630, 3661], v => vase(v) > 0 && inHouse(v, 2)),
        use2(
            'peer-scales',
            '^4/5ths full bucket$',
            '^Chest$',
            [2632, 3665, 2632, 3664],
            v => bucket4(v) > 0 && !waterDone(v) && inHouse(v, 2),
        ),
        combine(
            'peer-pour-4',
            { use: '^Full bucket$', on: '^2/3rds full jug$' },
            v => fullBucket(v) > 0 && jug2(v) > 0 && !waterDone(v),
            { maxFails: 4 },
        ),
        use2(
            'peer-fill-2',
            '^Empty bucket$',
            '^Tap$',
            [2629, 3661, 2630, 3661],
            v => emptyBucket(v) > 0 && jug2(v) > 0 && !waterDone(v) && inHouse(v, 2),
        ),
        combine(
            'peer-pour-2',
            { use: '^2/5ths full bucket$', on: '^Empty jug$' },
            v => bucket2(v) > 0 && emptyJug(v) > 0 && !waterDone(v),
            { maxFails: 4 },
        ),
        use2(
            'peer-drain',
            '^Full jug$',
            '^Drain$',
            [2629, 3662, 2630, 3662],
            v => fullJug(v) > 0 && bucket2(v) > 0 && inHouse(v, 2),
        ),
        combine(
            'peer-pour-1',
            { use: '^Full bucket$', on: '^Empty jug$' },
            v => fullBucket(v) > 0 && emptyJug(v) > 0 && !waterDone(v),
            { maxFails: 4 },
        ),
        use2(
            'peer-fill-1',
            '^Empty bucket$',
            '^Tap$',
            [2629, 3661, 2630, 3661],
            v => emptyBucket(v) > 0 && emptyJug(v) > 0 && !waterDone(v) && inHouse(v, 2),
        ),
        loc2(
            'peer-bucket-search',
            '^Cupboard$',
            '^Search$',
            [2629, 3660, 2630, 3661],
            v => anyBucket(v) === 0 && !waterDone(v) && inHouse(v, 2) && !isClosed(v, 2629, 3660),
            F(6),
        ),
        settle(
            'peer-bucket-settle',
            v =>
                anyBucket(v) === 0 &&
                !waterDone(v) &&
                inHouse(v, 2) &&
                isClosed(v, 2629, 3660) &&
                near(v, 2629, 3660, 3, 2),
        ),
        loc2(
            'peer-bucket-open',
            '^Cupboard$',
            '^Open$',
            [2629, 3660, 2630, 3661],
            v => anyBucket(v) === 0 && !waterDone(v) && inHouse(v, 2) && isClosed(v, 2629, 3660),
            F(6),
        ),
        loc2(
            'peer-jug-search',
            '^Chest$',
            '^Search$',
            [2635, 3660, 2635, 3661],
            v => anyJug(v) === 0 && !waterDone(v) && inHouse(v, 2) && !isClosed(v, 2635, 3660),
            F(6),
        ),
        settle(
            'peer-jug-settle',
            v =>
                anyJug(v) === 0 &&
                !waterDone(v) &&
                inHouse(v, 2) &&
                isClosed(v, 2635, 3660) &&
                near(v, 2635, 3660, 3, 2),
        ),
        loc2(
            'peer-jug-open',
            '^Chest$',
            '^Open$',
            [2635, 3660, 2635, 3661],
            v => anyJug(v) === 0 && !waterDone(v) && inHouse(v, 2) && isClosed(v, 2635, 3660),
            F(6),
        ),
        // Discs: unicorn eye (red), bull eye (wooden, dyed with the red goop of a cooked red herring), both into the mural.
        combine(
            'peer-dye',
            { use: '^Sticky red goop$', on: '^Wooden disk$', product: '^Red disk$' },
            v => goop(v) > 0 && wood(v) > 0,
            { maxFails: 4 },
        ),
        use2(
            'peer-cook',
            '^Red herring$',
            '^Cooking range$',
            [2629, 3663, 2630, 3663],
            v => herring(v) > 0 && inHouse(v, 2),
        ),
        loc2(
            'peer-herring',
            '^Bookcase$',
            '^Search$',
            [2634, 3665, 2634, 3664],
            v => wood(v) > 0 && herring(v) === 0 && goop(v) === 0 && disk(v) === 1 && !afterLid(v) && inHouse(v, 2),
            { maxFails: 4 },
        ),
        loc2(
            'peer-bull',
            "^Bull's head$",
            '^Study$',
            [2634, 3660, 2634, 3661],
            v => disk(v) === 1 && wood(v) === 0 && herring(v) === 0 && goop(v) === 0 && !afterLid(v) && inHouse(v, 2),
            { maxFails: 4 },
        ),
        loc2(
            'peer-unicorn',
            "^Unicorn's head$",
            '^Study$',
            [2632, 3660, 2632, 3661],
            v => disk(v) + wood(v) + herring(v) + goop(v) === 0 && !afterLid(v) && inHouse(v, 2),
            { maxFails: 4 },
        ),
        loc2(
            'peer-down',
            '^Trapdoor$',
            '^Climb-down$',
            [2636, 3663, 2636, 3664],
            v => inHouse(v, 2) && wantEast(v) && !isClosed(v, 2636, 3663),
            { maxFails: 4 },
        ),
        settle(
            'peer-trapdoor-settle',
            v => inHouse(v, 2) && wantEast(v) && isClosed(v, 2636, 3663) && near(v, 2636, 3663, 3, 2),
        ),
        loc2(
            'peer-trapdoor',
            '^Trapdoor$',
            '^Open$',
            [2636, 3663, 2636, 3664],
            v => inHouse(v, 2) && wantEast(v) && isClosed(v, 2636, 3663),
            { maxFails: 4 },
        ),
        // The mural is in the wall between the rooms: only the east room (reached by the trapdoor) can use it.
        interactUse(
            'peer-mural',
            '^Red disk$',
            '^Abstract mural$',
            at(2635, 3664),
            v => east0(v) && disk(v) > 0 && lid(v) === 0,
            { maxFails: 6 },
            { tile: tile(2634, 3663) },
        ),
        ladderUp(
            'peer-east-up',
            at(2636, 3664),
            v => east0(v) && lid(v) > 0 && seerKey(v) === 0,
            { maxFails: 4 },
            { tile: tile(2636, 3663) },
        ),
        ladderUp(
            'peer-up',
            at(2631, 3664),
            v => inHouse(v, 0) && px(v) <= 2634 && seerKey(v) === 0 && bones(v) === 0,
            { maxFails: 4 },
            { tile: tile(2631, 3663) },
        ),
        openLoc(
            'peer-enter',
            '^Door$',
            at(2631, 3669),
            v => noItems(v) && nearPeerDoor(v) && lvl(v) === 0 && !peerDone(v) && heard(v, /solved the riddle/i),
            { maxFails: 4 },
            tile(2631, 3667),
        ),
        phase(
            combolock,
            {},
            {
                name: 'peer-riddle',
                when: v =>
                    noItems(v) && nearPeerDoor(v) && lvl(v) === 0 && !peerDone(v) && !heard(v, /solved the riddle/i),
                maxFails: 4,
            },
        ),
        // ---- phase 1: Rellekka, ledger 10 bones -> 3 (then Peer's deposit empties the pack) ----
        talkTo('peer-start', peer, v => lead(v) === 3, { maxFails: 4 }, { choices: ['^Yes$', '^Yes$'] }),
        tick1('tick-koschei', v => lead(v) === 4 && koscheiDone(v) && lvl(v) === 0),
        ladderUp('koschei-exit', at(2672, 10099, 1, 2), v => lead(v) === 4 && inArena(v) && koscheiDone(v), {
            maxFails: 4,
        }),
        dialog('koschei-after', v => lead(v) === 4 && lvl(v) === 1 && dialogOpen(v), F(6)),
        koscheiDown('koschei-down'),
        koscheiDown('koschei-down-b'),
        koscheiDown('koschei-down-c'),
        koscheiLast('koschei-last'),
        koscheiLast('koschei-last-b'),
        koscheiLast('koschei-last-c'),
        phase(
            combat,
            {
                target: 'Koschei the deathless',
                area: koscheiArea,
                prayers: ['Protect from Melee'],
                respawnWaitTicks: 200,
                maxLevelGap: 400,
            },
            {
                name: 'koschei-fight',
                when: v => lead(v) === 4 && inArena(v) && !koscheiDone(v) && prayer(v) > 0,
                maxFails: 6,
                onFail: 'continue',
            },
        ),
        ladderDown('koschei-enter', at(2667, 3694), v => lead(v) === 4 && lvl(v) === 0 && !koscheiDone(v), {
            maxFails: 4,
        }),
        ...talkStep1('thorvald-start', 5, thorvald, ['^Yes$'], /recommend that you speak to the seer/i),
        tick1('tick-maze', v => lead(v) === 6 && near(v, 2649, 3661, 3, 0) && mazeDone(v)),
        ladderUp(
            'maze-exit',
            at(2665, 10038),
            v => lead(v) === 6 && near(v, 2665, 10038, 3, 0),
            { maxFails: 4 },
            { tile: tile(2665, 10037) },
        ),
        portal('maze-p7', 2666, 10029, [2668, 10026]),
        portal('maze-p6', 2656, 10037, [2653, 10035]),
        portal('maze-p5', 2630, 10023, [2630, 10028]),
        portal('maze-p4', 2665, 10018, [2667, 10015]),
        portal('maze-p3', 2656, 10004, [2651, 10004]),
        portal('maze-p2', 2639, 10015, [2642, 10017]),
        portal('maze-p1', 2631, 10002, [2631, 10004]),
        ladderDown(
            'maze-enter',
            at(2644, 3658),
            v => lead(v) === 6 && !inMaze(v) && !(near(v, 2649, 3661, 3, 0) && mazeDone(v)),
            { maxFails: 4 },
            { tile: tile(2644, 3657) },
        ),
        // The Navigator's house door is not one the walker opens: open it first, from the road (z >= 3663).
        openLoc(
            'swensen-door',
            '^Door$',
            at(2646, 3664),
            v =>
                ((lead(v) === 7 && !heard(v, /fiendish complexity/i)) ||
                    (lead(v) === 6 && !inMaze(v) && !near(v, 2649, 3661, 3, 0))) &&
                lvl(v) === 0 &&
                !box(v, 2644, 2651, 3657, 3662),
            F(8),
            tile(2645, 3663),
        ),
        ...talkStep1('swensen-start', 7, swensen, ['^Yes$'], /fiendish complexity/i),
        ...talkStep1('olaf-start', 8, olaf, ['^Yes$'], /more music lovers/i),
        ...talkStep1('manni-start', 9, manni, ['^Yes$'], /one of us can drink no more/i),
        ...talkStep1(
            'brundt-start',
            10,
            brundt,
            ['any quests', 'Yes, I am interested', 'I want to become'],
            /support of seven of the twelve/i,
        ),
    ],
    // The quest tab and the trials' milestones and key items; drinking, bucket and jug fiddling cycles do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['maze', mazeDone],
            ['koschei', koscheiDone],
            ['draugen', absorbed],
            ['peer', peerDone],
            ['vase', waterDone],
            ['seerkey', w => seerKey(w) > 0],
            ['lyre', w => has(w, 'Enchanted lyre')],
            ['fleece', w => has(w, 'Golden fleece')],
            ['cocktail', w => has(w, 'Legendary cocktail')],
            ['statement', w => has(w, 'Fiscal statement')],
        ]),
});
