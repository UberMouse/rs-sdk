import { describe, expect, test } from 'bun:test';
import type { BotAction } from '../../../sdk/types';
import {
    USE_EACH_STALL_TICKS,
    USE_WAIT_TICKS,
    useEachOnLoc,
    useItemOnItem,
    useItemOnLoc,
    useItemOnNpc,
} from '../../actions/use';
import { type World, world } from '../world';
import { refuse, runOp } from './harness';

const FEATHER = 314;
const SHAFT = 52;
const HEADLESS = 53;
const BUCKET_OF_WATER = 1929;
const fletcher = world().inv('Feather', 1, { id: FEATHER }).inv('Arrow shaft', 1, { id: SHAFT }).tick(1);
const [feathers, shafts] = fletcher.build().inventory;
const nothing = (w: World) => w.message('Nothing interesting happens.');

const playing = (w: World, animId: number) => {
    const b = w.build();
    return { ...b, player: { ...b.player!, animId } };
};

describe('useItemOnItem', () => {
    test('sends the use and succeeds on an inventory change', async () => {
        const made = fletcher.inv('Arrow shaft', 0).inv('Headless arrow', 1, { id: HEADLESS }).tick(2);
        const { result, sends } = await runOp([fletcher.build(), made.build()], ctx =>
            useItemOnItem(ctx, feathers!, shafts!),
        );
        expect(result).toEqual({ ok: true });
        expect(sends).toEqual([
            { type: 'useItemOnItem', sourceSlot: 0, targetSlot: 1, reason: 'use Feather on Arrow shaft' },
        ]);
    });

    test('a dialog opening, or an animation starting, is evidence too', async () => {
        const menu = fletcher.dialog({ options: ['Make X', 'Make 10', 'Make 5', 'Short Bow'] }).tick(2);
        const opened = await runOp([fletcher.build(), menu.build()], ctx => useItemOnItem(ctx, feathers!, shafts!));
        expect(opened.result).toEqual({ ok: true });

        const busy = fletcher.tick(2).build();
        const animating = { ...busy, player: { ...busy.player!, animId: 1248 } };
        const anim = await runOp([fletcher.build(), animating], ctx => useItemOnItem(ctx, feathers!, shafts!));
        expect(anim.result).toEqual({ ok: true });
    });

    test('an animation already playing at the send is not evidence; a new one is', async () => {
        const states = [playing(fletcher, 808), playing(fletcher.tick(2), 808), playing(fletcher.tick(3), 808)];
        const stale = await runOp(states, ctx => useItemOnItem(ctx, feathers!, shafts!));
        expect(stale.result).toEqual({
            ok: false,
            reason: 'timeout',
            message: 'Timeout using Feather on Arrow shaft',
        });
        const changed = [playing(fletcher, 808), playing(fletcher.tick(2), 1248)];
        const fresh = await runOp(changed, ctx => useItemOnItem(ctx, feathers!, shafts!));
        expect(fresh.result).toEqual({ ok: true });
    });

    test.each([true, false])('a block is not evidence (in combat: %p)', async inCombat => {
        const states = [fletcher.build(), playing(fletcher.player({ inCombat }).tick(2), 378)];
        const { result } = await runOp(states, ctx => useItemOnItem(ctx, feathers!, shafts!));
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    });

    test('a swing out of a fight is evidence', async () => {
        const states = [fletcher.build(), playing(fletcher.tick(2), 390)];
        const { result } = await runOp(states, ctx => useItemOnItem(ctx, feathers!, shafts!));
        expect(result).toEqual({ ok: true });
    });

    test('"Nothing interesting happens." ends it at once; an older one does not count', async () => {
        const old = nothing(fletcher);
        const { result, driver } = await runOp([old.build(), nothing(old.tick(3)).build()], ctx =>
            useItemOnItem(ctx, feathers!, shafts!),
        );
        expect(result).toEqual({ ok: false, reason: 'nothing-happened', message: 'Nothing interesting happens.' });
        expect(driver.state().tick).toBe(3);
    });

    test('one the server dropped in a delay is sent again a few ticks later', async () => {
        let n = 0;
        const { result, sends, driver } = await runOp(
            fletcher.series(1),
            ctx => useItemOnItem(ctx, feathers!, shafts!),
            { react: () => (++n === 2 ? s => ({ ...s, inventory: [] }) : undefined) },
        );
        expect(result).toEqual({ ok: true });
        expect(sends).toHaveLength(2);
        expect(driver.state().tick).toBeLessThan(8);
    });

    test('no evidence within the wait is a timeout; a refused send is send-failed', async () => {
        const quiet = await runOp(fletcher.series(1), ctx => useItemOnItem(ctx, feathers!, shafts!));
        expect(quiet.result).toEqual({
            ok: false,
            reason: 'timeout',
            message: 'Timeout using Feather on Arrow shaft',
        });
        expect(quiet.driver.state().tick).toBe(1 + USE_WAIT_TICKS);

        const refused = await runOp(fletcher.series(1), ctx => useItemOnItem(ctx, feathers!, shafts!), {
            respond: refuse,
        });
        expect(refused.result).toEqual({ ok: false, reason: 'send-failed', message: 'not connected' });
    });
});

describe('useItemOnLoc', () => {
    const fountain = world().inv('Bucket', 1).loc('Fountain', 3221, 3210).tick(1);
    const bucket = fountain.build().inventory[0]!;
    const loc = fountain.build().nearbyLocs[0]!;

    test('sends the use on the loc and succeeds on an inventory change', async () => {
        const filled = fountain.inv('Bucket', 0).inv('Bucket of water', 1, { id: BUCKET_OF_WATER }).tick(2);
        const { result, sends } = await runOp([fountain.build(), filled.build()], ctx =>
            useItemOnLoc(ctx, bucket, loc),
        );
        expect(result).toEqual({ ok: true });
        expect(sends).toEqual([
            { type: 'useItemOnLoc', itemSlot: 0, x: 3221, z: 3210, locId: loc.id, reason: 'use Bucket on Fountain' },
        ]);
    });

    test("I can't reach that! is cant-reach", async () => {
        const blocked = fountain.tick(2).message("I can't reach that!");
        const { result } = await runOp([fountain.build(), blocked.build()], ctx => useItemOnLoc(ctx, bucket, loc));
        expect(result).toEqual({ ok: false, reason: 'cant-reach', message: 'Cannot reach Fountain' });
    });
});

describe('a use that moves the player', () => {
    const tomb = world().inv("Glarial's pebble", 1, { id: 294 }).loc("Glarial's tombstone", 2560, 3445).tick(1);
    const pebble = tomb.build().inventory[0]!;
    const stone = tomb.build().nearbyLocs[0]!;
    const jumped = (n: number, at: { x: number; z: number; level?: number }) =>
        Array.from({ length: n }, (_, i) =>
            tomb
                .tick(2 + i)
                .player({ at })
                .build(),
        );

    test('a teleport onto the tomb floor is the effect of a use on a loc', async () => {
        const { result } = await runOp([tomb.build(), ...jumped(3, { x: 2554, z: 9844 })], ctx =>
            useItemOnLoc(ctx, pebble, stone),
        );
        expect(result).toEqual({ ok: true });
    });

    test('a change of floor alone is an effect', async () => {
        const { result } = await runOp([tomb.build(), ...jumped(3, { x: 2560, z: 3446, level: 1 })], ctx =>
            useItemOnLoc(ctx, pebble, stone),
        );
        expect(result).toEqual({ ok: true });
    });

    test('a teleport is also the effect of an item used on an item, and one step is too', async () => {
        const [a, b] = world()
            .inv('Feather', 1, { id: FEATHER })
            .inv('Arrow shaft', 1, { id: SHAFT })
            .tick(1)
            .build().inventory;
        const start = world().inv('Feather', 1, { id: FEATHER }).inv('Arrow shaft', 1, { id: SHAFT }).tick(1);
        for (const dest of [
            { x: 3300, z: 3200 },
            { x: 3201, z: 3200 },
        ]) {
            const states = [
                start.player({ at: { x: 3200, z: 3200 } }).build(),
                start.tick(2).player({ at: dest }).build(),
            ];
            const { result } = await runOp(states, ctx => useItemOnItem(ctx, a!, b!));
            expect(result).toEqual({ ok: true });
        }
    });

    test('a bot running toward the loc is a walk, so the use times out', async () => {
        const walking = Array.from({ length: USE_WAIT_TICKS + 2 }, (_, i) =>
            tomb
                .tick(2 + i)
                .player({ at: { x: 3222 + 2 * (i + 1), z: 3218 } })
                .build(),
        );
        const { result } = await runOp([tomb.build(), ...walking], ctx => useItemOnLoc(ctx, pebble, stone));
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    });
});

describe('useItemOnNpc', () => {
    const GARGOYLE = 7;
    const ROCK_HAMMER = 4162;
    const BAG_OF_SALT = 4161;
    const hammered = world()
        .inv('Rock hammer', 1, { id: ROCK_HAMMER })
        .npc('Gargoyle', 3226, 3295, { index: GARGOYLE, hp: 6 })
        .tick(1);
    const [hammer] = hammered.build().inventory;
    const [gargoyle] = hammered.build().nearbyNpcs;

    test('sends the use on the NPC index and succeeds on the animation it starts', async () => {
        const swing = hammered.tick(2).player({ animId: 401 });
        const { result, sends } = await runOp([hammered.build(), swing.build()], ctx =>
            useItemOnNpc(ctx, hammer!, gargoyle!),
        );
        expect(result).toEqual({ ok: true });
        expect(sends).toEqual([
            { type: 'useItemOnNpc', itemSlot: 0, npcIndex: GARGOYLE, reason: 'use Rock hammer on Gargoyle' },
        ]);
    });

    test("with `effect` an attack swing is no evidence, the use's own message is", async () => {
        const effect = /cracks apart|isn't weak enough/i;
        const swing = hammered.tick(2).player({ animId: 401 });
        const swung = await runOp(
            [hammered.build(), ...Array.from({ length: USE_WAIT_TICKS + 2 }, (_, i) => swing.tick(2 + i).build())],
            ctx => useItemOnNpc(ctx, hammer!, gargoyle!, effect),
        );
        expect(swung.result).toMatchObject({ ok: false, reason: 'timeout' });
        const said = hammered.tick(2).player({ animId: 401 }).message("The gargoyle isn't weak enough to be harmed.");
        const { result } = await runOp([hammered.build(), said.build()], ctx =>
            useItemOnNpc(ctx, hammer!, gargoyle!, effect),
        );
        expect(result).toEqual({ ok: true });
    });

    test('a bag of salt used up (the stack shrinks) is evidence', async () => {
        const salted = world()
            .inv('Bag of salt', 5, { id: BAG_OF_SALT })
            .npc('Rockslug', 3226, 3295, { index: 8, hp: 3 })
            .tick(1);
        const [bag] = salted.build().inventory;
        const [slug] = salted.build().nearbyNpcs;
        const used = salted.inv('Bag of salt', 4, { id: BAG_OF_SALT }).tick(2);
        const { result } = await runOp([salted.build(), used.build()], ctx => useItemOnNpc(ctx, bag!, slug!));
        expect(result).toEqual({ ok: true });
    });

    test('a refused send, the cant-reach message and a silent target are each a failure', async () => {
        const refused = await runOp([hammered.build()], ctx => useItemOnNpc(ctx, hammer!, gargoyle!), {
            respond: refuse,
        });
        expect(refused.result).toMatchObject({ ok: false, reason: 'send-failed' });

        const cant = await runOp([hammered.build(), hammered.tick(2).message("I can't reach that!").build()], ctx =>
            useItemOnNpc(ctx, hammer!, gargoyle!),
        );
        expect(cant.result).toEqual({ ok: false, reason: 'cant-reach', message: 'Cannot reach Gargoyle' });

        const silent = await runOp(
            Array.from({ length: USE_WAIT_TICKS + 2 }, (_, i) => hammered.tick(1 + i).build()),
            ctx => useItemOnNpc(ctx, hammer!, gargoyle!),
        );
        expect(silent.result).toEqual({
            ok: false,
            reason: 'timeout',
            message: 'Timeout using Rock hammer on Gargoyle',
        });
    });
});

const slots = (sends: BotAction[]) => sends.map(s => (s.type === 'useItemOnLoc' ? s.itemSlot : -1));

describe('useEachOnLoc', () => {
    const SAND = 1783;
    const sandy = world().inv('Bucket of sand', 3, { id: SAND }).loc('Furnace', 3222, 3219).tick(1);
    const furnace = sandy.build().nearbyLocs[0]!;

    test('sends one a tick, each at the slot sent longest ago, and ends once none is held', async () => {
        const two = sandy.inv('Bucket of sand', 3, { id: SAND }).tick(3);
        const gone = sandy.inv('Bucket of sand', 0, { id: SAND }).tick(5);
        const { result, sends } = await runOp(
            [sandy.build(), sandy.tick(2).build(), two.build(), two.tick(4).build(), gone.build()],
            ctx => useEachOnLoc(ctx, SAND, furnace),
        );
        expect(result).toEqual({ ok: true });
        expect(slots(sends)).toEqual([0, 1, 2, 0]);
    });

    test('gives up when the count stays put', async () => {
        const { result, sends } = await runOp([sandy.build()], ctx => useEachOnLoc(ctx, SAND, furnace));
        expect(result).toEqual({
            ok: false,
            reason: 'timeout',
            message: 'use Bucket of sand on Furnace: 3 left unused',
        });
        expect(sends).toHaveLength(USE_EACH_STALL_TICKS);
    });

    test('ends on a cant-reach refusal', async () => {
        const refused = sandy.tick(2).message("I can't reach that!");
        const { result } = await runOp([sandy.build(), refused.build()], ctx => useEachOnLoc(ctx, SAND, furnace));
        expect(result).toEqual({ ok: false, reason: 'cant-reach', message: "I can't reach that!" });
    });
});
