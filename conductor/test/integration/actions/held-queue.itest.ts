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
import { blowing } from '../../../tasks/crafting/glass';
import { brewing, cleaning } from '../../../tasks/herblore';
import { alching } from '../../../tasks/spell-items';
import { itestTimeout, withFixtureBot } from '../harness';

const GRIMY_GUAM = 199;
const GUAM = 249;
const VIAL = 227;
const NEWT = 221;
const ATTACK_POTION_3 = 121;
const FEATHER = 314;
const SHAFT = 52;
const HEADLESS = 53;
const BOW = 855;
const BOW_UNSTRUNG = 66;
const FIRE_RUNE = 554;
const NATURE_RUNE = 561;
const PIPE = 1785;
const MOLTEN_GLASS = 1775;
const ORB = 567;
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

/** Walks FROM -> each of `to` carrying `queue` on a fixture holding `inventory`, asserting the bot arrives. */
const carried = (
    queue: HeldQueue,
    skills: Record<string, number>,
    inventory: { id: number; count: number }[],
    check: (s: NonNullable<ReturnType<LiveDriver['state']>>) => void,
    to = [TO],
    before: (s: NonNullable<ReturnType<LiveDriver['state']>>) => void = () => {},
) =>
    withFixtureBot({ position: FROM, skills, inventory }, async ({ sdk }) => {
        const driver = new LiveDriver(sdk, SINKS, TICK_STALL_MS);
        try {
            const ctx = Object.assign(driver, { carry: queue });
            before(sdk.getState()!);
            for (const t of to) {
                const r = await interpret(walkTo(ctx, t.x, t.z, 1), { driver });
                expect(r.kind === 'returned' && r.value.ok, JSON.stringify(r)).toBe(true);
            }
        } finally {
            driver.close();
        }
        check(sdk.getState()!);
    });

test(
    'a running walk carries an alch of the strung bow only',
    async () => {
        await carried(
            new HeldQueue(alching([BOW])),
            { Magic: 90 },
            // The unstrung bow of the same name sits in the lower slot.
            [
                { id: BOW_UNSTRUNG, count: 1 },
                { id: BOW, count: 1 },
                { id: FIRE_RUNE, count: 10 },
                { id: NATURE_RUNE, count: 2 },
            ],
            s => {
                expect(countItemId(s, BOW)).toBe(0);
                expect(countItemId(s, BOW_UNSTRUNG)).toBe(1);
                expect(countItemId(s, NATURE_RUNE)).toBe(1);
            },
        );
    },
    itestTimeout({}),
);

const craftingXp = (s: { skills: { name: string; experience: number }[] }) =>
    s.skills.find(k => k.name === 'Crafting')!.experience;

test(
    'a running walk carries a make: the glass is blown and the orbs dropped',
    async () => {
        const glass = 2;
        let start = 0;
        let end = 0;
        await carried(
            new HeldQueue(blowing()),
            { Crafting: 90 },
            [{ id: PIPE, count: 1 }, ...Array.from({ length: glass }, () => ({ id: MOLTEN_GLASS, count: 1 }))],
            s => {
                end = craftingXp(s);
                expect(countItemId(s, MOLTEN_GLASS)).toBe(0);
                expect(countItemId(s, ORB)).toBe(0);
                expect(countItemId(s, PIPE)).toBe(1);
            },
            // There and back: one leg is too short for both orbs.
            [TO, FROM],
            s => (start = craftingXp(s)),
        );
        // Orbs were made, not the glass merely dropped.
        expect(end).toBeGreaterThan(start);
    },
    itestTimeout({}),
);
