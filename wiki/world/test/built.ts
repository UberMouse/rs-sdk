// The one in-memory build of the game data that world.real.test.ts and connector-facts.ts check: 45 s and 4 GB.
import { AREAS } from '../areas';
import { buildWorld } from '../build-world';
import { reachCollision } from '../collision';
import { readSources } from '../sources/read';

export const { world, report } = buildWorld({
    sources: readSources(),
    generatedFrom: 'test',
    areas: AREAS,
    collision: reachCollision,
});
