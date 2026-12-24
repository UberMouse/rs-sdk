// `bun run world`: builds wiki/world.json and every generated page of wiki/ from the game data. In order:
//   read    sources/read.ts readSources    every game file, once
//   model   build-world.ts buildWorld      the World, over the hand-kept tables (areas.ts, gates.ts, gate-list.ts,
//                                          methods.ts, allow.ts)
//   check   checks.ts, report.ts failed    what is wrong or unreviewed in it, printed by report-text.ts
//   render  render.ts, ../generate-*.ts, quest-facts/build.ts, serialize.ts    the files, each as text
//   write   render.ts writeFiles
// Exits 1 when the report has an error (report.ts failed); the sites no walk reaches are a warning, the curation to-do
// list. `--check` writes nothing: it exits 1 on a report error too, and when a file differs from what the game data and
// this code generate now, so a hand edit or a stale page fails verify:conductor.
import { relative } from 'path';
import { itemPages } from '../generate-items';
import { npcPages } from '../generate-npcs';
import { shopPages } from '../generate-shops';
import { AREAS } from './areas';
import { buildWorld } from './build-world';
import { contentHash } from './content-hash';
import type { MethodModel } from './model/method';
import { ROOT, WORLD_JSON } from './paths';
import { questFactFiles } from './quest-facts/build';
import { formatDistance } from './distance';
import { formatReach } from './reach';
import { drift, readRenderData, renderWorld, writeFiles } from './render';
import { formatChecks, formatMethods, formatReport, formatUnreached } from './report-text';
import { failed } from './report';
import { serializeWorld } from './serialize';
import { readSources, type Sources } from './sources/read';
import type { World } from './types';

/** Every generated file by its repo-relative path, the pages on disk that are no longer among them, and their count. */
function render(world: World, sources: Sources, model: MethodModel) {
    const worldFiles = new Map([
        [relative(ROOT, WORLD_JSON), serializeWorld(world)],
        ...renderWorld(world, readRenderData(sources, model)),
    ]);
    const npcs = npcPages(world, sources);
    const shops = shopPages(world, sources);
    const items = itemPages(world, sources, npcs.drops);
    const facts = questFactFiles(world);
    const files = new Map([...worldFiles, ...npcs.files, ...shops.files, ...items.files, ...facts]);
    return {
        files,
        removals: [...npcs.stale, ...shops.stale, ...items.stale],
        // Every world file but world.json is a page, the README included.
        generated: `world.json, ${worldFiles.size - 1} world pages (README.md among them), ${files.size - worldFiles.size - facts.size} npc, shop and item pages and ${facts.size} quest-facts files`,
    };
}

if (import.meta.main) {
    // Imported here only: it parses the collision data the SDK bundles (see collision.ts).
    const { reachCollision } = await import('./collision');
    const sources = readSources();
    const { world, report, model } = buildWorld({
        sources,
        generatedFrom: contentHash(),
        areas: AREAS,
        collision: reachCollision,
    });
    const { files, removals, generated } = render(world, sources, model);
    if (process.argv.includes('--check')) {
        const stale = drift(files, ROOT, removals);
        if (stale.length) {
            console.log(`${stale.length} generated files differ from a fresh build; run bun run world and commit:`);
            for (const p of stale) console.log(`  ${p}`);
            process.exitCode = 1;
        } else console.log(`world: ${generated} are fresh`);
        // A fresh world.json can still have a report error: `bun run world` fails on it, so the check
        // does too.
        if (failed(report)) {
            for (const line of [
                ...formatReport(report),
                ...formatMethods(report.methods),
                ...formatChecks(report.checks),
            ])
                console.log(line);
            process.exitCode = 1;
        }
    } else {
        const removed = writeFiles(files, ROOT, removals);
        // The report, then where a walk from the Lumbridge spawn gets to (reach.ts) and the covered sites it
        // does not: warnings only, so `--check` leaves them out.
        for (const line of [
            ...formatReport(report),
            ...formatReach(report.reach),
            ...formatDistance(report.distance),
            ...formatMethods(report.methods),
            ...formatChecks(report.checks),
            ...formatUnreached(report.unreached, world.areas),
        ])
            console.log(line);
        console.log(`wrote ${generated}${removed.length ? `, removed ${removed.length} stale` : ''}`);
        if (failed(report)) process.exitCode = 1;
    }
}
