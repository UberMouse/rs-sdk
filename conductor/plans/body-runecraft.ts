// Runecraft with teleports, from any level to 99: Wizard Cromperty -> mine a full pack -> Falador Teleport -> altar ->
// Ardougne Teleport (task runecraft-loop). Air runes while Runecraft < 20 (two trips from level 1), then body runes. From
// Runecraft 54, while the Laws owned do not pay for the body trips left, it makes them: law trips by Entrana (+23 Laws each)
// until they do, then body runes to 99. It never buys a rune, and without a Law talisman or a Fire rune it stays on body.
// Without the runes of a trip's casts it goes on foot, by Aubury: about 325 ticks a body trip against 177. That is ten trips
// from nothing to the Law altar, and one law trip on foot, which brings the Laws the next ones cast (plans/own-laws.ts).
// 3 Law, 3 Water and 3 Air runes a trip; Runecraft 1 to 99 is about 225 trips. A worn rune pickaxe mines an essence every
// 3 ticks (adamant 4), and the pack holds only the talisman and the three rune stacks, so 24 essence.
import { definePlan, levelAtLeast, phase, type Phase, type PlanDef, type PlanView } from '@conductor/lib/plan';
import { toKeep, toWield } from '@conductor/lib/intents';
import { exactName } from '@conductor/lib/items';
import {
    BACK_SPELL,
    FALADOR_STOP,
    LOOP_ALTARS,
    onEntrana,
    onWay,
    OUT_SPELL,
    SHIP_WAY,
    TRIP_RUNES,
    VARROCK_STOP,
} from '@conductor/lib/runecraft-loop';
import { inEssenceMine, inTempleSquare } from '@conductor/lib/runecraft';
import { place } from '@conductor/lib/places';
import { MAX_XP } from '@conductor/lib/xp';
import { herbloreLaws } from '@conductor/plans/guild-runes-rc';
import { castLaws } from '@conductor/plans/magic-casts';
import { GOOD_PICK } from '@conductor/plans/buy-pickaxe';
import { owned, xpOf } from '@conductor/plans/lib/ironman';
import { bankAt, one, roomToUndress, upTo, walk, wear } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import essenceMine from '@conductor/tasks/essence-mine';
import items from '@conductor/tasks/items';
import mining from '@conductor/tasks/mining';
import runecraft from '@conductor/tasks/runecraft';
import runecraftLoop from '@conductor/tasks/runecraft-loop';
import { refusedWorn } from '@conductor/tasks/runecraft-loop/law';

/** 225 trips of essence are too many for a slower one. */
const PICK = GOOD_PICK;
/** 3 of each rune a trip for the 225 trips from level 1, and a few casts to reach the loop. */
const RUNES = 700;
/** By the loop: the Ardougne Teleport lands 19 tiles from it. */
const ARDOUGNE_BANK = place('bank:ardougne-south-bank').area(5);
/** Where the law trips end. */
const VARROCK_BANK = place('bank:varrock-east-bank').area(5);
const nearVarrock = (v: PlanView) => v.within({ ...VARROCK_STOP.booth, radius: 60 });
const airNext = (v: PlanView) => v.level('Runecraft') < LOOP_ALTARS.body.level;
/** The body talisman rides along on the two air trips: it costs them an essence each, a bank trip after them more. */
const talismans = (v: PlanView) => (airNext(v) ? ['Air talisman', 'Body talisman'] : ['Body talisman']);
const runes = TRIP_RUNES.map(({ name, count }) => ({ item: name, count }));
/** What the loop's pack may hold; the Air talisman is banked or dropped by its own rules. */
const kept = ['Air talisman', 'Body talisman', ...TRIP_RUNES.map(r => r.name)];

const ESSENCE = 'Rune essence';
const BODY = 'Body talisman';
const LAW = 'Law rune';
/** 24 essence at the body altar. */
const BODY_TRIP_XP = 4500;
/** Two trips over, for the casts between the loops and a trip that carries less. */
const LAW_MARGIN = 6;
const lawsForBody = (v: PlanView) =>
    Math.ceil((MAX_XP - xpOf(v, 'Runecraft')) / BODY_TRIP_XP) * TRIP_RUNES.find(r => r.name === LAW)!.count;
type Cast = readonly { name: string; count: number }[];
/** Pack and bank together are short of `cast`. */
const lacks = (v: PlanView, cast: Cast) => cast.some(r => owned(v, r.name) < r.count);
/** The pack is: in the mine, in a temple and with essence held no bank helps. */
const packLacks = (v: PlanView, cast: Cast) => cast.some(r => v.inv(r.name) < r.count);
/** A law trip is under way. A body trip always carries its talisman; a law trip has none in the mine. */
const onLawTrip = (v: PlanView) =>
    v.inv(BODY) === 0 &&
    (v.inv(ESSENCE) > 0 ||
        inEssenceMine(v.state) ||
        inTempleSquare(v.state, LOOP_ALTARS.law.square) ||
        onEntrana({ x: v.x, z: v.z }));
const onBodyTrip = (v: PlanView) =>
    v.inv(BODY) > 0 &&
    (v.inv(ESSENCE) > 0 || inEssenceMine(v.state) || inTempleSquare(v.state, LOOP_ALTARS.body.square));
/**
 * A cast to Falador now would leave a law trip short of the runes home, which its Falador bank stop hands out: it goes to the ship
 * on foot. The way home is paid with a Law just bound. A bank not seen yet counts as empty.
 */
const noWayBack = (v: PlanView) =>
    lacks(
        v,
        LOOP_ALTARS.law.runes.map(r => (r.name === LAW ? { ...r, count: 1 } : r)),
    );
/**
 * Law trip essence held away from the ship's way, which only a restart that walked to a bank does, without the cast back to
 * it: the trip carries one Water rune, for the cast out of the mine.
 */
const castSpent = (v: PlanView) =>
    onLawTrip(v) &&
    v.inv(ESSENCE) > 0 &&
    !inEssenceMine(v.state) &&
    !inTempleSquare(v.state, LOOP_ALTARS.law.square) &&
    !onEntrana({ x: v.x, z: v.z }) &&
    !onWay({ x: v.x, z: v.z }, SHIP_WAY) &&
    (packLacks(v, OUT_SPELL.runes) || noWayBack(v));
/** What a law trip needs from the pack and the bank, a bank not seen yet counting as empty. */
const canMakeLaws = (v: PlanView) =>
    owned(v, LOOP_ALTARS.law.talisman) > 0 && LOOP_ALTARS.law.runes.every(r => owned(v, r.name) >= r.count);
/**
 * Landed from the temple, the talisman still in the pack. The Laws are counted only here: for a tick of a bank stop neither
 * the pack nor the bank's record holds what is on its way between them. After a restart the bank is not known yet: the next
 * trip's own stop at Varrock East shows it.
 */
const lawTripOver = (v: PlanView) => v.inv(LOOP_ALTARS.law.talisman) > 0 && !onLawTrip(v) && v.bank(LAW) !== undefined;
/** The runes of the cast to Varrock, where the loop banks for itself. */
const lawKit = LOOP_ALTARS.law.back.runes;

/**
 * What the first law trip carries: no Law rune, as it runs to the ship and the way back is paid from the Laws it binds. The
 * Water rune is banked at the ship's bank stop, which leaves the pickaxe a slot to be taken off into: 24 essence.
 */
const LAW_TRIP_AFOOT: Cast = [
    { name: LOOP_ALTARS.law.talisman, count: 1 },
    { name: 'Fire rune', count: 1 },
    { name: 'Air rune', count: 3 },
    { name: 'Water rune', count: 1 },
];
const lawLevel = (v: PlanView) => v.level('Runecraft') >= LOOP_ALTARS.law.level;
/** In the temple of the air or the body altar. */
const temple = (v: PlanView) => (['air', 'body'] as const).find(a => inTempleSquare(v.state, LOOP_ALTARS[a].square));
/** Between two trips. */
const between = (v: PlanView) => v.inv(ESSENCE) === 0 && !inEssenceMine(v.state) && !temple(v) && !onLawTrip(v);
/**
 * A restart found the bot in the middle of a trip, which this plan goes on with. For a route that asks it with the bot anywhere:
 * Entrana counts only with the talisman its trips carry.
 */
export const tripUnderWay = (v: PlanView) =>
    v.inv(ESSENCE) > 0 ||
    inEssenceMine(v.state) ||
    temple(v) !== undefined ||
    inTempleSquare(v.state, LOOP_ALTARS.law.square) ||
    (onEntrana({ x: v.x, z: v.z }) && v.inv(LOOP_ALTARS.law.talisman) > 0);
/** One more law trip has its talisman and runes, on foot if need be. The air altar gives the Air runes on the way. */
export const canMakeLaw = (v: PlanView) =>
    !lacks(
        v,
        LAW_TRIP_AFOOT.filter(r => r.name !== 'Air rune' || !airNext(v)),
    );
/** The dead end of a plan that is only for the Laws: the talisman or a rune of a law trip is gone. */
export const NO_LAW_TRIP = 'no-law-trip';
/** What a law trip brings, less its casts. */
const LAWS_A_TRIP = 23;

/**
 * The plan with `lawsWanted` Law runes held in the end, which are made once Runecraft allows it: `lawNext` says when a law
 * trip is due. `until` ends it before Runecraft 99. `lawsOnly`: it is played for the
 * Laws alone. Before the Law altar a body trip then goes on foot rather than cast the runes the law trips need, and it ends out of
 * work once none of those can be made.
 */
export function runecraftPlan({
    lawsWanted,
    lawsOnly = false,
    ...def
}: Pick<PlanDef, 'name' | 'description' | 'until'> & { lawsWanted: (v: PlanView) => number; lawsOnly?: boolean }) {
    /** They are made to LAW_MARGIN over, which the held Body talisman then remembers. */
    const lawsShort = (v: PlanView) => owned(v, LAW) < lawsWanted(v) + (v.inv(BODY) > 0 ? 0 : LAW_MARGIN);
    const lawNext = (v: PlanView) =>
        lawLevel(v) && (onLawTrip(v) || (!onBodyTrip(v) && lawsShort(v) && canMakeLaws(v)));
    /** Before the first bank visit of a run nobody knows what the bank adds to the pack's Laws. */
    const bankUnseen = (v: PlanView) => lawLevel(v) && v.bank(LAW) === undefined && !onBodyTrip(v) && lawsShort(v);
    /** The law trip that is due starts without the Laws of its casts. */
    const lawAfoot = (v: PlanView) => lawLevel(v) && lawsShort(v) && !canMakeLaws(v) && !lacks(v, LAW_TRIP_AFOOT);
    /** A body trip could cast, but only what the law trips need. */
    function saving(v: PlanView): boolean {
        if (!lawsOnly || lawLevel(v) || lacks(v, TRIP_RUNES)) return false;
        const trips = Math.ceil(Math.max(0, lawsWanted(v) - owned(v, LAW)) / LAWS_A_TRIP);
        return LOOP_ALTARS.law.runes.some(
            r => r.name !== LAW && owned(v, r.name) < r.count * trips + (r.name === 'Fire rune' ? 0 : 3),
        );
    }
    /** The trip under way, or the next one, has no runes for its casts. */
    function afoot(v: PlanView): boolean {
        if (inEssenceMine(v.state))
            return v.inv(BODY) > 0
                ? packLacks(v, TRIP_RUNES) || saving(v)
                : packLacks(v, OUT_SPELL.runes) || noWayBack(v);
        if (temple(v) || onBodyTrip(v)) return packLacks(v, BACK_SPELL.runes) || saving(v);
        return between(v) && !lawNext(v) && (lacks(v, TRIP_RUNES) || lawAfoot(v) || saving(v));
    }
    const footPack = (v: PlanView): Cast =>
        lawAfoot(v) ? LAW_TRIP_AFOOT : talismans(v).map(name => ({ name, count: 1 }));
    /** Runes left of the casts stay in the pack: a bank stop costs more than their slots. */
    const footKit = (v: PlanView) =>
        v.held(PICK) === 0 ||
        packLacks(v, footPack(v)) ||
        v.state.inventory.some(
            i => !i.name.endsWith(' rune') && !footPack(v).some(r => r.name === i.name) && i.name !== toKeep(PICK, v),
        );
    const pickInPack = (v: PlanView) => {
        const best = toWield(PICK, v);
        return best !== undefined && v.worn(best) === 0;
    };

    /**
     * Not while essence is held: that is the middle of a trip, which the loop finishes. An Air talisman brought in past its
     * level goes to the bank; one used on the way there is dropped (drop-air-talisman), as a bank trip costs more than it.
     */
    const needsBank = (v: PlanView) =>
        v.inv('Rune essence') === 0 &&
        (bankUnseen(v) ||
            v.held(PICK) === 0 ||
            talismans(v).some(t => v.inv(t) === 0) ||
            runes.some(r => v.inv(r.item) < r.count) ||
            (!airNext(v) && v.runs('air') === 0 && v.inv('Air talisman') > 0) ||
            // Anything else held costs an essence a trip, the weapon the pickaxe replaced above all.
            v.state.inventory.some(i => !kept.includes(i.name) && i.name !== toKeep(PICK, v)));

    /** Nothing it does brings a Law rune any more. No bank is open: what is on its way from one is in neither count. */
    const outOfLaws = (v: PlanView) =>
        lawsOnly && between(v) && v.bank(LAW) !== undefined && !v.state.bank.isOpen && !canMakeLaw(v);
    const working = (p: Phase): Phase =>
        lawsOnly
            ? {
                  ...p,
                  when: v => !outOfLaws(v) && (p.when?.(v) ?? true),
                  until: v => outOfLaws(v) || (p.until?.(v) ?? false),
              }
            : p;

    /** Entrana's monk refuses what is worn. */
    const stripDue = (v: PlanView) => (lawNext(v) || lawAfoot(v)) && between(v) && refusedWorn(v.state).length > 0;

    const plan = definePlan({
        ...def,
        ...(lawsOnly && { deadEnds: { [NO_LAW_TRIP]: outOfLaws } }),
        rateSkill: 'Runecraft',
        // Teleport trips bring the bot back to the same tiles: XP is what moves, or the watchdog reads a stall every 8 minutes.
        progress: v => v.state.skills.find(s => s.name === 'Runecraft')?.experience ?? 0,
        requires: {
            'Rune Mysteries done (the essence mine)': v => v.questDone('runemysteries'),
            'Plague City done (Ardougne Teleport; its scroll must be read too)': v => v.questDone('elena'),
            ...levelAtLeast('Magic', 51),
            ...levelAtLeast('Mining', 41),
            ...levelAtLeast('Attack', 40),
        },
        bankNeeds: [{ item: PICK }, { item: BODY }],
        phases: [
            // whether the next trip goes on foot
            phase(bank, (v: PlanView) => ({ toRead: true, depositAllExcept: v.state.inventory.map(i => i.name) }), {
                name: 'look',
                when: v => v.bank(LAW) === undefined && between(v) && packLacks(v, TRIP_RUNES),
            }),
            roomToUndress(
                'strip-room',
                v => ({
                    keep: [PICK, ...v.state.inventory.map(i => i.name).filter(n => / (rune|talisman)$/.test(n))],
                }),
                stripDue,
                {},
                v => refusedWorn(v.state).length,
            ),
            phase(items, v => ({ unequip: refusedWorn(v.state).map(i => exactName(i.name).source) }), {
                name: 'strip',
                when: stripDue,
            }),
            phase(
                bank,
                v => ({
                    area: v.within({ ...ARDOUGNE_BANK, radius: 150 }) ? ARDOUGNE_BANK : VARROCK_BANK,
                    depositAllExcept: [PICK, ESSENCE, ...lawKit.map(r => r.name)],
                    withdraw: lawKit.filter(r => v.inv(r.name) < r.count).map(r => ({ item: r.name, count: r.count })),
                }),
                {
                    name: 'law-kit',
                    when: v =>
                        lawNext(v) && !onLawTrip(v) && !nearVarrock(v) && lawKit.some(r => v.inv(r.name) < r.count),
                },
            ),
            bankAt(
                'law-cast',
                undefined,
                v => ({
                    // the talisman and the Fire rune too, which leaves the runes a slot: the ship's own bank stop hands them out
                    keep: [ESSENCE, ...OUT_SPELL.runes.map(r => r.name)],
                    take: OUT_SPELL.runes
                        .filter(r => v.inv(r.name) < r.count)
                        .map(r => ({ item: r.name, count: r.count - v.inv(r.name) })),
                }),
                v => castSpent(v) && !lacks(v, OUT_SPELL.runes) && !noWayBack(v),
            ),
            walk('foot-ship', { ...FALADOR_STOP.hops.at(-1)!, level: 0 }, castSpent, undefined, { tolerance: 4 }),
            phase(
                items,
                { drop: [{ item: '^(Air talisman|Body rune)$' }] },
                {
                    name: 'foot-drop',
                    when: v =>
                        between(v) &&
                        afoot(v) &&
                        v.runs('foot-craft') > 0 &&
                        !airNext(v) &&
                        v.inv('Air talisman') + v.inv('Body rune') > 0,
                },
            ),
            phase(
                bank,
                v => ({
                    area: VARROCK_BANK,
                    depositAllExcept: [PICK, ...footPack(v).map(r => r.name)],
                    kit: [{ item: PICK }],
                    withdraw: footPack(v)
                        .filter(r => v.inv(r.name) < r.count)
                        .map(r => ({ item: r.name, count: r.count - v.inv(r.name) })),
                }),
                { name: 'foot-kit', when: v => between(v) && afoot(v) && footKit(v), obtains: [PICK] },
            ),
            phase(
                essenceMine,
                { action: 'leave' },
                { name: 'foot-leave', when: v => inEssenceMine(v.state) && v.full && afoot(v) },
            ),
            phase(
                mining,
                { rock: 'essence', onFull: 'stop' },
                { name: 'foot-mine', when: v => inEssenceMine(v.state) && afoot(v) },
            ),
            phase(runecraft, v => ({ altar: temple(v) ?? (airNext(v) ? ('air' as const) : ('body' as const)) }), {
                name: 'foot-craft',
                when: v => (temple(v) !== undefined || onBodyTrip(v)) && afoot(v),
            }),
            wear('foot-pickaxe', [PICK], v => afoot(v) && pickInPack(v)),
            phase(essenceMine, { action: 'enter' }, { name: 'foot-enter', when: afoot }),
            phase(
                runecraftLoop,
                { altar: 'law' },
                { name: 'law', when: lawNext, until: v => lawTripOver(v) && !lawNext(v) },
            ),
            phase(
                bank,
                v => ({
                    area: nearVarrock(v) ? VARROCK_BANK : ARDOUGNE_BANK,
                    depositAllExcept: [PICK, ...runes.map(r => r.item), ...talismans(v)],
                    // What a trip cannot do without is in the kit or withdrawn plainly, so a bank without it fails the plan.
                    kit: [{ item: PICK }],
                    withdraw: [
                        ...one(...talismans(v).filter(t => v.inv(t) === 0)),
                        ...runes.filter(r => v.inv(r.item) < r.count),
                        ...runes.map(r => upTo(r.item, RUNES)),
                    ],
                }),
                { name: 'bank', when: needsBank },
            ),
            wear('wear-pickaxe', [PICK], pickInPack),
            phase(runecraftLoop, { altar: 'air' }, { name: 'air', when: airNext, until: v => !airNext(v) }),
            phase(
                items,
                { drop: [{ item: '^Air talisman$' }] },
                { name: 'drop-air-talisman', when: v => v.runs('air') > 0 && v.inv('Air talisman') > 0 },
            ),
            // Also until a bank not seen yet (a restart with a full kit) is due a look: only then can its Laws be judged short.
            phase(
                runecraftLoop,
                { altar: 'body' },
                { name: 'body', until: v => lawNext(v) || bankUnseen(v) || (between(v) && saving(v)) },
            ),
        ].map(working),
    });
    return { plan, lawNext };
}

const loop = runecraftPlan({
    name: 'body-runecraft',
    description:
        'Runecraft by teleports: Cromperty -> essence -> Falador Teleport -> Body altar -> Ardougne Teleport, with law trips from 54 for the Laws it is short of',
    // with what is left of Herblore and Magic, whose legs were put off for want of runes
    lawsWanted: v => lawsForBody(v) + herbloreLaws(v) + castLaws(v),
});
export const { lawNext } = loop;
export default loop.plan;
