// What quest-legs.ts reads out of a run and compares it with: pure.

/** Ticks of each quest leg on c6fresh2's run, before the change under test. */
export const REFERENCE: Record<string, number> = {
    'restless-ghost': 550,
    'waterfall-rush': 2000,
    'fight-arena': 929,
    'rune-mysteries': 341,
    'priest-in-peril': 1990,
    'druidic-ritual': 833,
    'jungle-potion': 927,
    'knights-sword': 1367,
    'elemental-workshop': 838,
    'merlins-crystal': 1065,
    'holy-grail': 1891,
    'plague-city': 611,
    'lost-city': 944,
    'nature-spirit': 1089,
    'mortton-temple': 7596,
    'death-plateau': 1092,
    'troll-stronghold': 1178,
    'eadgars-ruse': 1877,
};

export interface RunRead {
    /** Each leg and prep the route ran: `status`, its plan's log, and whether the leg's goal held. */
    rows: { leg: string; status: string; reason: string; logFile: string | null; goalMet?: boolean }[];
    /** The route's stop kind, `none` when it printed no RESULT. */
    stop: string;
    reason: string;
}

/** The `LEG` and `RESULT` lines of a route run's output. */
export function readRun(out: string): RunRead {
    const read: RunRead = { rows: [], stop: 'none', reason: 'no RESULT line' };
    for (const l of out.split('\n')) {
        if (l.startsWith('LEG ')) read.rows.push(JSON.parse(l.slice(4)));
        if (!l.startsWith('RESULT ')) continue;
        const { stop, reason } = JSON.parse(l.slice(7));
        read.stop = stop?.kind ?? 'none';
        read.reason = stop?.reason ?? reason ?? '';
    }
    return read;
}

/** How often each phase of a plan log started, and how many of its phases ended in a death. */
export function readPlanLog(log: string): { phases: Record<string, number>; deaths: number } {
    const phases: Record<string, number> = {};
    let deaths = 0;
    for (const l of log.split('\n')) {
        if (l.includes('"type":"phase-start"')) {
            const { phase } = JSON.parse(l);
            phases[phase] = (phases[phase] ?? 0) + 1;
        }
        if (l.includes('"type":"phase-end"') && l.includes('"code":"died"')) deaths++;
    }
    return { phases, deaths };
}

/** Phases started clearly more often than in the reference: at least 2 more and half as often again. */
export function repeats(now: Record<string, number>, ref: Record<string, number>): string[] {
    return Object.entries(now)
        .filter(([p, n]) => n - (ref[p] ?? 0) >= 2 && n >= 1.5 * (ref[p] ?? 0))
        .map(([p, n]) => `${p} ${n}x/${ref[p] ?? 0}`);
}

export interface Play {
    leg: string;
    ticks: number;
    deaths: number;
    status: string;
    goal: boolean;
    repeated: string[];
    log: string;
}

export const reached = (run: RunRead, leg: string): boolean => {
    const row = run.rows.findLast(r => r.leg === leg);
    return run.stop === 'complete' && row?.status === 'done' && row.goalMet !== false;
};

/** Whether a leg is to be played again: it failed, or took more than 15% over its reference. */
export const suspect = (p: Play): boolean => !p.goal || p.deaths > 0 || p.ticks > 1.15 * (REFERENCE[p.leg] ?? Infinity);

export function line(p: Play): string {
    const ref = REFERENCE[p.leg];
    const diff = ref ? `${p.ticks >= ref ? '+' : ''}${(((p.ticks - ref) / ref) * 100).toFixed(1)}%` : '?';
    return `${p.leg}: ${p.ticks} ticks, ref ${ref ?? '?'}, ${diff}, deaths ${p.deaths}, ${p.status}, repeated ${p.repeated.join(', ') || 'none'}, log ${p.log}`;
}
