// Varrock West's booth as the bank task's tests visit it.
import bank from '../tasks/bank';
import { bankReact } from './react';
import type { Simulation } from './simulate';
import { type World, world } from './world';
import { refusalResult } from './stops';

export const AREA = { x: 3185, z: 3436, radius: 6 };
export const BOOTH = { x: 3185, z: 3433 };
export const OPEN = 'Bank Bank booth';
export const CLOSE = 'close bank';
export const BANK_CONTENTS = [
    { name: 'Bones', count: 5 },
    { name: 'Copper ore', count: 20 },
];
export const react = bankReact(BANK_CONTENTS);
export const standing = world()
    .player({ at: { x: AREA.x, z: AREA.z } })
    .loc('Bank booth', BOOTH.x, BOOTH.z, { options: ['Bank', 'Collect'] });
export const carrying = standing.inv('Logs', 2).inv('Bronze axe', 1).inv('Shrimps', 1);
/**
 * The bank opens on tick 1 and a transfer sent then lands on tick 2, the tick HP drops: the low-HP
 * guard cancels the op's wait before it sees the items move, so the op never reports them.
 */
export const hurtOnLanding = (w: World) => w.series(40, (x, i) => x.player({ hp: i >= 2 && i < 4 ? 3 : 10 }));
/** The actions sent with this reason, in order. */
export const sentAs = (r: Simulation, reason: string) =>
    r.commands.flatMap(c => (c.type === 'send' && c.action.reason === reason ? [c.action] : []));
export const refusal = refusalResult(bank, carrying);
