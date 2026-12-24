// The build report (report.ts) as the lines `bun run world` and `--check` print.
import { NEAR_MISS_GAP, type CheckId } from './checks';
import { coord } from './render/common';
import type { BuildReport } from './report';
import { WAY_BACK } from './sources/connectors';
import type { CrossingDerivation } from './sources/crossing-misses';
import { CROSS } from './sources/gate-types';
import { coordTile } from './sources/runescript';
import type { Area, Tile } from './types';
import { NEAREST_RADIUS, type Hint, type HintScan, type Unreached } from './unreached';
import { cmp, push, tally } from './util';

const counts = (r: Partial<Record<string, number>>): string =>
    Object.entries(r)
        .map(([k, n]) => `${k} ${n}`)
        .join(', ');

const NPC_SAMPLE = 10;

/** A heading and the items under it, indented; nothing when there are none. */
const list = (head: string, xs: readonly string[]): string[] => (xs.length ? [head, ...xs.map(x => `  ${x}`)] : []);

export function formatReport(report: BuildReport): string[] {
    const lines = [`features: ${counts(report.features)}`, `sites: ${counts(report.sites)}`];
    lines.push(
        report.uncovered.length
            ? `ERROR coverage: ${report.uncovered.length} sites outside every area:`
            : 'coverage: every site of a covered kind lies in an area',
        ...report.uncovered.map(id => `  ${id}`),
    );
    // Monster spawns lie all over the map, so these run to hundreds and a full list buries the rest
    // of the report: the count shows when it moves, and the first ids (sites sort by id) give a few
    // to look up.
    const sample = report.npcUncovered.slice(0, NPC_SAMPLE);
    if (report.npcUncovered.length)
        lines.push(
            `warning: ${report.npcUncovered.length} npc site${report.npcUncovered.length === 1 ? '' : 's'} outside every area${
                report.npcUncovered.length > sample.length ? `, the first ${sample.length}` : ''
            }:`,
            ...sample.map(id => `  ${id}`),
        );
    if (Object.keys(report.unpacked).length)
        lines.push(`warning: placements with no config in the pack: ${counts(report.unpacked)}`);
    if (report.log.length) lines.push(`warning: ${report.log.length} sites logged:`, ...report.log.map(l => `  ${l}`));
    const c = report.connectors;
    const underived = Object.values(c.underived).reduce((n, locs) => n + locs.length, 0);
    lines.push(
        `connectors: ${c.derived} derived on ${c.locs} locs, ${c.oneWay.length} one-way, ${underived} underived`,
    );
    if (c.oneWay.length)
        lines.push(
            `warning: ${c.oneWay.length} one-way connectors (none back within ${WAY_BACK} tiles):`,
            ...c.oneWay.map(l => `  ${l}`),
        );
    if (c.offLand.length)
        lines.push(`warning: ${c.offLand.length} connectors land off walkable land:`, ...c.offLand.map(l => `  ${l}`));
    if (underived)
        lines.push(
            `warning: ${underived} connector ops with no landing, by what stopped them:`,
            ...Object.entries(c.underived).flatMap(([reason, locs]) => [
                `  ${reason}: ${locs.length}`,
                `    ${locs.join(', ')}`,
            ]),
        );
    const q = report.quests;
    lines.push(`quests: ${q.count}, ${q.overrides.length} of them from gates.ts overrides (${q.overrides.join(', ')})`);
    if (q.unread.length)
        lines.push(
            `ERROR quests: ${q.unread.length} journal calls or quests not read, with no override in gates.ts:`,
            ...q.unread.map(u => `  ${u}`),
        );
    if (q.stale.length)
        lines.push(`ERROR quests: ${q.stale.length} entries in gates.ts not needed:`, ...q.stale.map(u => `  ${u}`));
    const t = report.transports;
    lines.push(`transports: ${t.ships} ship rows on ${t.routes} routes, ${t.curated} curated rows`);
    lines.push(
        ...list(
            `ERROR transports: ${t.unreached.length} sail sites no npc op reaches (derive, curate or list them out of scope in gates.ts):`,
            t.unreached,
        ),
        ...list(
            `ERROR transports: ${t.staleOutOfScope.length} sail sites gates.ts lists out of scope are gone or now reached:`,
            t.staleOutOfScope,
        ),
        ...list(`warning: ${t.underived.length} sail scripts the walker could not finish:`, t.underived),
        ...list(`warning: ${t.other.length} transport requirements in no other form:`, t.other),
        ...list(`sail paths left out as quest windows: ${t.windows.length}`, t.windows),
        ...(t.unusedRoutes.length ? [`sail routes no npc sails: ${t.unusedRoutes.join(', ')}`] : []),
        ...list(`transports out of scope (gates.ts): ${t.outOfScope.length}`, t.outOfScope),
    );
    const g = report.gates;
    lines.push(
        `gates: ${g.candidates} candidates, by kind ${counts(g.kinds)}; ${g.placed} placed; requirement forms ${counts(g.forms)}`,
        ...list(
            `ERROR gates: ${g.unreviewed.length} candidates gates.ts does not review (confirm or reject each):`,
            g.unreviewed,
        ),
        ...list(`ERROR gates: ${g.stale.length} gates.ts entries the scan no longer finds:`, g.stale),
        ...list(
            `ERROR gates: ${g.drifted.length} gates.ts overrides whose scan proposal changed (read each trigger again):`,
            g.drifted,
        ),
        ...list(`ERROR gates: ${g.invalid.length} gates.ts entries malformed or at odds with the scan:`, g.invalid),
        ...list(`ERROR gates: ${g.unnamed.length} quest stages no constant names:`, g.unnamed),
        ...list(`warning: ${g.unplaced.length} gates with no placed loc:`, g.unplaced),
        ...list(`warning: ${g.other.length} gate requirements in no other form:`, g.other),
        ...list(
            `warning: ${g.skippedCheckers.length} *_checker procs not read as tool checkers (a script testing one reads as unread):`,
            g.skippedCheckers,
        ),
        ...list(
            `warning: ${g.untimedQueues.length} moving scripts queued with a delay or on the weak queue, run by the scan in the order queued and as if they ran:`,
            g.untimedQueues,
        ),
        ...list(`gates the scan can't settle (unclear): ${g.unclear.length}`, g.unclear),
        ...list(`quest windows, kept out of the fill: ${g.windows.length}`, g.windows),
    );
    const l = g.landings;
    lines.push(
        `gate moves on objects: ${l.counts.to} to, ${l.counts.landings} landings, ${l.counts.opens} opens, ` +
            `${l.counts.underived} underived (rows; ${l.counts.windows} quest windows left as they are); ` +
            `${l.rolled} gate rows behind a roll`,
    );
    // The underived rows by trigger: how many, then each construct that stopped one, with its script line.
    const byTrigger = new Map<string, { rows: string[]; reasons: Set<string> }>();
    for (const u of l.underived) {
        const entry = byTrigger.get(u.trigger) ?? { rows: [], reasons: new Set<string>() };
        byTrigger.set(u.trigger, entry);
        entry.rows.push(`${u.loc} ${coord(u.tile)}`);
        for (const r of u.reasons) entry.reasons.add(r);
    }
    if (byTrigger.size)
        lines.push(
            `warning: ${l.counts.underived} gate rows on objects with no landing derived, by trigger:`,
            ...[...byTrigger]
                .sort(([a, x], [b, y]) => y.rows.length - x.rows.length || cmp(a, b))
                .flatMap(([trigger, entry]) => [
                    `  ${trigger}: ${entry.rows.length} (${entry.rows.join(', ')})`,
                    ...[...entry.reasons].sort(cmp).map(r => `    ${r}`),
                ]),
        );
    lines.push(
        ...list(
            `warning: ${l.offLand.length} gate landings off walkable land, left out:`,
            l.offLand.map(
                o => `${o.trigger} ${o.loc} ${coord(o.tile)} from ${coord(o.stand)} -> ${coord(o.landing)} (${o.at})`,
            ),
        ),
        ...list(
            `warning: ${l.unlanded.length} stands of gate rows with landings that give no landing, left out:`,
            l.unlanded.map(
                u => `${u.trigger} ${u.loc} ${coord(u.tile)} from ${coord(u.stand)}: ${u.reasons.join('; ')}`,
            ),
        ),
        ...list(
            `warning: ${l.unrolled.length} gate rows behind a roll the row can't take, left without one:`,
            l.unrolled.map(u => `${u.trigger} ${u.loc} ${coord(u.tile)}: ${u.reasons.join('; ')}`),
        ),
        ...list(
            `warning: ${l.waited.length} free gate landings reached past a wait only (a var against map_clock), read as free:`,
            l.waited.map(
                w =>
                    `${w.trigger} ${w.loc} ${coord(w.tile)} from ${coord(w.stand)} -> ${coord(w.landing)}: ${w.waits.join('; ')}`,
            ),
        ),
        ...list(
            `warning: ${l.stepped.length} gate landings on a tile of the loc itself, landed on the tiles stepped out to:`,
            l.stepped.map(
                m =>
                    `${m.trigger} ${m.loc} ${coord(m.tile)} from ${coord(m.stand)} -> ${coord(m.landing)}: ${m.to.map(coord).join(', ')}`,
            ),
        ),
        ...formatScripted(report.scripted),
        ...formatTeleports(report.teleports),
        ...formatNpcTeleports(report.npcTeleports),
        ...formatCurated(report.curated),
        ...list(
            `warning: ${report.unpriced.length} crossing costs the distances could not price, those edges not taken:`,
            report.unpriced,
        ),
        ...list(
            `warning: ${report.stranded.length} random landings no walk leaves for the rest of their row's, given no spread:`,
            report.stranded,
        ),
        ...list(
            `ERROR unreached: ${report.unreached.invalid.length} areas.ts EXPECTED_UNREACHED entries name no such area, or a site key no site or several sites hold (a typo?):`,
            report.unreached.invalid,
        ),
        ...list(
            `ERROR unreached: ${report.unreached.stale.length} areas.ts EXPECTED_UNREACHED entries no unreached site matches (reached now, or gone):`,
            report.unreached.stale,
        ),
    );
    return lines;
}

/**
 * What each check finds, as its ERROR lines name it, the allow.ts table it is curated in, and what makes an entry
 * of it invalid (default: a site key no site or several sites hold).
 */
const CHECKS: Record<CheckId, { finds: string; table: string; invalid?: string }> = {
    unclaimed: {
        finds: 'placed configs with a gather or processing trigger no rule claimed',
        table: 'UNCLAIMED_ALLOW',
        invalid: 'naming no config, or a config no map places',
    },
    'near-miss': {
        finds: `sites 1-${NEAR_MISS_GAP} tiles outside a leaf area not their own`,
        table: 'NEAR_MISS_ALLOW',
    },
    split: {
        finds: 'same-config site pairs split across leaf areas with features within their SITE_RADIUS',
        table: 'SPLIT_ALLOW',
    },
    stand: {
        finds: 'stands cut off from most of their members or from a bank',
        table: 'STAND_ALLOW',
    },
    moving: {
        finds: 'fishing movement enums feeding several sites, or fishing sites whose spots move out of their area',
        table: 'MOVING_ALLOW',
    },
};

/**
 * Each check's count found and allowed, with how many each reason allows when the check counts them, then its
 * findings left, invalid entries and stale ones: all errors.
 */
export function formatChecks(checks: BuildReport['checks']): string[] {
    return (Object.keys(CHECKS) as CheckId[]).flatMap(id => {
        const c = checks[id];
        const { finds, table, invalid = 'with a site key no site or several sites hold' } = CHECKS[id];
        return [
            `checks: ${id}: ${c.left.length + c.allowed} ${finds}, ${c.allowed} allowed by allow.ts ${table}`,
            ...(c.reasons ?? []).map(([reason, n]) => `  ${n} ${reason}`),
            ...list(`ERROR ${id}: ${c.left.length} ${finds} that allow.ts ${table} does not allow:`, c.left),
            ...list(`ERROR ${id}: ${c.invalid.length} allow.ts ${table} entries ${invalid} (a typo?):`, c.invalid),
            ...list(
                `ERROR ${id}: ${c.stale.length} allow.ts ${table} entries no finding matches (fixed now, or gone):`,
                c.stale,
            ),
        ];
    });
}

/** The unsettled scripted moves a trigger lists at most, after which it counts the rest. */
const UNSETTLED_AT = 4;

/**
 * The scripted moves' section: rows written, triggers and placed locs by outcome, then the duplicates of a
 * connector row (an error) and the unsettled moves by trigger, most locs first, each with its first locs and
 * every reason.
 */
export function formatScripted(r: BuildReport['scripted']): string[] {
    const byTrigger = new Map<string, { at: string[]; reasons: Set<string> }>();
    for (const u of r.unsettled) {
        const entry = byTrigger.get(u.trigger) ?? { at: [], reasons: new Set<string>() };
        byTrigger.set(u.trigger, entry);
        entry.at.push(`${u.loc} ${coord(u.tile)}${u.stand ? ` from ${coord(u.stand)}` : ''}`);
        for (const why of u.reasons) entry.reasons.add(why);
    }
    return [
        `scripted moves: ${r.rows} crossing rows; triggers ${counts(r.counts.triggers)}; placed locs ${counts(r.counts.locs)}`,
        ...list(`ERROR scripted: ${r.duplicates.length} moves on a connector's loc and op, refused:`, r.duplicates),
        ...(byTrigger.size
            ? [
                  `warning: ${r.unsettled.length} scripted moves whose landing no bound run settles, by trigger:`,
                  ...[...byTrigger]
                      .sort(([a, x], [b, y]) => y.at.length - x.at.length || cmp(a, b))
                      .flatMap(([trigger, { at, reasons }]) => [
                          `  ${trigger}: ${at.length} (${at.slice(0, UNSETTLED_AT).join(', ')}${at.length > UNSETTLED_AT ? ` and ${at.length - UNSETTLED_AT} more` : ''})`,
                          ...[...reasons].sort(cmp).map(why => `    ${why}`),
                      ]),
              ]
            : []),
    ];
}

/**
 * A crossing source's section: `rows` written under `title`, then the placements given none and the landings left out
 * (warnings, `noun` naming what they are), then the source's own `extras` warning blocks.
 */
function crossingSection(
    title: string,
    source: string,
    r: { rows: number } & Pick<CrossingDerivation, 'unstood' | 'offLand'>,
    noun: { placed: string; landing: string },
    extras: string[],
): string[] {
    return [
        `${title}: ${r.rows} crossing rows (gates.ts ${source})`,
        ...list(
            `warning: ${r.unstood.length} ${noun.placed} no tile on land is used from, no row:`,
            r.unstood.map(m => `${m.trigger} ${m.config} ${coord(m.tile)}`),
        ),
        ...list(
            `warning: ${r.offLand.length} ${noun.landing} landings off walkable land, left out:`,
            r.offLand.map(m => `${m.trigger} ${m.config} ${coord(m.tile)} -> ${coord(m.landing)}`),
        ),
        ...extras,
    ];
}

/** The dbrow teleports' section: rows written, then the placed locs given none and the landings left out (warnings). */
export function formatTeleports(r: BuildReport['teleports']): string[] {
    return crossingSection(
        'dbrow teleports',
        'DBROW_TELEPORTS',
        r,
        { placed: 'dbrow teleport locs', landing: 'dbrow teleport' },
        [],
    );
}

/**
 * The npc teleports' section: rows written, then the clusters and locs given none, the landings left out, the ways
 * back left out and the requirements in no other form (warnings).
 */
export function formatNpcTeleports(r: BuildReport['npcTeleports']): string[] {
    return crossingSection(
        'npc teleports',
        'NPC_TELEPORTS',
        r,
        { placed: 'npc teleport npcs and locs', landing: 'npc teleport' },
        [
            ...list(
                `warning: ${r.unjoined.length} npc teleport ways back to an npc no walk gets to the teleport of, no row:`,
                r.unjoined,
            ),
            ...list(`warning: ${r.other.length} npc teleport requirements in no other form:`, r.other),
        ],
    );
}

/** The curated crossings' section: rows written, then the placements given none and the landings left out or moved. */
export function formatCurated(r: BuildReport['curated']): string[] {
    return crossingSection(
        'curated crossings',
        'CURATED_CROSSINGS',
        r,
        { placed: 'curated crossing placements', landing: 'curated crossing' },
        list(
            `warning: ${r.stepped.length} curated crossing landings on a blocked tile, landed on the tiles stepped out to:`,
            r.stepped.map(
                m =>
                    `${m.trigger} ${m.config} ${coord(m.tile)} -> ${coord(m.landing)}: ${(m.to ?? []).map(coord).join(', ')}`,
            ),
        ),
    );
}

/** The methods' section of the build report: how many resolved, and an error per record that did not. */
export function formatMethods(r: BuildReport['methods']): string[] {
    return [
        `methods: ${r.resolved} resolved`,
        ...list(`ERROR methods: ${r.errors.length} records methods.ts does not resolve:`, r.errors),
    ];
}

/** How far apart two tiles are, Chebyshev, as the unreached report counts it. */
/** The placed locs or spawns a hint lists at most, after which it counts the rest. */
const HINT_AT = 4;

/** What the scan made of a hint's trigger, as the report says it. */
function scanText(s: HintScan): string {
    if (s.k === 'none') return 'no move found';
    if (s.k === 'candidate') return `gate candidate: ${s.kind}${s.reviewed ? ' (gates.ts)' : " (the scan's proposal)"}`;
    // A stair trigger shared by many locs jumps to each one's own tile: the first few, then how many more.
    const tiles = s.to.filter(to => to !== CROSS);
    const ways = [
        ...(s.to.includes(CROSS) ? ['across it'] : []),
        ...tiles.slice(0, HINT_AT).map(to => `to ${coord(coordTile(to))}`),
    ];
    return `unconditional move ${ways.join(', ')}${tiles.length > HINT_AT ? ` and ${tiles.length - HINT_AT} more` : ''}`;
}

/** A hint's placed locs or spawns: each config with its tiles, the first HINT_AT of them, then how many more. */
function atText(at: Hint['at']): string {
    const byConfig = new Map<string, Tile[]>();
    for (const a of at.slice(0, HINT_AT)) push(byConfig, a.config, a.tile);
    const shown = [...byConfig].map(([config, tiles]) => `${config} ${tiles.map(coord).join(', ')}`).join(', ');
    return at.length > HINT_AT ? `${shown} and ${at.length - HINT_AT} more` : shown;
}

/**
 * The unreached report: the COVERED sites no walk from the Lumbridge spawn reaches, less those areas.ts
 * EXPECTED_UNREACHED explains, counted by kind, then by pocket (Pocket), most sites first: each with its areas,
 * size, nearest reached tile, its sites by kind, and its hints, the triggers that move the player first, then
 * those with no move found on one line. Each pocket wants a connector, gate or transport, or an
 * EXPECTED_UNREACHED entry. Warnings: they do not fail the build (a stale entry does, in formatReport).
 */
export function formatUnreached(unreached: BuildReport['unreached'], areas: readonly Area[]): string[] {
    const { pockets, expected } = unreached;
    if (!pockets.length)
        return [
            'unreached: every site of a covered kind is reached from the Lumbridge spawn' +
                (expected ? `, but the ${expected} areas.ts EXPECTED_UNREACHED leaves out` : ''),
        ];
    const left = expected ? `; areas.ts EXPECTED_UNREACHED leaves out ${expected} more` : '';
    const names = new Map(areas.map(a => [a.id, a.name]));
    const sites = pockets.flatMap(p => p.sites);
    const open = pockets.filter(p => p.open).length;
    const ordered = pockets
        .map((p, k) => ({ p, k }))
        .sort((a, b) => b.p.sites.length - a.p.sites.length || a.k - b.k)
        .map(({ p }) => p);
    return [
        `warning: ${sites.length} sites of covered kinds no walk from the Lumbridge spawn reaches ` +
            `(${counts(tally(sites, u => u.kind))}), in ${pockets.length} pockets (${open} open), most sites first${left}:`,
        ...ordered.flatMap(p => {
            const leaves = [...new Set(p.sites.map(s => s.areaPath.at(-1) ?? ''))].map(id =>
                id ? `${id} (${names.get(id) ?? id})` : 'no area',
            );
            const byKind = new Map<string, Unreached[]>();
            for (const s of p.sites) push(byKind, s.kind, s);
            const moving = p.hints.filter(h => h.scan.k !== 'none');
            const still = p.hints.filter(h => h.scan.k === 'none');
            return [
                `  ${leaves.join(', ')}: ${p.sites.length} site${p.sites.length === 1 ? '' : 's'}, ${p.size} tiles` +
                    (p.open ? ' and more (open: the flood stopped at its cap)' : '') +
                    '; ' +
                    (p.nearest
                        ? `nearest reached ${coord(p.nearest.tile)}, ${p.nearest.off} tiles off ${p.nearest.site}`
                        : `no reached tile within ${NEAREST_RADIUS} tiles of its sites`),
                ...[...byKind]
                    .sort(([a], [b]) => cmp(a, b))
                    .map(
                        ([kind, us]) =>
                            `    ${kind} ${us.length}: ` +
                            us.map(u => `${u.id} ${u.stand ? '' : 'centre '}${coord(u.at)}`).join(', '),
                    ),
                ...moving.map(h => `    hint ${h.trigger} (${h.source}): ${scanText(h.scan)}; on ${atText(h.at)}`),
                ...(still.length
                    ? [
                          `    no move found: ${still.map(h => `${h.trigger} (${h.source}) on ${h.at.length}`).join(', ')}`,
                      ]
                    : []),
                ...(p.hints.length ? [] : ['    no hints: no trigger on or beside it']),
            ];
        }),
    ];
}
