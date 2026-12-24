// Crafting 46 -> 99 on Entrana: seaweed -> soda ash at the range, sand from the pit, molten glass at the furnace, blown
// into unpowered orbs on the walks and the orbs dropped (`carry`). From the mainland: take everything off, bank all but
// the Buckets (and the pipe), sail from the Port Sarim Monk of Entrana (no weapon, armour, staff or axe goes), and take
// the Glassblowing pipe from its ground spawn at (2822,3355). Needs 30 Hitpoints for the bear at the seaweed and 4
// Buckets (empty or of sand), better 8, held or banked. The seaweed is taken from its spawn tiles only; the pipe is any
// Glassblowing pipe lying within 3 tiles of its spawn (2822,3355), so one another player dropped that close would be
// taken too. At Crafting 99 it sails back to Port Sarim, so the plan ends on the mainland.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { talkTo, upTo } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import crafting from '@conductor/tasks/crafting';
import { blowing, GLASS_MIN_HITPOINTS, inEntranaBounds, SEAWEED_TOUR } from '@conductor/tasks/crafting/glass';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';

const PIPE = 'Glassblowing pipe';
const BUCKET = /^bucket( of sand)?$/i;
const BUCKETS = SEAWEED_TOUR.length;
/** With fewer a lap brings too little glass: more are waited for. */
export const LEAST_BUCKETS = 4;
/** What may go to Entrana: the buckets and the pipe; everything else is banked first. */
const KIT = ['Bucket', 'Bucket of sand', PIPE];
/** Buckets banked empty or full of sand count toward the one total, empty ones first. */
const BUCKET_WITHDRAW = ['Bucket', 'Bucket of sand'].map(item => ({
    ...upTo(item, BUCKETS),
    fillTo: { items: ['Bucket', 'Bucket of sand'], count: BUCKETS },
}));
const DRAYNOR_BANK = { x: 3093, z: 3243, radius: 3, level: 0 };
const MAINLAND_MONK = { x: 3047, z: 3236, tolerance: 2 };
const ENTRANA_DECK = { x: 2834, z: 3333, level: 1 };

const PORT_SARIM_DECK = { x: 3048, z: 3232, level: 1 };
const ENTRANA_MONK = { x: 2835, z: 3336, tolerance: 2 };

const onEntrana = (v: PlanView) => inEntranaBounds(v.x, v.z);
const full = (v: PlanView) => v.level('crafting') >= 99;
const deck = (v: PlanView) => onEntrana(v) && v.floor === 1;
/** `done` and ashore: off the island and off the deck of the boat home. Upstairs anywhere else still counts. */
export const ashore = (done: (v: PlanView) => boolean) => (v: PlanView) =>
    done(v) && !onEntrana(v) && !v.within({ ...PORT_SARIM_DECK, radius: 8 });
/** The plan's end at Crafting 99. */
export const glassDone = ashore(full);
const restricted = (v: PlanView) =>
    v.state.equipment.length > 0 ||
    v.state.inventory.some(i => !KIT.some(k => k.toLowerCase() === i.name.toLowerCase()));

/** The glass plan `name`, blowing until `done`; `goal` is what its description calls that. */
export const glassPlan = (name: string, goal: string, done: (v: PlanView) => boolean) =>
    definePlan({
        name,
        description: `Entrana glass: seaweed, sand and molten glass blown into orbs on the walks, ${goal}`,
        until: ashore(done),
        bankNeeds: [{ item: BUCKET, label: 'Bucket', count: LEAST_BUCKETS }],
        needsUnless: v => onEntrana(v) || done(v),
        requires: { ...levelAtLeast('crafting', 46), ...levelAtLeast('hitpoints', GLASS_MIN_HITPOINTS) },
        phases: [
            phase(
                bank,
                { area: DRAYNOR_BANK, depositAllExcept: [] },
                {
                    name: 'make-room',
                    when: v => !done(v) && !onEntrana(v) && v.state.equipment.length > v.free,
                },
            ),
            phase(
                items,
                { unequip: ['all'] },
                {
                    name: 'strip',
                    when: v => !done(v) && !onEntrana(v) && v.state.equipment.length > 0,
                },
            ),
            phase(
                bank,
                // Buckets held are kept, unless there are too many: then all are banked and BUCKETS taken back.
                v => ({
                    area: DRAYNOR_BANK,
                    depositAllExcept: v.inv(BUCKET) > BUCKETS ? [PIPE] : KIT,
                    withdraw: BUCKET_WITHDRAW,
                }),
                {
                    name: 'bank-for-entrana',
                    when: v =>
                        !done(v) &&
                        !onEntrana(v) &&
                        (restricted(v) || v.inv(BUCKET) > BUCKETS || (v.inv(BUCKET) < BUCKETS && v.bank(BUCKET) !== 0)),
                },
            ),
            talkTo(
                'sail',
                { npc: 'Monk of Entrana', at: MAINLAND_MONK },
                v => !done(v) && !onEntrana(v),
                {},
                { choices: ['Yes, okay'], travels: true },
            ),
            phase(
                interact,
                { target: 'loc', name: '^Gangplank$', option: '^Cross$', tile: ENTRANA_DECK },
                { name: 'disembark', when: deck },
            ),
            phase(
                pickup,
                {
                    area: { x: 2822, z: 3355, radius: 3 },
                    items: [{ item: PIPE, tiles: ITEM_SPAWNS['Glassblowing pipe'] }],
                    ignoreAttackers: true,
                },
                { name: 'get-pipe', when: v => !done(v) && onEntrana(v) && v.inv(PIPE) === 0 },
            ),
            phase(
                crafting,
                { method: 'glass' },
                { name: 'glass', when: v => !done(v) && onEntrana(v), carry: blowing(), until: done },
            ),
            talkTo(
                'sail-home',
                { npc: 'Monk of Entrana', at: ENTRANA_MONK },
                v => done(v) && onEntrana(v) && v.floor === 0,
                {},
                { choices: ["Yes, I'm ready"], travels: true },
            ),
            phase(
                interact,
                { target: 'loc', name: '^Gangplank$', option: '^Cross$', tile: PORT_SARIM_DECK },
                { name: 'disembark-home', when: v => done(v) && !onEntrana(v) && v.floor === 1 },
            ),
        ],
    });

export default glassPlan('entrana-glass', 'to Crafting 99', full);
