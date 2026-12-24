// What several quests ask of the world around the bot and of the account, as conditions for `questSteps`.
// A name or an option given as a string is the whole of it, upper and lower case alike.
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import type { PlanView } from '@conductor/lib/plan';
import { type Cond, tally } from '@conductor/plans/lib/quest-steps';
import { hasId } from '@conductor/plans/lib/view';

type Text = string | RegExp;
type Npc = PlanView['state']['nearbyNpcs'][number];

const fits = (want: Text, text: string) =>
    typeof want === 'string' ? want.toLowerCase() === text.toLowerCase() : want.test(text);

/** An NPC of that name in view, at most `within` tiles off and passing `also`. */
export const seesNpc =
    (name: Text, within?: number, also: (n: Npc) => boolean = () => true): Cond =>
    v =>
        v.state.nearbyNpcs.some(n => fits(name, n.name) && (within === undefined || n.distance <= within) && also(n));

/** A loc of that name in view: on the tile `at`, at most `within` tiles off, with the option `offers`. */
export const seesLoc =
    (name: Text, o: { at?: readonly [x: number, z: number]; within?: number; offers?: Text } = {}): Cond =>
    v =>
        v.state.nearbyLocs.some(
            l =>
                fits(name, l.name) &&
                (!o.at || (l.x === o.at[0] && l.z === o.at[1])) &&
                (o.within === undefined || l.distance <= o.within) &&
                (o.offers === undefined || l.options.some(t => fits(o.offers!, t))),
        );

/** An item of that name lies on the ground in view. */
export const lies =
    (name: Text): Cond =>
    v =>
        v.state.groundItems.some(g => fits(name, g.name));

/** An item of that id is in the pack: for items that share a name. */
export const heldId =
    (id: number): Cond =>
    v =>
        hasId(v, id);

/** The bank, as last seen, holds the item. */
export const banked =
    (item: string): Cond =>
    v =>
        (v.bank(item) ?? 0) > 0;

/** The prayer is on. */
export const praying = (prayer: string): Cond => {
    const index = prayerIndex(prayer);
    if (index === undefined) throw new Error(`No prayer called ${prayer}`);
    return v => prayerActive(v.state, index);
};
export const prayerPoints = tally(v => v.state.prayers.prayerPoints);

/** The pack's free slots. */
export const free = tally(v => v.free);
