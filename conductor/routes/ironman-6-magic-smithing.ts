// Fresh Iron Man, part 6 (conductor5's magic-smithing route, Magic 66 already trained in part 4): a rune pickaxe (on
// the coins part 4's yews made), the first Magic Guild visit, and one loop from the Port Khazard iron to Magic and Smithing 99
// (plans/khazard-platebodies.ts).
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import type { PlanView } from '@conductor/lib/plan';
import { COINS_PREP, defineRoute } from '@conductor/lib/route';
import { GUILD_LAWS, magicSmithingDone as done, owned } from '@conductor/plans/lib/ironman';
import { runesCostEmpty, runesMet } from '@conductor/plans/lib/guild-runes';
import { FIRST_VISIT, FIRST_VISIT_MUST } from '@conductor/plans/guild-runes-ironman';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import { begun } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';
import { exact } from '@conductor/lib/intents';

const PICK = exact('Rune pickaxe', 'the best sold, bought here');
const PICK_PRICE = 32_000;
/**
 * Law runes part 7 begins with once the waits for more are used up, no more than they bring from a bare shelf: some 13
 * goutweed trips. What it then lacks of Herblore part 9 makes, with a Guild visit of its own.
 */
const LEAST_LAWS = 40;
/** From Draynor to Falador: no way from there to the mine crosses the Wilderness. */
const southOfFalador = (v: PlanView) => v.x >= 2930 && v.x < 3110 && v.z >= 3190 && v.z < 3400;
const hasPick = (v: PlanView) => owned(v, PICK) + v.worn(PICK) > 0;

/** The 99s are made, or left to part 9's end for want of Nature runes: part 7 has begun. */
const over = (v: PlanView) => done(v) || begun(v, 'death');

export default defineRoute({
    name: 'ironman-6-magic-smithing',
    spells: true,
    legs: [
        {
            name: 'buy-pickaxe',
            task: shop,
            params: {
                npc: 'Nurmof',
                at: { x: 2998, z: 9844 },
                buy: [{ item: PICK, count: 1, maxUnitPrice: PICK_PRICE }],
                // the only one, back in 700 ticks
                patience: 1_050,
            },
            coins: PICK_PRICE,
            prep: [
                {
                    // a run that ends underground (prayer's dungeon) is left fighting nothing on the way up
                    name: 'leave-danger',
                    task: travel,
                    params: { to: { x: 2946, z: 3368, level: 0 }, tolerance: 4, flee: true },
                    until: v => done(v) || v.z < 6400 || owned(v, PICK) + v.worn(PICK) > 0,
                    maxTicks: 2_000,
                },
                COINS_PREP,
                {
                    // out of Morytania, when no glass took it to Port Sarim: the nearest bank there, Canifis, is the wrong way
                    name: 'to-varrock',
                    task: travel,
                    params: { to: { x: 3253, z: 3420, level: 0 }, tolerance: 4, flee: true },
                    until: v => done(v) || v.coins >= PICK_PRICE || v.held(PICK) > 0 || v.x < 3300,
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
                    until: v => v.coins >= PICK_PRICE || v.held(PICK) > 0,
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
            maxTicks: 2_000,
        },
        {
            name: 'guild-runes',
            plan: 'guild-runes-ironman',
            coins: v => runesCostEmpty(v, FIRST_VISIT_MUST),
            until: v => over(v) || runesMet(v, FIRST_VISIT),
            // A shelf short of Nature runes: the loop goes on with what there is, and part 9 buys the rest. The Law and
            // Fire runes are part 7's teleports, which nothing else buys.
            enough: v => owned(v, 'Law rune') >= LEAST_LAWS && owned(v, 'Fire rune') >= 100,
            waitFor: v => owned(v, 'Law rune') >= GUILD_LAWS - 20,
            maxTicks: 2_000,
        },
        {
            // the platebodies are alched on the run back to the rocks
            name: 'magic-smithing-99',
            plan: 'khazard-platebodies',
            spends: 2_010, // a staff and a Hammer, when gone
            spells: false, // its walks are too short for one, and it carries no Law runes
            until: over,
            deadEnds: ['no-natures'],
            standIn: 'magic-smithing-rest',
            maxTicks: 15_000,
        },
    ],
});
