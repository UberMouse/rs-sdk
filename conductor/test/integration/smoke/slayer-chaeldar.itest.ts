import { expect, test } from 'bun:test';
import { itestTimeout, runPlan, withFixtureBot } from '../harness';

// The Slayer task varps (server/content/pack/varp.pack) and ids (skill_slayer/configs/slayer.constant).
const SLAYER_COUNT = 394;
const SLAYER_TARGET = 395;
const COWS = 6;
// Lost City done (varp zanaris = 6) and Priest in Peril done with the barrier talk made (302 = 61).
const LOST_CITY = 147;
const PRIEST_IN_PERIL = 302;
const GEM = 4155;
const DRAMEN_STAFF = 772;
const RUNE_SCIMITAR = 1333;
const SWORDFISH = 373;
const COINS = 995;
const SKILLS = { Attack: 90, Strength: 80, Defence: 64, Hitpoints: 80, Slayer: 64 };
const SWORDFISH_PACK = Array.from({ length: 12 }, () => ({ id: SWORDFISH, count: 1 }));
const runsOf = (run: { result: { phases?: { phase: string; runs: number }[] } }, phase: string) =>
    (run.result.phases ?? [])
        .filter(p => p.phase === phase || p.phase.startsWith(`${phase}-`))
        .reduce((n, p) => n + p.runs, 0);

// The bot arrives in Zanaris by the Lumbridge Swamp shed (a Dramen staff worn), asks Chaeldar, and walks out again: no other
// itest stands in Zanaris or at Chaeldar (3212, 9551).
test(
    'slayer-chaeldar wears the staff, buys the gem and asks Chaeldar for a task',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3222, z: 3218 },
                skills: SKILLS,
                inventory: [{ id: COINS, count: 1000 }, { id: DRAMEN_STAFF, count: 1 }, ...SWORDFISH_PACK],
                equipment: [{ id: RUNE_SCIMITAR, count: 1, slot: 3 }],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61 },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['minutes:3']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(runsOf(run, 'wield-dramen'), detail).toBe(1);
                expect(runsOf(run, 'slayer-gem'), detail).toBe(1);
                expect(runsOf(run, 'slayer-assign'), detail).toBeGreaterThanOrEqual(1);
                const assign = run.result.phases?.find((p: { phase: string }) => p.phase === 'slayer-assign');
                expect(String(assign?.lastReason), detail).toMatch(/Chaeldar assigned: kill \d+ /);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

// A cow task (Turael's list, Falador cows) with the bot still in Zanaris with the staff on: out by the ladder, the sword back on,
// the fight to the task's last cow, and the next task asked of Chaeldar again.
test(
    'slayer-chaeldar leaves Zanaris, puts its weapon back, fights the task and asks again',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3212, z: 9553 },
                skills: { ...SKILLS, Attack: 90 },
                inventory: [
                    { id: COINS, count: 1000 },
                    { id: GEM, count: 1 },
                    { id: RUNE_SCIMITAR, count: 1 },
                    ...SWORDFISH_PACK,
                ],
                equipment: [{ id: DRAMEN_STAFF, count: 1, slot: 3 }],
                varps: { [LOST_CITY]: 6, [PRIEST_IN_PERIL]: 61, [SLAYER_COUNT]: 1, [SLAYER_TARGET]: COWS },
            },
            async ({ name }) => {
                const run = await runPlan(name, 'conductor/plans/slayer-chaeldar.ts', ['minutes:6']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(runsOf(run, 'leave-zanaris'), detail).toBeGreaterThanOrEqual(1);
                expect(runsOf(run, 'regear-weapon'), detail).toBeGreaterThanOrEqual(1);
                expect(run.result.xpGained.Slayer, detail).toBeGreaterThan(0);
                expect(runsOf(run, 'slayer-assign'), detail).toBeGreaterThanOrEqual(1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 6 }),
);
