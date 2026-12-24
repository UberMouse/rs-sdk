import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import type { BotSDK } from '../../../../sdk/index';
import type { BotWorldState } from '../../../../sdk/types';
import type { SaveConfig } from '../../../../sdk/test/utils/save-generator';
import { PARTNER_ENV, REPO_ROOT } from '../../../lib/env';
import { readIronmanStatus } from '../../../lib/ironman-status';
import { partnerItemId, sameAccount } from '../../../lib/partner';
import { decodeSave } from '../../../tools/lib/save-file';
import { exportSave } from '../../../tools/lib/saves';
import { type FixtureBot, itestTimeout, runTask, type TaskRun, withFixtureBot } from '../harness';

// Open ground in the south-east of Varrock, by the Phoenix Gang's weapon store; no other test goes there.
const SPOT = { x: 3254, z: 3388 };
const area = { ...SPOT, radius: 4 };
const VARP = { blackarmgang: 145, phoenixgang: 146 };
const COINS = 995;
const TRADE = 4;
const OFFER = 3322;
const ACCEPT = { offer: 3420, confirm: 3546 };

const one = (item: Parameters<typeof partnerItemId>[0]) => ({ id: partnerItemId(item), count: 1 });
/** Past the muggers there (level 6), who would attack a new account. */
const skills = { Attack: 40, Strength: 40, Defence: 40, Hitpoints: 45 };
const main: SaveConfig = {
    position: SPOT,
    skills,
    inventory: [one('phoenixkey2'), one('arravshield1')],
    varps: { [VARP.phoenixgang]: 9 },
};
const other: SaveConfig = {
    position: { x: SPOT.x + 1, z: SPOT.z },
    skills,
    inventory: [one('arravcertificate'), one('arravcertificate'), { id: COINS, count: 50 }],
    varps: { [VARP.blackarmgang]: 3 },
};

type Bot = Pick<FixtureBot, 'name' | 'env' | 'client'>;
const setPartner = (bot: Bot, partner: string) =>
    appendFileSync(join(REPO_ROOT, 'bots', bot.name, 'bot.env'), `${PARTNER_ENV}=${partner}\n`);

const IRON = { ironman: true, reason: 'none', source: 'live' };
const inSave = async (bot: Bot) => decodeSave((await exportSave(bot.env)).bytes);

/** The server's word on an account in the world, and the block in the save it would write now. */
async function isIron(bot: Bot): Promise<void> {
    expect(await readIronmanStatus(bot.env.webOrigin, bot.name), bot.name).toMatchObject(IRON);
    expect((await inSave(bot)).ironman, bot.name).toEqual({ eligible: true, reason: 'none' });
}

/**
 * Reads the server's word on the bots all the while `runs` last, and after them the saves: a run may leave its bot logged
 * out, and an account that is out has no live word. Each bot must have been read in the world after the trade, as
 * `isOver` tells from its pack.
 */
async function ironDuring<T>(bots: Bot[], isOver: (bot: Bot, pack: number[]) => boolean, runs: Promise<T>): Promise<T> {
    const run = { over: false };
    const after = new Set<string>();
    const watch = async () => {
        while (!run.over) {
            for (const bot of bots) {
                const pack = await inSave(bot).then(d => d.inventory.map(i => i.id));
                const s = await readIronmanStatus(bot.env.webOrigin, bot.name).catch(() => null);
                if (s?.source !== 'live') continue;
                expect(s, bot.name).toMatchObject(IRON);
                if (isOver(bot, pack)) after.add(bot.name);
            }
            await Bun.sleep(150);
        }
    };
    const [result] = await Promise.all([runs.finally(() => (run.over = true)), watch()]);
    expect([...after].toSorted()).toEqual(bots.map(b => b.name).toSorted());
    for (const bot of bots) expect((await inSave(bot)).ironman, bot.name).toEqual({ eligible: true, reason: 'none' });
    return result;
}
const detail = (run: TaskRun) => `${JSON.stringify(run.result)}\n${run.stdout.slice(-3000)}\n${run.stderr}`;
const has = (s: BotWorldState, id: number) => s.inventory.reduce((n, i) => n + (i.id === id ? i.count : 0), 0);

const packOf = (b: Uint8Array) =>
    decodeSave(b)
        .inventory.map(i => `${i.count}x${i.id}`)
        .toSorted();
const oneOf = (item: Parameters<typeof partnerItemId>[0]) => `1x${partnerItemId(item)}`;

/** Plays the other side by hand until `stop`: asks for a trade, then does what `turn` says on every tick of it. */
async function play(
    sdk: BotSDK,
    name: string,
    stop: () => boolean,
    turn: (s: BotWorldState, open: number) => Promise<void>,
) {
    let open = 0;
    let was = false;
    let asked = -Infinity;
    while (!stop()) {
        const s = sdk.getState();
        if (s?.trade?.isOpen) {
            if (!was) open++;
            was = true;
            await turn(s, open);
        } else {
            was = false;
            const him = s?.nearbyPlayers.find(p => sameAccount(p.name, name));
            if (s && him && s.tick - asked >= 11) {
                asked = s.tick;
                await sdk.sendInteractPlayer(him.index, TRADE);
            }
        }
        if (!stop()) await sdk.waitForTicks(1);
    }
    return open;
}
const put = async (sdk: BotSDK, s: BotWorldState, id: number, n = 1) => {
    for (const i of s.inventory.filter(x => x.id === id).slice(0, n))
        await sdk.sendClickComponentWithOption(OFFER, 1, i.slot);
};
const CERT = partnerItemId('arravcertificate');

/** Runs `goods` as a hand-over task on `bot` while `turn` plays the other side. */
async function against(
    bot: Bot,
    foe: FixtureBot,
    params: object,
    turn: (s: BotWorldState, open: number) => Promise<void>,
) {
    let over = false;
    const run = runTask(bot.name, 'hand-over', { area, ...params }, ['ticks:600']).finally(() => (over = true));
    const [result, opened] = await Promise.all([run, play(foe.sdk, bot.name, () => over, turn)]);
    return { run: result, opened };
}

test(
    'hand-over declines a stranger, a late item and a wrong amount, and both stay Iron Men',
    async () => {
        await withFixtureBot(
            main,
            async bot => {
                await withFixtureBot(
                    other,
                    async foe => {
                        const get = [{ item: 'arravcertificate' }];
                        const same = () => {
                            const s = foe.sdk.getState()!;
                            expect([has(s, CERT), has(s, COINS)]).toEqual([2, 50]);
                        };
                        await Promise.all([isIron(bot), isIron(foe)]);

                        // The partner is somebody else, who is not there: the requests of this one stay unanswered.
                        setPartner(bot, 'nobody_here');
                        const stranger = await against(bot, foe, { get, waitTicks: 60 }, async () => {});
                        expect(stranger.run.result, detail(stranger.run)).toMatchObject({ code: 'no-partner' });
                        expect(stranger.opened).toBe(0);

                        setPartner(bot, foe.name);
                        // Coins go up in the tick the other accept is read, then his own accept.
                        const late = await against(bot, foe, { get }, async (s, open) => {
                            const t = s.trade!;
                            if (t.screen === 'offer' && !t.myOffer.length) await put(foe.sdk, s, CERT);
                            else if (t.partnerAccepted && t.screen === 'offer') {
                                if (t.myOffer.length === 1) await put(foe.sdk, s, COINS);
                                await foe.sdk.sendClickComponent(ACCEPT.offer);
                            } else if (t.screen === 'confirm') await foe.sdk.sendClickComponent(ACCEPT.confirm);
                            expect(open).toBeLessThanOrEqual(4);
                        });
                        expect(late.run.result, detail(late.run)).toMatchObject({
                            status: 'failed',
                            code: 'wrong-offer',
                        });
                        expect(late.opened).toBe(4);
                        await foe.sdk.waitForTicks(3);
                        same();
                        await isIron(foe);
                        expect((await inSave(bot)).ironman).toEqual({ eligible: true, reason: 'none' });

                        const two = await against(bot, foe, { get }, async s => {
                            if (!s.trade!.myOffer.length) await put(foe.sdk, s, CERT, 2);
                            else await foe.sdk.sendClickComponent(ACCEPT.offer);
                        });
                        expect(two.run.result, detail(two.run)).toMatchObject({
                            status: 'failed',
                            code: 'wrong-offer',
                        });
                        await foe.sdk.waitForTicks(3);
                        same();
                        await isIron(foe);
                        expect((await inSave(bot)).ironman).toEqual({ eligible: true, reason: 'none' });
                    },
                    { iron: true },
                );
            },
            { connect: false, iron: true },
        );
    },
    itestTimeout({ taskMinutes: 12 }),
);

test(
    'two bots hand over the key, the half shield and a certificate, and stay Iron Men',
    async () => {
        await withFixtureBot(
            main,
            async bot => {
                await withFixtureBot(
                    other,
                    async foe => {
                        setPartner(bot, foe.name);
                        setPartner(foe, bot.name);
                        const half = [{ item: 'phoenixkey2' }, { item: 'arravshield1' }];
                        const until = ['ticks:900'];
                        const key = partnerItemId('phoenixkey2');
                        const there = await ironDuring(
                            [bot, foe],
                            (b, pack) => pack.includes(key) === (b === foe),
                            Promise.all([
                                runTask(bot.name, 'hand-over', { area, give: half }, until),
                                runTask(foe.name, 'hand-over', { area, get: half }, until),
                            ]),
                        );
                        for (const run of there) expect(run.result.status, detail(run)).toBe('done');

                        const cert = [{ item: 'arravcertificate' }];
                        const back = await ironDuring(
                            [bot, foe],
                            (b, pack) => pack.filter(i => i === CERT).length === 1,
                            Promise.all([
                                runTask(bot.name, 'hand-over', { area, get: cert }, until),
                                runTask(foe.name, 'hand-over', { area, give: cert }, until),
                            ]),
                        );
                        for (const run of back) expect(run.result.status, detail(run)).toBe('done');
                        const [mine, his] = await Promise.all([exportSave(bot.env), exportSave(foe.env)]);
                        expect(packOf(mine.bytes)).toEqual([oneOf('arravcertificate')]);
                        expect(packOf(his.bytes)).toEqual(
                            [
                                oneOf('phoenixkey2'),
                                oneOf('arravshield1'),
                                oneOf('arravcertificate'),
                                `50x${COINS}`,
                            ].toSorted(),
                        );
                    },
                    { connect: false, iron: true },
                );
            },
            { connect: false, iron: true },
        );
    },
    itestTimeout({ taskMinutes: 14 }),
);

test(
    'a partner whose client dies in the open trade costs nothing',
    async () => {
        await withFixtureBot(
            main,
            async bot => {
                await withFixtureBot(
                    other,
                    async foe => {
                        setPartner(bot, foe.name);
                        let gone = false;
                        const give = [{ item: 'phoenixkey2' }];
                        const get = [{ item: 'arravcertificate' }];
                        const run = runTask(bot.name, 'hand-over', { area, give, get, waitTicks: 150 }, ['ticks:600']);
                        await play(
                            foe.sdk,
                            bot.name,
                            () => gone,
                            async s => {
                                if (!s.trade!.myOffer.length) return put(foe.sdk, s, CERT);
                                // Both offers stand and nothing is agreed: the line goes dead.
                                if (!s.trade!.theirOffer.length) return;
                                gone = true;
                                await foe.client.stop();
                            },
                        );
                        const r = await run;
                        expect(r.result, detail(r)).toMatchObject({ status: 'failed', code: 'no-partner' });
                        const mine = await inSave(bot);
                        expect(mine.ironman).toEqual({ eligible: true, reason: 'none' });
                        expect(mine.inventory.map(i => i.id).toSorted()).toEqual(
                            main.inventory!.map(i => i.id).toSorted(),
                        );
                        const his = await inSave(foe);
                        expect(his.ironman).toEqual({ eligible: true, reason: 'none' });
                        expect(his.inventory.filter(i => i.id === CERT)).toHaveLength(2);
                    },
                    { iron: true },
                );
            },
            { connect: false, iron: true },
        );
    },
    itestTimeout({ taskMinutes: 6 }),
);

test(
    'coins put up in the tick our accept travels are declined on the second screen',
    async () => {
        // He logs in first: the server then takes his clicks of a tick before ours.
        await withFixtureBot(
            other,
            async foe => {
                await withFixtureBot(
                    main,
                    async bot => {
                        setPartner(bot, foe.name);
                        const get = [{ item: 'arravcertificate' }];
                        const { run } = await against(bot, foe, { get }, async s => {
                            const t = s.trade!;
                            if (t.screen === 'confirm') await foe.sdk.sendClickComponent(ACCEPT.confirm);
                            else if (!t.myOffer.length) await put(foe.sdk, s, CERT);
                            else {
                                if (t.myOffer.length === 1) await put(foe.sdk, s, COINS);
                                await foe.sdk.sendClickComponent(ACCEPT.offer);
                            }
                        });
                        expect(run.result, detail(run)).toMatchObject({ status: 'failed', code: 'wrong-offer' });
                        expect(run.result.reason, detail(run)).toContain('on the second screen');
                        await foe.sdk.waitForTicks(3);
                        const s = foe.sdk.getState()!;
                        expect([has(s, CERT), has(s, COINS)]).toEqual([2, 50]);
                        await isIron(foe);
                        expect((await inSave(bot)).ironman).toEqual({ eligible: true, reason: 'none' });
                    },
                    { connect: false, iron: true },
                );
            },
            { iron: true },
        );
    },
    itestTimeout({ taskMinutes: 5 }),
);
