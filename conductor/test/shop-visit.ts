// The Lumbridge general store as the shop task's tests visit it.
import shop from '../tasks/shop';
import { shopReact } from './react';
import { refusalResult } from './stops';
import { world } from './world';

export const KEEPER = { x: 3212, z: 3247 };
export const OPEN = 'Trade Shop keeper';
export const CLOSE = 'close shop';
export const LINES = [
    { name: 'Hammer', count: 5, buyPrice: 2 },
    { name: 'Tinderbox', count: 0, buyPrice: 1 },
    { name: 'Pot', count: 40, buyPrice: 1 },
];
export const PAYS = { logs: 4, shrimps: 1 };
export const react = shopReact(LINES, PAYS);
export const standing = world()
    .player({ at: KEEPER })
    .npc('Shop keeper', KEEPER.x, KEEPER.z + 1, { index: 4, options: ['Talk-to', 'Trade'] });
export const carrying = standing.inv('Coins', 100).inv('Logs', 3).inv('Shrimps', 1);
export const NPC = { npc: 'Shop keeper' };
export const refusal = refusalResult(shop, carrying);
