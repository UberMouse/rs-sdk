// What a supervisor says of the legs that deaths hold back (lib/deaths.ts), and of a route that waits because of them: a WATCHDOG line
// each, which wakes whoever conducts the run (wake.ts), and what run-alarm.ts knows of them by in the log.
import { existsSync, readFileSync } from 'node:fs';
import { type BarredLeg, barredLegs, type Death } from './deaths';
import { replaceFile } from './kept-file';
import { errMessage } from './util';

export const LEG_BARRED = /^WATCHDOG \S+ leg-barred (.+?): /;
export const LEG_FREE = /^no longer held back by deaths: (.+)$/;
export const DEATHS_WAIT = /^WATCHDOG \S+ deaths-wait: /;
/** Said by the route at each player's kill (lib/live-run/route.ts). */
export const PLAYER_KILL = /^WATCHDOG \S+ player-kill /;

const goOn = (bot: string) =>
    `See to its gear and what killed it, then \`touch conductor/runs/${bot}/route-reload\` or change the code`;
const where = ({ tile, by }: Death): string =>
    `${tile ? `at (${tile.x},${tile.z},${tile.level})` : 'at a place not seen'} by ${by ?? 'nothing seen'}`;

const barredLine = (bot: string, { leg, why, deaths, othersGoOn }: BarredLeg): string =>
    `WATCHDOG ${bot} leg-barred ${leg}: not played again, ${why}: ${deaths.slice(-2).map(where).join(', then ')}. ` +
    `${othersGoOn ? 'The other legs go on. ' : ''}${goOn(bot)}`;

/** `stillIn`: why the bot could not be logged out; null where it is out. */
export const deathsWaitLine = (bot: string, reason: string, stillIn: string | null): string =>
    `WATCHDOG ${bot} deaths-wait: nothing is played until somebody has looked, and the bot is ${stillIn === null ? 'logged out' : `NOT logged out (${stillIn})`}. ` +
    // held for player kills alone, the reason names the command: a reload would leave them counted
    `${reason.includes('player kills:') && !reason.includes('(without ') ? '' : `${goOn(bot)}. `}${reason}`;

/** Says each barred leg once, over restarts of the supervisor too, by what it keeps in `kept`. */
export class BarredLegs {
    private readonly told: Set<string>;
    /** Those that a supervisor before this one said: its log may be another run's by now. */
    private readonly before: Set<string>;

    constructor(
        private readonly o: {
            bot: string;
            /** deaths.json. */
            deaths: string;
            kept: string;
            ping(line: string): void;
            log(line: string): void;
        },
    ) {
        this.told = new Set(readKept(o.kept));
        this.before = new Set(this.told);
    }

    /**
     * Looks at the deaths on file. `settled`: no leg is under way whose last death may still turn out to have come after a gain; else
     * only a leg that is free again is said.
     */
    look(settled: boolean): void {
        const { bot, deaths, kept, ping, log } = this.o;
        const barred = barredLegs(deaths);
        const was = this.told.size;
        for (const leg of [...this.told].filter(l => !barred.some(b => b.leg === l))) {
            this.told.delete(leg);
            this.before.delete(leg);
            log(`no longer held back by deaths: ${leg}`);
        }
        const begun = settled ? barred.filter(b => !this.told.has(b.leg)) : [];
        for (const b of barred) if (this.before.delete(b.leg)) log(barredLine(bot, b));
        for (const b of begun) {
            // said only once it is out: one that fails is said at the next look
            ping(barredLine(bot, b));
            this.told.add(b.leg);
        }
        if (begun.length === 0 && this.told.size === was) return;
        try {
            replaceFile(kept, JSON.stringify([...this.told]));
        } catch (e) {
            log(`the legs held back are not kept: ${errMessage(e)}`);
        }
    }
}

function readKept(path: string): string[] {
    try {
        const legs: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
        return Array.isArray(legs) ? legs.filter(l => typeof l === 'string') : [];
    } catch {
        return [];
    }
}
