import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { BotSDK } from '../../sdk/index';
import { REPO_ROOT } from './env';
import { fileStamp } from './util';

/** Default location: conductor/runs/<bot>/screenshots/<timestamp>-<label>.png (gitignored). */
function screenshotPath(bot: string, label = 'shot'): string {
    return join(REPO_ROOT, 'conductor/runs', bot, 'screenshots', `${fileStamp()}-${label}.png`);
}

/** Ask the attached browser client for its canvas and write it as PNG. Returns the absolute path. */
export async function captureScreenshot(
    sdk: BotSDK,
    bot: string,
    out?: string,
    label?: string,
    timeoutMs = 10_000,
): Promise<string> {
    const dataUrl = await sdk.sendScreenshot(timeoutMs);
    const m = /^data:image\/\w+;base64,(.*)$/.exec(dataUrl);
    if (!m) throw new Error('client returned an unexpected screenshot payload');
    const path = out ? resolve(out) : screenshotPath(bot, label);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from(m[1]!, 'base64'));
    return path;
}

/**
 * How long a run's screenshot waits for the client: a client with no canvas (the lite runner) never answers, so the
 * process waits this long before exiting on one.
 */
export const RUN_SCREENSHOT_TIMEOUT_MS = 3000;

const inFlight = new Set<Promise<unknown>>();

/**
 * `captureScreenshot` for a run's sinks: tracked, so the process can wait for it (settleScreenshots) before it
 * disconnects, while the run itself goes on without it.
 */
export function runScreenshot(sdk: BotSDK, bot: string, label: string): Promise<string> {
    const shot = captureScreenshot(sdk, bot, undefined, label, RUN_SCREENSHOT_TIMEOUT_MS);
    const done: Promise<unknown> = shot.catch(() => {}).finally(() => inFlight.delete(done));
    inFlight.add(done);
    return shot;
}

export const screenshotsPending = (): boolean => inFlight.size > 0;

/** Waits for every run screenshot still in flight; each is bounded by its timeout. Never rejects. */
export async function settleScreenshots(): Promise<void> {
    await Promise.all(inFlight);
}
