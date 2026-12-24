// Fresh Iron Man, part 6 (conductor5's magic-smithing route, Magic 66 already trained in part 4): a rune pickaxe (on
// the coins part 4's yews made), a second look at the Magic Guild's shelf when part 4's left it short, and one loop from the Port Khazard iron to Magic and Smithing 99
// (plans/khazard-platebodies.ts).
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import type { PlanView } from '@conductor/lib/plan';
import { COINS_PREP, defineRoute } from '@conductor/lib/route';
import { GUILD_LAWS, magicSmithingDone as done, owned } from '@conductor/plans/lib/ironman';
import { runesCostEmpty } from '@conductor/plans/lib/guild-runes';
import { FIRST_VISIT, FIRST_VISIT_MUST, FIRST_VISIT_SLACK, firstVisitMade } from '@conductor/plans/guild-runes-ironman';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import { begun } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import travel from '@conductor/tasks/travel';
import { hasGoodPick, hasRunePick, PICK_PRICE } from '@conductor/plans/buy-pickaxe';

/** Of the Guild visit's; the route has a few of its own before. */
const GUILD_FIRES = FIRST_VISIT['Fire rune']() - FIRST_VISIT_SLACK['Fire rune'];
/** From Draynor to Falador: no way from there to the mine crosses the Wilderness. */
const southOfFalador = (v: PlanView) => v.x >= 2930 && v.x < 3110 && v.z >= 3190 && v.z < 3400;
/** The Rune one, or the Adamant one once the Guild's Fire runes are in: the bot is past Nurmof then. */
const hasPick = (v: PlanView) => hasRunePick(v) || (hasGoodPick(v) && owned(v, 'Fire rune') >= GUILD_FIRES);

const YANILLE_BANK = { x: 2613, z: 3092 };
/** The Guild, the anvil and the rocks at Port Khazard. */
const ROUND_THE_LOOP = 65;

/** The 99s are made, or left to part 9's end for want of Nature runes: part 7 has begun. */
const over = (v: PlanView) => done(v) || begun(v, 'death');

export default defineRoute({
    name: 'ironman-6-magic-smithing',
    spells: true,
    legs: [
        {
            name: 'buy-pickaxe',
            plan: 'buy-pickaxe',
            coins: PICK_PRICE,
            prep: [
                {
                    // a run that ends underground (prayer's dungeon) is left fighting nothing on the way up
                    name: 'leave-danger',
                    task: travel,
                    params: { to: { x: 2946, z: 3368, level: 0 }, tolerance: 4, flee: true },
                    until: v => done(v) || v.z < 6400 || hasRunePick(v),
                    maxTicks: 2_000,
                },
                COINS_PREP,
                {
                    // out of Morytania, when no glass took it to Port Sarim: the nearest bank there, Canifis, is the wrong way
                    name: 'to-varrock',
                    task: travel,
                    params: { to: { x: 3253, z: 3420, level: 0 }, tolerance: 4, flee: true },
                    until: v => done(v) || v.coins >= PICK_PRICE || hasRunePick(v) || v.x < 3300,
                    maxTicks: 1_500,
                },
                {
                    name: 'pickaxe-coins',
                    task: bank,
                    params: {
                        depositAllExcept: ['Coins', ...TELEPORT_KIT],
                        // the runes first (Falador to the mine, Camelot from it to Yanille): the coins end the stop
                        withdraw: [...takeRunes, { item: 'Coins', count: 40_000, upTo: true }],
                    },
                    until: v => v.coins >= PICK_PRICE || hasRunePick(v),
                    maxTicks: 1_500,
                },
                // From the Edgeville bank the walk to the mine's trapdoor is refused (its route crosses the
                // Wilderness): from Barbarian Village it is not.
                {
                    name: 'round-wilderness',
                    task: travel,
                    params: { to: { x: 3082, z: 3424, level: 0 }, tolerance: 4, flee: true },
                    // there, or already at the trapdoor or down the mine
                    until: v =>
                        done(v) ||
                        hasPick(v) ||
                        southOfFalador(v) ||
                        v.within({ x: 3082, z: 3424, radius: 4 }) ||
                        v.within({ x: 3018, z: 3450, radius: 40 }) ||
                        v.z > 9000,
                    maxTicks: 500,
                },
            ],
            until: v => done(v) || hasPick(v),
            enough: hasGoodPick,
            maxTicks: 3_000,
        },
        {
            name: 'guild-runes',
            plan: 'guild-runes-ironman',
            // its coins are the early visit's while that one is still to come
            insteadOf: 'guild-runes-early',
            coins: v => runesCostEmpty(v, FIRST_VISIT_MUST),
            until: v => over(v) || firstVisitMade(v),
            // A shelf short of Nature runes: the loop goes on with what there is, and part 9 buys the rest. Law runes are waited
            // for, and what is still missing after that part 7 makes (own-laws). The Fire runes nothing else buys.
            enough: v => owned(v, 'Fire rune') >= GUILD_FIRES,
            waitFor: v => owned(v, 'Law rune') >= GUILD_LAWS - FIRST_VISIT_SLACK['Law rune'],
            maxTicks: 2_000,
        },
        {
            // the platebodies are alched on the run back to the rocks
            name: 'magic-smithing-99',
            plan: 'khazard-platebodies',
            spends: 2_010, // a staff and a Hammer, when gone
            spells: false, // its walks are too short for one, and it carries no Law runes
            prep: [
                {
                    // from Nurmof's mine, when the early visit left nothing to buy at the Guild: the loop itself casts nowhere
                    name: 'to-yanille',
                    task: travel,
                    params: { to: { ...YANILLE_BANK, level: 0 }, tolerance: 3 },
                    spells: {},
                    until: v => over(v) || v.within({ ...YANILLE_BANK, radius: ROUND_THE_LOOP }),
                    maxTicks: 2_000,
                },
            ],
            until: over,
            deadEnds: ['no-natures', 'no-staff'],
            standIn: 'magic-smithing-rest',
            maxTicks: 15_000,
        },
    ],
});
