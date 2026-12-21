import { expect, test } from 'bun:test';
import type { ActionResult, BotAction } from '../../../../sdk/types';
import { HeldQueue, workQueue } from '../../../actions/held-queue';
import { walkTo } from '../../../actions/walk';
import { LiveDriver } from '../../../core/drivers/live';
import { interpret } from '../../../core/interpret';
import { TICK_STALL_MS } from '../../../lib/engine';
import type { Sinks } from '../../../lib/task';
import { countItemId } from '../../../lib/util';
import { assembling } from '../../../tasks/fletching';
import { brewing, cleaning } from '../../../tasks/herblore';
import { itestTimeout, withFixtureBot } from '../harness';

const GRIMY_GUAM = 199;
const GUAM = 249;
const VIAL = 227;
const NEWT = 221;
const ATTACK_POTION_3 = 121;
const FEATHER = 314;
const SHAFT = 52;
const HEADLESS = 53;
const SINKS: Sinks = { event: () => {}, print: () => {}, screenshot: async () => null };
// Open ground north-east of the Lumbridge spawn; nothing on the ground is touched.
const FROM = { x: 3222, z: 3218 };
const TO = { x: 3230, z: 3243 };

/** A live driver that keeps the tick and tile of every item use it sends. */
class Recording extends LiveDriver {
    readonly useTicks: number[] = [];
    readonly useTiles: { x: number; z: number }[] = [];
    override async send(a: BotAction): Promise<ActionResult> {
        if (a.type === 'useItemOnItem' || a.type === 'useInventoryItem') {
            const s = this.state();
            this.useTicks.push(s.tick);
            this.useTiles.push({ x: s.player!.worldX, z: s.player!.worldZ });
        }
        return super.send(a);
    }
}

// Few enough that the uses, at about one a tick, are done well before the walk is.
const POTIONS = 3;
/** Whether any tick sent two uses together (a refused resend counts too, so no exact numbers are asserted). */
const sentTwoOnATick = (ticks: number[]) => ticks.some((t, i) => ticks.indexOf(t) !== i);
const each = (id: number) => Array.from({ length: POTIONS }, () => ({ id, count: 1 }));

test(
    'a running walk carries a queue: rounds of uses are taken and the bot arrives',
    async () => {
        await withFixtureBot(
            // High enough that the XP (25x locally) raises no level: a level-up dialog holds the queue, and no guard
            // runs here.
            { position: FROM, skills: { Herblore: 90 }, inventory: [VIAL, GUAM, NEWT, GRIMY_GUAM].flatMap(each) },
            async ({ sdk }) => {
                const driver = new Recording(sdk, SINKS, TICK_STALL_MS);
                const queue = new HeldQueue([...brewing([{ unf: 'guam', secondary: 'Eye of newt' }]), ...cleaning()]);
                const ctx = Object.assign(driver, { carry: queue });
                try {
                    const r = await interpret(walkTo(ctx, TO.x, TO.z, 1), { driver });
                    expect(r.kind === 'returned' && r.value.ok, JSON.stringify(r)).toBe(true);
                } finally {
                    driver.close();
                }
                const s = sdk.getState()!;
                expect(countItemId(s, ATTACK_POTION_3)).toBe(POTIONS);
                expect(countItemId(s, GUAM)).toBe(POTIONS);
                expect(countItemId(s, GRIMY_GUAM)).toBe(0);
                const { useTicks, useTiles } = driver;
                expect(sentTwoOnATick(useTicks)).toBe(true);
                // The bot ran on while they were sent (a walk is a tile a tick).
                const tiles = useTiles
                    .slice(1)
                    .reduce(
                        (n, t, i) => n + Math.max(Math.abs(t.x - useTiles[i]!.x), Math.abs(t.z - useTiles[i]!.z)),
                        0,
                    );
                expect(tiles).toBeGreaterThan(useTicks.at(-1)! - useTicks[0]!);
            },
        );
    },
    itestTimeout({}),
);

test(
    'workQueue standing assembles stacks to the end, two uses a round',
    async () => {
        const uses = 20;
        await withFixtureBot(
            {
                position: FROM,
                skills: { Fletching: 90 },
                inventory: [FEATHER, SHAFT].map(id => ({ id, count: uses * 15 })),
            },
            async ({ sdk }) => {
                const driver = new Recording(sdk, SINKS, TICK_STALL_MS);
                try {
                    const r = await interpret(workQueue(driver, new HeldQueue(assembling('headless arrow'))), {
                        driver,
                    });
                    expect(r.kind, JSON.stringify(r)).toBe('returned');
                } finally {
                    driver.close();
                }
                const s = sdk.getState()!;
                expect(countItemId(s, HEADLESS)).toBe(uses * 15);
                expect(countItemId(s, FEATHER) + countItemId(s, SHAFT)).toBe(0);
                expect(sentTwoOnATick(driver.useTicks)).toBe(true);
            },
        );
    },
    itestTimeout({}),
);
