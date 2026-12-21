// Law and Air runes from the Magic Guild store (Yanille, Magic 66 for the Guild door), for slayer teleports (one Law
// rune each, three Air for Varrock): walk in, buy both in one visit. Stock is the default (Law 1000 at 40 gp, Air
// 3000 at 4 gp), so each unit bought lifts the price by 1% of base and the buy never lands under base price (the
// Iron Man rule: a part-depleted shop is refused by `maxUnitPrice` on each item's first entry, before any coin is spent).
// Split in entries of 200: one buy call has a 150-tick deadline, so each entry is its own trade. The buy adds to what is
// held, so the plan requires none of either at the start.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const LAW = 400;
const AIR = 600;
const ENTRY = 200;
const LAW_PRICE = 40;
const AIR_PRICE = 4;
const store = { x: 2595, z: 3088, level: 1 };
const COINS = 70000;
const yanilleBank = { ...place('bank:yanille-bank').area(3), level: 0 };
const inStore = (v: PlanView) => v.within({ ...store, radius: 6 });
const entries = (item: string, total: number, price: number) =>
    Array.from({ length: total / ENTRY }, (_, i) => ({
        item,
        count: ENTRY,
        ...(i === 0 ? { maxUnitPrice: price } : {}),
    }));

export default definePlan({
    name: 'magic-guild-law-air',
    description: `Buy ${LAW} Law and ${AIR} Air runes at the Magic Guild store in Yanille in one visit (Magic 66, none held, about 60k gp)`,
    requires: {
        'Magic 66+ (the Guild door)': v => v.level('Magic') >= 66,
        'no Law or Air runes held (the buy adds to them)': v => v.inv('Law rune') === 0 && v.inv('Air rune') === 0,
    },
    progress: v => `${v.inv('Coins')}|${v.inv('Law rune')}|${v.inv('Air rune')}`,
    bankNeeds: [{ item: 'Coins', count: COINS }],
    until: v => v.inv('Law rune') >= LAW && v.inv('Air rune') >= AIR,
    phases: [
        bankAt(
            'bank-coins',
            yanilleBank,
            { keep: ['Coins'], take: [upTo('Coins', COINS)] },
            v => v.inv('Coins') < COINS,
        ),
        phase(
            shop,
            {
                npc: 'Magic Store owner',
                buy: [...entries('Law rune', LAW, LAW_PRICE), ...entries('Air rune', AIR, AIR_PRICE)],
            },
            { name: 'buy', when: v => inStore(v) && v.inv('Coins') >= COINS },
        ),
        phase(travel, { to: store, tolerance: 3 }, { name: 'to-store', when: v => !inStore(v) }),
    ],
});
