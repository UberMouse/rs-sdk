// What a build of the world has to say of it (BuildReport), and which of that fails the build (failed).
// report-text.ts prints it.
import type { Built } from './build-world';
import { COVERED, type CheckId, type CheckResult } from './checks';
import type { DistanceReport } from './distance';
import { GATES, QUEST_OVERRIDES, TRANSPORTS_OUT_OF_SCOPE } from './gates';
import { actName, noLandingLine, type ReachCollision, type ReachReport } from './reach';
import { coord } from './render/common';
import type { CuratedCrossings } from './sources/curated-crossings';
import type { DbrowTeleports } from './sources/dbrow-teleports';
import type { GateLandings, ScriptedMoves } from './sources/gate-landings';
import { untimedQueues } from './sources/gate-scan';
import type { NpcTeleports } from './sources/npc-teleports';
import { outOfScopeSites } from './sources/transports';
import type { FeatureKind, Site } from './types';
import type { Pocket } from './unreached';
import { cmp, push, tally } from './util';

export interface BuildReport {
    features: Partial<Record<FeatureKind, number>>;
    sites: Partial<Record<FeatureKind, number>>;
    /** Ids of COVERED sites outside every area: the build fails on any. */
    uncovered: string[];
    /** Ids of `npc` sites outside every area. */
    npcUncovered: string[];
    /** Map placements whose id has no config in the pack, as `loc 1234` / `npc 56`, with a count. */
    unpacked: Record<string, number>;
    /** Lines buildSites logged (sites with no stand tile). */
    log: string[];
    connectors: {
        /** Connector rows written (World.connectors), and the locs they come from. */
        derived: number;
        locs: number;
        /** Rows with no connector back, as `config (x, z) op<n> <op name> -> (x, z) (script:line)`. */
        oneWay: string[];
        /** Connector ops with no landing, grouped by the construct that stopped them: `reason` -> locs. */
        underived: Record<string, string[]>;
        /** Rows whose landing is not walkable land, as oneWay lists them. */
        offLand: string[];
    };
    quests: {
        count: number;
        /** Ids of the quests read from gates.ts QUEST_OVERRIDES. */
        overrides: string[];
        /**
         * Quests with neither a readable journal call nor an override, as `<id>: <why>`, and journal
         * calls that can't be read: an error.
         */
        unread: string[];
        /** Overrides the scan no longer needs, and varp exceptions for quests not in the table: an error. */
        stale: string[];
    };
    transports: {
        /** Rows from the sail scripts, and the routes they sail. */
        ships: number;
        routes: number;
        /** Rows from gates.ts CURATED_TRANSPORTS. */
        curated: number;
        /** Sail paths left out as quest windows. */
        windows: string[];
        /** Sail triggers the walker could not finish, with what stopped it. */
        underived: string[];
        /** Sail sites no npc op reaches and gates.ts does not list as out of scope: an error. */
        unreached: string[];
        /** Sail sites gates.ts lists out of scope that are gone or now reached: an error. */
        staleOutOfScope: string[];
        /** sail.constant routes no npc sails. */
        unusedRoutes: string[];
        /** Transport rows with an other:<text> requirement, as `<npc> -> <route or kind>: <requirement>`. */
        other: string[];
        /** gates.ts TRANSPORTS_OUT_OF_SCOPE, as `<what> (<script>): <reason>`. */
        outOfScope: string[];
    };
    gates: {
        /** Loc op triggers the scan finds (sources/gate-scan.ts). */
        candidates: number;
        /** gates.ts entries by kind. */
        kinds: Record<string, number>;
        /** World.gates rows: placed locs of gates and quest windows. */
        placed: number;
        /** Requirement forms the confirmed gates use (`quest`, `skill`, ...), counted over their sets. */
        forms: Record<string, number>;
        /** Candidates gates.ts does not review: an error. */
        unreviewed: string[];
        /** gates.ts entries no candidate has: an error. */
        stale: string[];
        /** gates.ts overrides whose scan digest no longer matches the scan's proposal: an error. */
        drifted: string[];
        /** gates.ts entries malformed or at odds with the scan without a why: an error. */
        invalid: string[];
        /** Gate requirements `quest:<id>>=<n>` no stage constant names: an error. */
        unnamed: string[];
        /** Gates and quest windows with no placed loc. */
        unplaced: string[];
        /** Entries of kind unclear, as `<trigger> (<source>): <why>`. */
        unclear: string[];
        /** Quest windows, kept out of the fill, as `<trigger> (<source>): <why>`. */
        windows: string[];
        /** Gate requirements in no other form, as `<trigger>: <requirement>`. */
        other: string[];
        /** `*_checker` procs not read as tool checkers (sources/conditions.ts toolCheckers), with why. */
        skippedCheckers: string[];
        /**
         * Moving scripts queued with a delay other than 0 or on the weak queue, which the scan runs in the order
         * queued and as if they ran (sources/gate-scan.ts untimedQueues).
         */
        untimedQueues: string[];
        /**
         * Gate rows on objects whose move is not a coord literal (sources/gate-landings.ts): counted by
         * outcome, the rows no path derives (Task 3's unreached list), stands whose landing is off land,
         * stands of rows with landings that give none, free landings reached past a wait only, and moves onto the
         * loc's own tiles landed on the tiles stepped out to.
         */
        landings: Pick<
            GateLandings,
            'counts' | 'underived' | 'offLand' | 'unlanded' | 'rolled' | 'unrolled' | 'waited' | 'stepped'
        >;
    };
    /**
     * The loc op moves no gate row makes (sources/gate-landings.ts deriveScriptedMoves): the World.crossings rows
     * written, what came of each trigger and placed loc, the moves whose landing no run settles (warnings), and the
     * duplicates of a connector row (an error).
     */
    scripted: Pick<ScriptedMoves, 'counts' | 'unsettled' | 'duplicates'> & { rows: number };
    /**
     * The loc teleports to a dbrow's coords (sources/dbrow-teleports.ts): the World.crossings rows written, the placed
     * locs no tile on land is used from, and the landings off walkable land (warnings).
     */
    teleports: Pick<DbrowTeleports, 'unstood' | 'offLand'> & { rows: number };
    /**
     * The npc teleports to an enum's coords and their locs back (sources/npc-teleports.ts): the World.crossings rows
     * written, the spawn clusters and placed locs no tile on land is used from, the landings off walkable land, and
     * the rows' requirements in no other form, as `<act>: <requirement>` (warnings).
     */
    /** `unjoined`: the ways back to an npc no walk gets to the teleport of, left out (npc-teleports.ts joinWaysIn). */
    npcTeleports: Pick<NpcTeleports, 'unstood' | 'offLand'> & { rows: number; unjoined: string[]; other: string[] };
    /**
     * The curated crossings (sources/curated-crossings.ts): the World.crossings rows written, the placements no tile
     * on land is used from, the landings off walkable land, and those on a blocked tile landed beside (warnings).
     */
    curated: Pick<CuratedCrossings, 'unstood' | 'offLand' | 'stepped'> & { rows: number };
    /** The reach fill's own report (reach.ts). */
    reach: ReachReport;
    /** The searches for each resource and processor site's nearest sinks (distance.ts). */
    distance: DistanceReport;
    /** Crossing and rolled gate rows the distances could not price (distance.ts priceCrossings), as `<row>: <why>`. */
    unpriced: string[];
    /**
     * Landings no walk leaves for the rest of their row's (distance.ts strandedLandings), as `<row> (<source>):
     * <landing>`: given no spread, so no distance goes by them.
     */
    stranded: string[];
    /** Sites of COVERED kinds no walk reaches, grouped by pocket: warnings, the curation to-do list. */
    unreached: {
        pockets: Pocket[];
        /** Unreached sites areas.ts EXPECTED_UNREACHED leaves out. */
        expected: number;
        /** EXPECTED_UNREACHED entries naming no such area or site, as `area <id> (<source>)`: an error. */
        invalid: string[];
        /** EXPECTED_UNREACHED entries of an existing area or site no unreached site matches, named the same: an error. */
        stale: string[];
    };
    /** The methods.ts records resolved, and the ones that do not, as `methods.ts <id>: <reason>`: an error. */
    methods: { resolved: number; errors: string[] };
    /** Each build check's findings less its allowlist (checks.ts, allow.ts): what is left, invalid or stale is an error. */
    checks: Record<CheckId, CheckResult>;
}

/** Whether the report has an error, which fails `bun run world` and `--check`. */
export const failed = (r: BuildReport): boolean =>
    r.uncovered.length > 0 ||
    r.quests.unread.length > 0 ||
    r.quests.stale.length > 0 ||
    r.transports.unreached.length > 0 ||
    r.transports.staleOutOfScope.length > 0 ||
    r.gates.unreviewed.length > 0 ||
    r.gates.stale.length > 0 ||
    r.gates.drifted.length > 0 ||
    r.gates.invalid.length > 0 ||
    r.gates.unnamed.length > 0 ||
    r.scripted.duplicates.length > 0 ||
    r.unreached.invalid.length > 0 ||
    r.unreached.stale.length > 0 ||
    r.methods.errors.length > 0 ||
    Object.values(r.checks).some(c => c.left.length > 0 || c.invalid.length > 0 || c.stale.length > 0);

const outside = (s: Site): boolean => s.areaPath.length === 0;

/** What the build has to say of the world it built. */
export function reportOf(
    built: Built,
    collision: Pick<ReachCollision, 'land' | 'walkable'>,
    checks: BuildReport['checks'],
    unreached: BuildReport['unreached'],
): BuildReport {
    const { features, sites, unpacked, log, distance, quests, sails, curated, transports, methods } = built;
    const { candidates, review, placedGates, skippedCheckers, scan, scanOf, landings, scripted, teleports } = built;
    const { npcTeleports, npcRows, unjoined, curatedCrossings, fill, priced } = built;
    const { connectors: derived, underived, oneWay } = built.connectors;
    const row = (i: number): string => {
        const c = derived[i]!;
        return `${features[c.feature]!.config} ${coord(c.loc)} op${c.op} ${c.opName} -> ${coord(c.landing)} (${c.source})`;
    };
    const byReason = new Map<string, string[]>();
    for (const u of underived) push(byReason, u.reason, `${u.config} ${coord(u.loc)} op${u.op}`);
    const sailSiteCheck = outOfScopeSites(
        sails.unreached,
        TRANSPORTS_OUT_OF_SCOPE.filter(o => o.sailSite).map(o => o.script),
    );
    // By the fill's own line for the row; rows the line can't tell apart share it, with every reason each gives.
    const noLanding = new Map<string, string[]>();
    for (const u of landings.underived) for (const r of u.reasons) push(noLanding, noLandingLine(u), r);
    return {
        features: tally(features, f => f.kind),
        sites: tally(sites, s => s.kind),
        uncovered: sites.filter(s => COVERED.has(s.kind) && outside(s)).map(s => s.id),
        npcUncovered: sites.filter(s => s.kind === 'npc' && outside(s)).map(s => s.id),
        unpacked: tally(unpacked, u => u),
        log,
        connectors: {
            derived: derived.length,
            locs: new Set(derived.map(c => c.feature)).size,
            oneWay: oneWay.map(row),
            underived: Object.fromEntries([...byReason].sort(([a], [b]) => cmp(a, b))),
            offLand: derived.flatMap((c, i) =>
                collision.land(c.landing.level, c.landing.x, c.landing.z) &&
                collision.walkable(c.landing.level, c.landing.x, c.landing.z)
                    ? []
                    : [row(i)],
            ),
        },
        quests: {
            count: quests.quests.length,
            overrides: QUEST_OVERRIDES.map(o => o.id).sort(cmp),
            unread: quests.unread,
            stale: quests.stale,
        },
        transports: {
            ships: sails.transports.length,
            routes: new Set(sails.transports.map(t => t.route)).size,
            curated: curated.length,
            windows: sails.windows,
            underived: sails.underived,
            unreached: sailSiteCheck.unreached,
            staleOutOfScope: sailSiteCheck.stale,
            unusedRoutes: sails.unusedRoutes,
            other: [
                ...new Set(
                    transports.flatMap(t =>
                        t.requires
                            .filter(r => r.startsWith('other:'))
                            .map(r => `${t.npc ?? t.loc} -> ${t.route ?? t.kind}: ${r}`),
                    ),
                ),
            ],
            outOfScope: TRANSPORTS_OUT_OF_SCOPE.map(o => `${o.what} (${o.script}): ${o.reason}`),
        },
        gates: {
            candidates: candidates.length,
            kinds: tally(GATES, e => e.kind),
            placed: placedGates.gates.length,
            forms: tally(
                GATES.flatMap(e => (e.kind === 'gate' ? (e.requires ?? []).flat() : [])),
                r => r.replace(/:.*/, ''),
            ),
            unreviewed: review.unreviewed,
            stale: review.stale,
            drifted: review.drifted,
            invalid: review.invalid,
            unnamed: placedGates.unnamed,
            unplaced: placedGates.unplaced,
            unclear: GATES.filter(e => e.kind === 'unclear').map(e => `${e.trigger} (${e.source}): ${e.why}`),
            windows: GATES.filter(e => e.kind === 'quest-window').map(e => `${e.trigger} (${e.source}): ${e.why}`),
            other: GATES.flatMap(e =>
                (e.requires ?? []).flat().flatMap(r => (r.startsWith('other:') ? [`${e.trigger}: ${r}`] : [])),
            ),
            skippedCheckers,
            untimedQueues: untimedQueues(scan, scanOf),
            landings: {
                counts: landings.counts,
                underived: landings.underived,
                offLand: landings.offLand,
                unlanded: landings.unlanded,
                rolled: landings.rolled,
                unrolled: landings.unrolled,
                waited: landings.waited,
                stepped: landings.stepped,
            },
        },
        scripted: {
            rows: scripted.crossings.length,
            counts: scripted.counts,
            unsettled: scripted.unsettled,
            duplicates: scripted.duplicates,
        },
        teleports: { rows: teleports.crossings.length, unstood: teleports.unstood, offLand: teleports.offLand },
        curated: {
            rows: curatedCrossings.crossings.length,
            unstood: curatedCrossings.unstood,
            offLand: curatedCrossings.offLand,
            stepped: curatedCrossings.stepped,
        },
        npcTeleports: {
            rows: npcRows.length,
            unstood: npcTeleports.unstood,
            offLand: npcTeleports.offLand,
            unjoined: unjoined.map(c => `${actName(c)} ${coord(c.at)}: ${c.requires[0]!.join(' ')}`),
            other: [
                ...new Set(
                    npcRows.flatMap(c =>
                        c.requires
                            .flat()
                            .filter(r => r.startsWith('other:'))
                            .map(r => `${actName(c)}: ${r}`),
                    ),
                ),
            ],
        },
        // A gate row skipped for want of a landing says what stopped its derivation (sources/gate-landings.ts).
        reach: {
            ...fill.report,
            skipped: fill.report.skipped.map(line => {
                const why = noLanding.get(line);
                return why ? `${line}: ${[...new Set(why)].sort(cmp).join('; ')}` : line;
            }),
        },
        distance,
        unpriced: priced.unpriced,
        stranded: priced.stranded,
        unreached,
        methods: { resolved: methods.methods.length, errors: methods.errors },
        checks,
    };
}
