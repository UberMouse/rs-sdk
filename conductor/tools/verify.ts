// The end of verify:conductor, after format and lint: the type check, then the world check. Each is
// skipped when its exact inputs already passed on this machine; `bun run verify:conductor --full` runs
// both.
import { worldCheck } from '../../wiki/world/check-cached';
import { typecheck } from './typecheck';

const full = process.argv.includes('--full');
process.exitCode = typecheck(full) || worldCheck(full);
