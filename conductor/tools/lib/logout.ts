// Takes a bot nobody is about to play out of the world, for tools/supervise.ts: on the real server playtime runs for as
// long as a player stands logged in. The getting safe first is the epilogue's (lib/epilogue.ts `leave`), told that the
// bot can be left nowhere: it eats, runs or teleports while the server would refuse a logout, then presses the button.
import { LiveDriver } from '../../core/drivers/live';
import { waitForLiveClient } from '../../../sdk/runner';
import { TICK_STALL_MS } from '../../lib/engine/watch';
import { type BotEnv, botInGame, connectSdk, disconnectQuietly, sleep } from '../../lib/env';
import { epilogueSummary, runEpilogue } from '../../lib/epilogue';

/** How often the gateway is asked whether the bot has left. */
const POLL_MS = 500;

/**
 * Logs the bot out and says whether the gateway then has it out of the game. Takes the controller lease: throws where
 * another holds it, or no client can be reached.
 */
export async function logOutBot(env: BotEnv, say: (line: string) => void): Promise<boolean> {
    const sdk = await connectSdk(env, 'control');
    let watch: ReturnType<typeof setInterval> | undefined;
    try {
        if (!(await waitForLiveClient(sdk))) return false;
        const driver = new LiveDriver(
            sdk,
            { event: () => {}, print: say, screenshot: async () => null },
            TICK_STALL_MS,
        );
        // A logged-out lite client publishes nothing more: the gateway says it has left, and the driver is closed.
        let gone = false;
        try {
            const done = await runEpilogue(driver, {
                leave: {
                    exposed: () => 'waiting with nobody playing it',
                    loggingOut: () => {
                        watch ??= setInterval(async () => {
                            if ((await botInGame(env)) !== false) return;
                            gone = true;
                            driver.close();
                        }, POLL_MS);
                    },
                    gone: () => gone,
                },
            });
            if (done) say(epilogueSummary(done));
        } finally {
            driver.close();
        }
        // the gateway hears of it a moment after the last state
        for (let i = 0; i < 6 && (await botInGame(env)) !== false; i++) await sleep(POLL_MS);
        return (await botInGame(env)) === false;
    } finally {
        clearInterval(watch);
        await disconnectQuietly(sdk);
    }
}
