// Whether the last process left the bot poisoned, conductor/runs/<bot>/poison.json: there while it is, gone once it is not. With a
// new client as well nothing in the game says so until the poison's next hit, up to 32 ticks in which a long walk may be begun.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { replaceFile } from './kept-file';
import { isPoisoned } from './poison';
import { errMessage } from './util';

export const poisonRecordPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'poison.json');

/** The bot was poisoned when the last process saw it. The memory believes it until the hits do not come (lib/poison.ts `known`). */
export const wasPoisoned = (path: string): boolean => existsSync(path);

/** Keeps the record by the states the run reads, written only when it changes. */
export function poisonRecorder(path: string, warn: (msg: string) => void): (s: BotWorldState) => void {
    let kept = wasPoisoned(path);
    return s => {
        const now = isPoisoned(s);
        // a state from before the account is sent says nothing
        if (now === kept || !s.player) return;
        kept = now;
        try {
            if (now) replaceFile(path, JSON.stringify({ tick: s.tick }));
            else rmSync(path, { force: true });
        } catch (e) {
            warn(`poison.json: ${errMessage(e)}`);
        }
    };
}
