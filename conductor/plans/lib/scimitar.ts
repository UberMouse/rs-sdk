// The Mithril scimitar back in hand: magic-to-66-blast leaves the Staff of air worn and the scimitar in the bank, and the
// quests of parts 3 and 4 fight with it, and cut Elemental Workshop's key, until Excalibur takes its place.
import type { PrepLeg } from '@conductor/lib/route';
import { begun } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';

const SCIMITAR = 'Mithril scimitar';

/** The preps of `quest`'s leg that take the scimitar from the bank, where there is one, and wield it. */
export const scimitarPreps = (quest: string): PrepLeg[] => [
    {
        name: 'take-scimitar',
        task: bank,
        params: { withdraw: [{ item: SCIMITAR, count: 1, upTo: true }] },
        until: v => begun(v, quest) || v.held(SCIMITAR) > 0 || !v.bank(SCIMITAR),
        maxTicks: 800,
    },
    {
        name: 'wield-scimitar',
        task: items,
        params: { equip: [`^${SCIMITAR}$`] },
        until: v => v.inv(SCIMITAR) === 0,
        maxTicks: 100,
    },
];
