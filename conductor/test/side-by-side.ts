// `test.concurrent`, which bun has and its types (1.2.15) do not know: for tests that wait for programs they started,
// each on files of its own.
import { test } from 'bun:test';

export const sideBySide = (test as unknown as { concurrent: typeof test }).concurrent;
