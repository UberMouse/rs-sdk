// Writes ironman-chain.json: the accounts of one real route run (a runs/<bot> folder with its before-<leg> saves and task
// recordings) at each leg's start, after its first phase, after its shopping, in its middle and before its last phase.
//   bun conductor/test/fixtures/routes/make-ironman-chain.ts <runs/bot folder>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../../../sdk/types';
import { QUESTS, questProgress } from '../../../lib/quests';
import type { Chain, ChainAccount } from '../../routes-chain';

const dir = process.argv[2]!;
const stampOf = (file: string) => file.slice(0, 24);
const saves = readdirSync(join(dir, 'saves'))
    .filter(f => f.includes('-before-'))
    .map(f => ({ at: stampOf(f), leg: f.slice(24).replace(/^-before-|\.sav$/g, '') }))
    .sort((a, b) => a.at.localeCompare(b.at));
const runs = readdirSync(dir)
    .filter(f => f.endsWith('.ticks.ndjson.gz'))
    .sort();

/** The head and the first state of a recording. */
function opening(
    file: string,
): { task: string; partOf?: string; bank?: Record<string, number>; state: BotWorldState } | null {
    const text = new TextDecoder().decode(Bun.gunzipSync(readFileSync(join(dir, file))));
    const [head, first] = text.split('\n', 2).map(l => JSON.parse(l || 'null'));
    return first?.k === 'p' && first.d.player ? { ...head.run, state: first.d } : null;
}

let bank: Record<string, number> = {};
const items: string[] = [];
const idOf = new Map<string, number>();
const nth = (name: string, id = 0): number => {
    if (!items.includes(name)) items.push(name);
    if (id) idOf.set(name, id);
    return items.indexOf(name);
};
const packed = (list: { name: string; count: number; id: number }[]): [number, number][] =>
    list.map(i => [nth(i.name, i.id), i.count]);

const chain: Chain = { from: dir.split('/').at(-1)!, items: [], ids: [], legs: [] };
saves.forEach(({ at, leg }, i) => {
    const until = saves[i + 1]?.at ?? '9';
    const rows = runs
        .filter(f => stampOf(f) >= at && stampOf(f) < until)
        .flatMap(f => opening(f) ?? [])
        .map(r => {
            bank = r.bank ?? bank;
            return { ...r, bank };
        });
    if (!rows.length) return;
    const shopped = rows.findLastIndex(r => r.task === 'shop') + 1;
    const marks: [string, number][] = [
        ['start', 0],
        ['first phase done', 1],
        ['shopping done', shopped],
        ['middle', Math.floor(rows.length / 2)],
        ['before the last phase', rows.length - 1],
    ];
    const seen = new Set<number>();
    const accounts = marks.flatMap(([when, n]): ChainAccount[] => {
        const row = rows[n];
        if (!row || seen.has(n)) return [];
        seen.add(n);
        const { state: s } = row;
        const quests = Object.keys(QUESTS).map(q => questProgress(s, q));
        return [
            {
                when,
                plan: row.partOf?.replace(/^.*Z-plan-/, '') ?? '',
                at: [s.player!.worldX, s.player!.worldZ, s.player!.level],
                hp: s.player!.hp,
                prayer: s.prayers.prayerPoints,
                xp: s.skills.map(k => k.experience),
                pack: packed(s.inventory),
                worn: packed(s.equipment),
                bank: Object.entries(row.bank).map(([name, count]) => [nth(name), count]),
                done: Object.keys(QUESTS).filter((_, q) => quests[q] === 'done'),
                begun: Object.keys(QUESTS).filter((_, q) => quests[q] === 'started'),
            },
        ];
    });
    chain.legs.push({ leg, accounts });
});
chain.items = items;
chain.ids = items.map(name => idOf.get(name) ?? 0);
const out = join(import.meta.dir, 'ironman-chain.json.gz');
writeFileSync(out, Bun.gzipSync(JSON.stringify(chain)));
console.log(`${chain.legs.length} legs, ${chain.legs.reduce((n, l) => n + l.accounts.length, 0)} accounts, ${out}`);
