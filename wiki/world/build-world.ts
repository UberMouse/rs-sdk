// The model step of the build: from the sources read (sources/read.ts) to the World, in stages that each take what the
// ones before them derived. Each stage's own rules are in the module it calls; the order here is what they need of
// each other.
//   placeFeatures  every placed loc and npc, and each with a use as a feature (classify.ts)
//   deriveWays     connectors, quests, transports, gates and crossings (sources/*, over the curated gates.ts)
//   fillFromSpawn  what a walk from the Lumbridge spawn needs to get to each tile (reach.ts)
//   siteWorld      features clustered into sites (place.ts), with their reach and nearest bank (distance.ts)
//   then the methods over it (methods.ts), the checks (checks.ts), and the sites no walk reaches (unreached.ts)
import { MOVING_ALLOW, NEAR_MISS_ALLOW, SPLIT_ALLOW, STAND_ALLOW, UNCLAIMED_ALLOW } from './allow';
import { areaResolver } from './area-resolve';
import { EXPECTED_UNREACHED } from './areas';
import {
    applyAllow,
    applyConfigAllow,
    COVERED,
    crossedConfigs,
    movingFeatures,
    nearMissAreas,
    placedConfigs,
    splitResources,
    standConnectivity,
    unclaimedTriggers,
    type CheckId,
    type CheckResult,
} from './checks';
import { classification } from './classify';
import { nearestSinks, priceCrossings, SINKS } from './distance';
import {
    CURATED_CROSSINGS,
    CURATED_TRANSPORTS,
    DBROW_TELEPORTS,
    GATES,
    LOADOUT_PROCS,
    NPC_TELEPORTS,
    QUEST_OVERRIDES,
    QUEST_VARP_EXCEPTIONS,
    USE_GATES,
    type UseGate,
} from './gates';
import { METHODS } from './methods';
import { legFinder } from './model/legs';
import { methodModel, resolveMethods, toWorldMethod, type MethodModel } from './model/method';
import {
    besideCluster,
    buildSites,
    footprint,
    locSizes,
    spawnClusters,
    type LocSize,
    type Placed,
    type PlacedLoc,
    type StepCollision,
} from './place';
import { fillReach, reachGraph, type LocEdit, type Reach, type ReachCollision } from './reach';
import { bySiteId } from './render/common';
import { reportOf, type BuildReport } from './report';
import { joinUse, questFacts, type QuestFacts } from './requirements';
import { toolCheckers } from './sources/conditions';
import { first, type Config } from './sources/configs';
import { deriveConnectors } from './sources/connectors';
import { readCourses, stepAt } from './sources/courses';
import { deriveCuratedCrossings, refuseDerivedTwins } from './sources/curated-crossings';
import { deriveDbrowTeleports, type TeleportCollision } from './sources/dbrow-teleports';
import { enumTiles, movementEnum, siteMovement } from './sources/fishing-movement';
import { deriveGateLandings, deriveScriptedMoves } from './sources/gate-landings';
import { placeGates, reviewGates } from './sources/gate-curation';
import { scanGates, scanTrigger } from './sources/gate-scan';
import type { GateScanInput } from './sources/gate-types';
import { deriveLoadoutRules } from './sources/loadout';
import { npcMovements } from './sources/npc-movement';
import { cameFromContext, deriveNpcTeleports, joinWaysIn, returnsTo } from './sources/npc-teleports';
import { deriveQuests, scanQuestCalls } from './sources/quests';
import type { Sources } from './sources/read';
import { byTransport, curatedTransports, deriveSails } from './sources/transports';
import { approachRange, parseQueues } from './sources/triggers';
import {
    WORLD_FORMAT,
    type Area,
    type Crossing,
    type Feature,
    type NpcSpawn,
    type Site,
    type Tile,
    type World,
} from './types';
import { expectedUnreached, nearestReached, opUsers, unreachedPockets, type Unreached } from './unreached';
import { cmp, push } from './util';

export interface BuildInput {
    sources: Sources;
    generatedFrom: string;
    areas: readonly Area[];
    collision: ReachCollision & TeleportCollision & Pick<StepCollision, 'walled'>;
}

/** The world, what the build has to say of it, and the model its methods were resolved with, which rates them. */
export function buildWorld(input: BuildInput): { world: World; report: BuildReport; model: MethodModel } {
    const placed = placeFeatures(input);
    const ways = deriveWays(input, placed);
    const reached = fillFromSpawn(input, ways, placed.size);
    const sited = siteWorld(input, placed, reached);
    const model = methodModel(input.sources, input.sources.zones);
    const { gates, crossings } = reached.world;
    const methods = resolveMethods(
        METHODS,
        {
            world: { sites: sited.sites, features: placed.features, crossings, gates, quests: ways.questRows },
            ...model,
            quests: reached.graph.quests,
        },
        legFinder(reached.graph, crossings),
    );
    const built = { ...placed, ...ways, ...reached, ...sited, methods };
    return {
        model,
        world: {
            format: WORLD_FORMAT,
            generatedFrom: input.generatedFrom,
            areas: [...input.areas],
            features: placed.features,
            sites: sited.sites,
            npcSpawns: sited.npcSpawns,
            connectors: ways.connectors.connectors,
            quests: ways.questRows,
            loadoutRules: deriveLoadoutRules(LOADOUT_PROCS, input.sources.callables),
            transports: ways.transports,
            gates,
            crossings,
            methods: methods.methods.map(toWorldMethod),
        },
        report: reportOf(built, input.collision, checkWorld(input, built), listUnreached(input, built)),
    };
}

/** Everything buildWorld derives, which its checks and its report read. */
export type Built = ReturnType<typeof placeFeatures> &
    ReturnType<typeof deriveWays> &
    ReturnType<typeof fillFromSpawn> &
    ReturnType<typeof siteWorld> & { methods: ReturnType<typeof resolveMethods> };

type Size = (loc: PlacedLoc) => LocSize;

/** Every placed loc and npc by its config name, and those with a use as features. */
function placeFeatures({ sources, areas }: BuildInput) {
    const { locs: locConfigs, npcs: npcConfigs, dbrows, triggers, callables, packs, map, zones, constants } = sources;
    const courses = readCourses(triggers, callables);
    const classified = classification({ locConfigs, npcConfigs, dbrows, triggers, callables, courses });
    const courseStep = (f: Pick<Feature, 'subtype' | 'config' | 'tile'>) => {
        const course = courses.find(c => c.course === f.subtype);
        return course && stepAt(course, f.config, first(locConfigs.get(f.config), 'category'), f.tile);
    };

    // Placements whose id has no config are named in the report and left out of everything else.
    const unpacked: string[] = [];
    const named = <P extends { id: number }>(source: 'loc' | 'npc', placements: readonly P[]) =>
        placements.flatMap(p => {
            const config = packs[source].name.get(p.id);
            if (config !== undefined) return [{ ...p, config }];
            unpacked.push(`${source} ${p.id}`);
            return [];
        });
    const placedLocs = named('loc', map.locs);
    const spawns = named('npc', map.npcs);

    // One feature per use classify gives a placement (Fadli is a bank and a shop, Razmire two shops). Spawns without
    // combat stats need no filter: classify.ts gives the `npc` kind only to configs that have them.
    const featuresOf = (
        source: 'loc' | 'npc',
        { config, id, tile, shape, rotation }: { config: string } & Pick<Feature, 'id' | 'tile' | 'shape' | 'rotation'>,
    ): Feature[] =>
        classified
            .classify(source, config)
            // A course obstacle whose step is guarded to one tile is one only there (sources/courses.ts CourseStep.at).
            .filter(c => c.kind !== 'agility-course' || courseStep({ subtype: c.subtype, config, tile }))
            .map(c => ({
                source,
                id,
                config,
                tile,
                ...(source === 'loc' ? { shape, rotation } : {}),
                kind: c.kind,
                subtype: c.subtype,
                name: c.name,
            }));
    // Sorted before buildSites, as a site's `features` are indexes into this array.
    const features = [
        ...placedLocs.flatMap(l => featuresOf('loc', l)),
        ...spawns.flatMap(n => featuresOf('npc', n)),
    ].sort(byWritten);

    const movements = npcMovements(npcConfigs, sources.scripts, sources.movementDefaults, constants);
    const movement = (config: string) => {
        const m = movements.get(config);
        if (!m) throw new Error(`npc ${config} is placed but has no config`);
        return m;
    };
    return {
        courses,
        courseStep,
        classified,
        features,
        unpacked,
        placedLocs,
        spawns,
        size: locSizes(locConfigs),
        movement,
        // Every placed npc, classified or not, so an npc page can say where any npc stands.
        npcClusters: spawnClusters(spawns, areaResolver(areas), zones, movement),
    };
}

/** Every way through the world the scripts and the curated tables give: what the fill walks beside the open ground. */
function deriveWays({ sources, collision }: BuildInput, placed: ReturnType<typeof placeFeatures>) {
    const { features, placedLocs: locs, spawns, npcClusters, size } = placed;
    const { triggers, callables, constants, locs: locConfigs, npcs: npcConfigs, objs: objConfigs } = sources;
    const scripts = new Map(sources.scripts);
    const connectors = deriveConnectors({ features, triggers, callables, locConfigs, collision, size, constants });
    const quests = deriveQuests({
        scan: scanQuestCalls(sources.scripts),
        constants,
        varps: sources.packs.varp,
        varbits: sources.varbits,
        overrides: QUEST_OVERRIDES,
        decreasing: QUEST_VARP_EXCEPTIONS,
    });
    const sails = deriveSails({
        files: sources.scripts,
        triggers,
        callables,
        constants,
        npcConfigs,
        spawns,
        quests: quests.quests,
        loadoutProcs: LOADOUT_PROCS,
    });
    const curated = curatedTransports(CURATED_TRANSPORTS, spawns, locs);
    const transports = [...sails.transports, ...curated].sort(byTransport);

    // The tool-checker procs and the obj categories they accept, read from the procs and the obj configs.
    const { tools, skipped: skippedCheckers } = toolCheckers(
        callables,
        new Map([...objConfigs].flatMap(([obj, cfg]) => (cfg.category?.[0] ? [[obj, cfg.category[0]]] : []))),
    );
    const scan: GateScanInput = {
        triggers,
        callables,
        queues: sources.scripts.flatMap(([f, text]) => parseQueues(f, text)),
        constants,
        quests: quests.quests,
        loadoutProcs: LOADOUT_PROCS,
        names: new Set([...objConfigs.keys(), ...locConfigs.keys(), ...npcConfigs.keys()]),
        tools,
    };
    // One walker and one run of each trigger, shared by all that ask what a trigger does.
    const scanOf = scanTrigger(scan);
    const candidates = scanGates(scan, scanOf);
    const gates = placeGates({
        curated: GATES,
        candidates,
        triggers,
        locConfigs,
        locs,
        quests: quests.quests,
        constants,
    });
    // Where each gated move on an object lands.
    const landings = deriveGateLandings({ gates: gates.gates, scan, candidates, locConfigs, collision, size, locs });
    // Each quest's stages are the constants its gates compare with (Quest.stages).
    const questRows = quests.quests.map(q => {
        const staged = gates.stages.get(q.id);
        return staged ? { ...q, stages: Object.fromEntries([...staged].sort(([a], [b]) => cmp(a, b))) } : q;
    });

    // The loc op moves no gate row makes.
    const scripted = deriveScriptedMoves({
        scan,
        scanOf,
        curated: GATES,
        locConfigs,
        locs,
        collision,
        size,
        connectors: connectors.connectors,
    });
    // The loc teleports to a dbrow's coords: the runecrafting ruins and their temples' exit portals.
    const teleports = deriveDbrowTeleports({
        entries: DBROW_TELEPORTS,
        triggers,
        scripts,
        dbrows: sources.dbrows,
        locConfigs,
        objConfigs,
        locs,
        collision,
        size,
    });
    // The npc teleports to an enum's coords: the essence mine's wizards and its portals back.
    const npcTeleports = deriveNpcTeleports({
        entries: NPC_TELEPORTS,
        triggers,
        callables,
        scripts,
        constants,
        enums: sources.enums,
        npcConfigs,
        locConfigs,
        quests: quests.quests,
        spawns: npcClusters,
        locs,
        collision,
        size,
    });
    // The curated teleports and moves, each checked against its script.
    const curatedCrossings = deriveCuratedCrossings({
        entries: CURATED_CROSSINGS,
        triggers,
        scripts,
        constants,
        scanOf,
        spawns: npcClusters,
        locs,
        collision,
        size,
    });
    refuseDerivedTwins(curatedCrossings.crossings, [
        ...scripted.crossings,
        ...teleports.crossings,
        ...npcTeleports.crossings,
    ]);
    const rows: Crossing[] = [...scripted.crossings, ...teleports.crossings, ...curatedCrossings.crossings];
    const world = {
        features,
        connectors: connectors.connectors,
        gates: landings.gates,
        transports,
        quests: questRows,
    };
    // A way back by the mine's portals asks what got the way in to its wizard (sources/npc-teleports.ts joinWaysIn),
    // read off a fill without the ways back.
    const waysIn = npcTeleports.crossings.filter(c => returnsTo(c) === undefined);
    const wayIn = fillReach({ world: { ...world, crossings: [...rows, ...waysIn] }, collision, size });
    const { crossings: npcRows, unjoined } = joinWaysIn(npcTeleports.crossings, wayIn, questFacts(questRows));
    return {
        connectors,
        quests,
        questRows,
        sails,
        curated,
        transports,
        skippedCheckers,
        scan,
        scanOf,
        candidates,
        review: reviewGates(candidates, GATES, scripts),
        placedGates: gates,
        landings,
        scripted,
        teleports,
        npcTeleports,
        npcRows,
        unjoined,
        curatedCrossings,
        /** The rows the fill walks, before the distances price them. */
        unpriced: { ...world, crossings: [...rows, ...npcRows] },
    };
}

/**
 * What a walk from the Lumbridge spawn needs to get to each tile (reach.ts); the distances to sinks walk the same
 * graph. The crossing and rolled gate rows' costs are priced over a first graph (distance.ts priceCrossings), and the
 * graph is built again from the priced rows when there was anything to price (it returns new rows only then).
 */
function fillFromSpawn({ collision }: BuildInput, { unpriced }: ReturnType<typeof deriveWays>, size: Size) {
    const unpricedGraph = reachGraph({ world: unpriced, collision, size });
    const priced = priceCrossings(unpricedGraph, unpriced);
    const same = priced.crossings === unpriced.crossings && priced.gates === unpriced.gates;
    const world = same ? unpriced : { ...unpriced, gates: priced.gates, crossings: priced.crossings };
    const input = { world, collision, size };
    const graph = same ? unpricedGraph : reachGraph(input);
    return {
        world,
        graph,
        fill: fillReach(input, graph),
        priced,
        // A way out by a portal of the essence mine returns to the wizard it came in by (sources/npc-teleports.ts).
        context: cameFromContext(world.crossings),
        use: useSets(unpriced.features, USE_GATES),
    };
}

/** The sites, after the fill, so a stand is a tile a walk gets to where one can be (place.ts standTile). */
function siteWorld(
    { sources, areas, collision }: BuildInput,
    { features, placedLocs, size, courses, courseStep, movement, npcClusters }: ReturnType<typeof placeFeatures>,
    { graph, fill, context, use }: ReturnType<typeof fillFromSpawn>,
) {
    const { npcs, enums, triggers, zones } = sources;
    const log: string[] = [];
    const apRange = approachRange(triggers);
    const spotMoves = (f: Feature) => (f.kind === 'fishing-spot' ? movementEnum(npcs.get(f.config)) : undefined);
    const clustered = buildSites(features, areaResolver(areas), zones, collision, {
        size,
        log: line => log.push(line),
        walked: fill.reached,
        free: t => fill.setsAt(t).some(set => set.length === 0),
        approach: {
            range: config => apRange(config, first(npcs.get(config), 'category')),
            inSight: sightOf(collision, placedLocs, sources.locs),
        },
        courses: { defs: courses, step: courseStep },
        shore: spotMoves,
        movement,
        moves: f => {
            const name = spotMoves(f);
            return name ? enumTiles(name, enums) : undefined;
        },
    }).sort((a, b) => cmp(a.id, b.id));
    // The doors walled once for every cluster's beside tiles (place.ts besideCluster), not once per cluster.
    const walled = collision.walled ?? (<T>(f: () => T): T => f());
    const reached = walled(() =>
        addReach({ sites: clustered, npcSpawns: npcClusters }, fill, c => besideCluster(c, collision), {
            sets: use,
            quests: graph.quests,
        }),
    );
    // Each resource and processor site's nearest bank and processors, by run ticks from its stand (distance.ts).
    const distance = nearestSinks(graph, reached.sites, { reached: fill.reachedAt, context });
    const sites = reached.sites.map(s => ({
        ...s,
        ...(SINKS[s.kind] ? { nearest: distance.nearest.get(s.id) ?? {} } : {}),
        ...(s.kind === 'fishing-spot'
            ? {
                  movement: siteMovement(
                      s.features.map(i => features[i]!),
                      npcs,
                      enums,
                  ),
              }
            : {}),
    }));
    return { sites, npcSpawns: reached.npcSpawns, unreached: reached.unreached, log, distance: distance.report };
}

/** Each build check's findings less what allow.ts allows. */
function checkWorld({ sources, areas, collision }: BuildInput, built: Built): Record<CheckId, CheckResult> {
    const { graph, fill, context, use, size, movement } = built;
    const { locs, npcs, map, packs } = sources;
    const world = { sites: built.sites, features: built.features, areas };
    // Unpacked ids are left out: the report names them.
    const placed = placedConfigs(map, packs);
    const unclaimed = unclaimedTriggers({
        placed,
        configs: { loc: locs, npc: npcs },
        classification: built.classified,
        crossed: crossedConfigs(built.world),
    });
    const stands = standConnectivity(world, { graph, collision, size, reach: fill, movement, use, context });
    const moving = movingFeatures(world, config => movementEnum(npcs.get(config)));
    return {
        unclaimed: applyConfigAllow(unclaimed, UNCLAIMED_ALLOW, placed),
        'near-miss': applyAllow(nearMissAreas(world, COVERED), NEAR_MISS_ALLOW, world),
        split: applyAllow(splitResources(world, COVERED), SPLIT_ALLOW, world),
        stand: applyAllow(stands, STAND_ALLOW, world),
        moving: applyAllow(moving, MOVING_ALLOW, world),
    };
}

/**
 * The COVERED sites no walk reaches, by pocket. The flood reads steps through graph.stepMask, which adds to
 * graph.offLand; the fill's report took its offLand count already, so this has to stay after fillReach.
 */
function listUnreached({ sources, areas }: BuildInput, built: Built): BuildReport['unreached'] {
    const { features, sites, graph, fill, scanOf } = built;
    const { left, ...expected } = expectedUnreached(built.unreached, EXPECTED_UNREACHED, {
        areas: new Set(areas.map(a => a.id)),
        world: { sites, features },
    });
    const curatedKind = new Map(GATES.map(e => [e.trigger, e.kind]));
    const pockets = unreachedPockets({
        graph,
        reached: fill.reached,
        unreached: left,
        users: opUsers({
            triggers: sources.triggers,
            configs: { loc: sources.locs, npc: sources.npcs },
            locs: built.placedLocs,
            npcs: built.spawns,
            size: built.size,
        }),
        scanOf: t => {
            const s = scanOf(t);
            if (!s) return { k: 'none' };
            if ('moves' in s) return { k: 'move', to: s.moves };
            const kind = curatedKind.get(s.candidate.trigger);
            return { k: 'candidate', kind: kind ?? s.candidate.kind, reviewed: kind !== undefined };
        },
    });
    return { pockets, ...expected };
}

/** The written order: kind, x, z, level, config, then the rest of a feature's identity. */
export const byWritten = (a: Feature, b: Feature): number =>
    cmp(a.kind, b.kind) ||
    a.tile.x - b.tile.x ||
    a.tile.z - b.tile.z ||
    a.tile.level - b.tile.level ||
    cmp(a.config, b.config) ||
    cmp(a.source, b.source) ||
    a.id - b.id ||
    (a.shape ?? 0) - (b.shape ?? 0) ||
    (a.rotation ?? 0) - (b.rotation ?? 0) ||
    cmp(a.subtype, b.subtype);

/**
 * What using a site asks, as alternatives, one per kind of its features (gates.ts USE_GATES): `[[]]` when one of
 * them is free. Throws on a gate whose config no feature is placed as.
 */
export function useSets(
    features: readonly Pick<Feature, 'config'>[],
    gates: readonly UseGate[],
): (s: Pick<Site, 'features'>) => string[][] {
    const byConfig = new Map(gates.map(g => [g.config, g.requires]));
    const featureConfigs = new Set(features.map(f => f.config));
    const stale = gates.filter(g => !featureConfigs.has(g.config)).map(g => g.config);
    if (stale.length) throw new Error(`USE_GATES names configs no feature is placed as: ${stale.join(', ')}`);
    return s => {
        const sets = s.features.map(i => byConfig.get(features[i]!.config) ?? []);
        return sets.some(r => !r.length) ? [[]] : sets;
    };
}

/**
 * Each site's reach, the sets of its stand tile, and each npc spawn cluster's, the minimal sets over the tiles
 * `beside` gives it (place.ts besideCluster; types.ts NpcSpawn.reach): the cheapest way beside any of its
 * spawns, not the nearest tile's, which may sit behind a door the cheapest way does not need. A site's sets
 * join `use.sets`' alternatives (useSets: what using one of its features asks). Also the COVERED sites none
 * reaches, by area path then id.
 */
export function addReach(
    placed: { sites: readonly Placed<Site>[]; npcSpawns: readonly Placed<NpcSpawn>[] },
    reach: Pick<Reach, 'setsAt' | 'setsAny' | 'reached'>,
    beside: (c: Placed<NpcSpawn>) => Tile[],
    use: { sets: (s: Placed<Site>) => string[][]; quests?: QuestFacts } = { sets: () => [[]] },
): { sites: Site[]; npcSpawns: NpcSpawn[]; unreached: Unreached[] } {
    const sites = placed.sites.map(s => {
        if (!s.stand) return { ...s, reach: [] };
        return { ...s, reach: joinUse(reach.setsAt(s.stand), use.sets(s), use.quests) };
    });
    const npcSpawns = placed.npcSpawns.map(c => ({ ...c, reach: reach.setsAny(beside(c)) }));
    const unreached = sites
        .filter(s => COVERED.has(s.kind) && !s.reach.length)
        .map(s => {
            const at = s.stand ?? s.centre;
            return {
                id: s.id,
                kind: s.kind,
                areaPath: s.areaPath,
                at,
                stand: s.stand !== null,
                nearest: nearestReached(reach.reached, at),
            };
        })
        .sort((a, b) => cmp(a.areaPath.join('/'), b.areaPath.join('/')) || bySiteId(a.id, b.id));
    return { sites, npcSpawns, unreached };
}

/**
 * Whether a player on one tile sees another, for the stand rule's approach ops (place.ts SiteOptions.approach): a line
 * of walk between them with the locs that block walking but not sight cleared (blockrange=no: the Burthorpe Games
 * Room's bar pumps), as the collision data has no sight flags (rsmod's LOC_PROJ_BLOCKER and wall ones), so its own
 * line of sight passes every loc. Every wall and every other loc that blocks walking is taken to block sight.
 */
function sightOf(
    collision: BuildInput['collision'],
    locs: readonly PlacedLoc[],
    configs: ReadonlyMap<string, Config>,
): (from: Tile, to: Tile) => boolean {
    const size = locSizes(configs);
    // The footprint of each centrepiece that blocks walking but not sight, by every tile of it.
    const clear = new Map<string, LocEdit[]>();
    for (const l of locs) {
        const cfg = configs.get(l.config);
        if ((l.shape !== 10 && l.shape !== 11) || first(cfg, 'blockrange') !== 'no' || first(cfg, 'blockwalk') === 'no')
            continue;
        const { w, l: length } = footprint(l, size);
        const edit: LocEdit = { tile: l.tile, width: w, length };
        for (let dx = 0; dx < w; dx++)
            for (let dz = 0; dz < length; dz++) push(clear, `${l.tile.level} ${l.tile.x + dx} ${l.tile.z + dz}`, edit);
    }
    return (from, to) => {
        const open = new Set<LocEdit>();
        for (let x = Math.min(from.x, to.x); x <= Math.max(from.x, to.x); x++)
            for (let z = Math.min(from.z, to.z); z <= Math.max(from.z, to.z); z++)
                for (const e of clear.get(`${from.level} ${x} ${z}`) ?? []) open.add(e);
        return collision.edited({ close: [], open: [...open] }, () =>
            collision.line('walk', from.level, from.x, from.z, to.x, to.z),
        );
    };
}
