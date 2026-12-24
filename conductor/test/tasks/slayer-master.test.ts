import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import { SLAYER_MASTERS } from '../../lib/slayer';
import slayerMaster, { ASSIGN_CHOICES, GEM_CHOICES, MASTER_MIN_COMBAT } from '../../tasks/slayer-master';
import { fakePaths } from '../paths';
import { walking, orConsume } from '../react';
import { simulate, type Simulation, logged } from '../simulate';
import { world } from '../world';

/** A page: what the NPC says (recorded in the dialog history), and the options of a choice page (none: a continue page). */
type Page = { say?: string; options?: string[] } | null;
const cont = (say?: string): Page => ({ ...(say !== undefined && { say }), options: [] });
const pick = (...options: string[]): Page => ({ options });

/** Pages in order: the first shows after the dialog is opened (a Talk-to, or the gem's Activate), each click moves on. */
function script(pages: Page[], opens: (a: BotAction) => boolean, shown = 0) {
    let next = shown;
    const show =
        (i: number): Effect =>
        s => {
            const page = pages[Math.min(i, pages.length - 1)] ?? null;
            if (page === null) return world(s).dialog(false).build();
            const w = world(s).dialog({ text: page.say ?? 'page', options: page.options ?? [] });
            return (page.say === undefined ? w : w.recentDialog([page.say])).build();
        };
    return {
        get shown() {
            return next;
        },
        react(action: BotAction, _state: BotWorldState): Effect | undefined {
            if (action.type === 'clickDialogOption' && next > 0) return show(next++);
            if (next === 0 && opens(action)) return show(next++);
            return undefined;
        },
    };
}
const talkOpens = (a: BotAction) => a.type === 'interactNpc';
const gemOpens = (a: BotAction) => a.type === 'useInventoryItem';

const GREETING = cont("'Ello, and what are you after then?");
const TIPS_OR_GREAT = pick('Got any tips for me?', 'Okay, great!');
const GOOD_LUCK = [
    cont('Okay, great!'),
    cont("Good luck! Don't forget to come back when you need a new assignment."),
    null,
];

/** A repeat visit (the account has had a task): "I need another assignment." and the new task. */
const REPEAT: Page[] = [
    GREETING,
    pick('I need another assignment.', 'Do you have anything for trade?', 'Er...nothing...'),
    cont('I need another assignment.'),
    cont("Excellent, you're doing great. Your new task is to kill 42 Hill Giants."),
    TIPS_OR_GREAT,
    ...GOOD_LUCK,
];

/** The first visit ever: the introduction, the teaching and the gem. */
const FIRST: Page[] = [
    GREETING,
    pick('Who are you?', 'Do you have anything for trade?', 'Er...nothing...'),
    cont('Who are you?'),
    cont("I'm one of the elite Slayer Masters."),
    pick("What's a slayer?", 'Never heard of you...'),
    cont("What's a slayer?"),
    cont('Oh dear, what do they teach you in school?'),
    pick('Wow, can you teach me?', 'Sounds useless to me.'),
    cont('Wow, can you teach me?'),
    cont("Hmmm well I'm not so sure..."),
    cont("We'll start you off hunting Goblins, you'll need to kill 40 of them."),
    cont("You'll also need this enchanted gem, it allows Slayer Masters like myself to contact you."),
    TIPS_OR_GREAT,
    ...GOOD_LUCK,
];

const VANNAKA_AT = SLAYER_MASTERS.Vannaka;
const dungeon = world()
    .player({ at: VANNAKA_AT, combatLevel: 50 })
    .npcBeside('Vannaka', { options: ['Talk-to', 'Trade'] });
const clicks = (r: Simulation) =>
    r.driver.commands.flatMap(c =>
        c.type === 'send' && c.action.type === 'clickDialogOption' ? [c.action.optionIndex] : [],
    );
const run = (pages: Page[], params: object = {}, w = dungeon) => {
    const s = script(pages, talkOpens);
    return simulate(slayerMaster, { params, timeline: w.series(200), react: s.react }).then(r => ({ r, s }));
};

describe('slayer-master: assign', () => {
    test('a repeat visit asks for another assignment, declines the tips and reports the task', async () => {
        const { r, s } = await run(REPEAT);
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('assigned');
        expect(r.result.reason).toBe('talk: Vannaka assigned: kill 42 Hill Giants');
        expect(r.sends[0]).toBe('Talk-to Vannaka');
        // Option 0 on the first choice page ("I need another assignment."), option 1 "Okay, great!" on the last.
        expect(logged(r)).toEqual(['dialog: choosing "I need another assignment."', 'dialog: choosing "Okay, great!"']);
        expect(s.shown).toBe(REPEAT.length);
        expect(clicks(r)).toHaveLength(REPEAT.length - 1);
        expect(r.steps).toEqual(['talk']);
    });

    test('ends as his chat closes, with no wait for it to open again', async () => {
        const s = script(REPEAT, talkOpens);
        let lastClick = 0;
        const r = await simulate(slayerMaster, {
            params: {},
            timeline: dungeon.series(200),
            react: (a, now) => {
                if (a.type === 'clickDialogOption') lastClick = now.tick;
                return s.react(a, now);
            },
        });
        expect(r.result.code).toBe('assigned');
        expect(r.driver.state().tick - lastClick).toBeLessThanOrEqual(2);
    });

    test('the first visit ever goes through the introduction to the first task and its gem', async () => {
        const { r } = await run(FIRST);
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('assigned');
        expect(r.result.reason).toBe('talk: Vannaka assigned: kill 40 Goblins');
        expect(logged(r)).toEqual([
            'dialog: choosing "Who are you?"',
            'dialog: choosing "What\'s a slayer?"',
            'dialog: choosing "Wow, can you teach me?"',
            'dialog: choosing "Okay, great!"',
        ]);
    });

    test('a master who finds the bot too strong for him is told to go on', async () => {
        const strong: Page[] = [
            GREETING,
            pick('I need another assignment.', 'Do you have anything for trade?', 'Er...nothing...'),
            cont('I need another assignment.'),
            pick("No that's okay, I'll take a task from you.", "Oh okay then, I'll go talk to Chaeldar."),
            cont("No that's okay, I'll take a task from you."),
            cont("Excellent, you're doing great. Your new task is to kill 30 Ogres."),
            TIPS_OR_GREAT,
            ...GOOD_LUCK,
        ];
        const { r } = await run(strong);
        expect(r.result.reason).toBe('talk: Vannaka assigned: kill 30 Ogres');
        expect(logged(r)).toContain('dialog: choosing "No that\'s okay, I\'ll take a task from you."');
    });

    test('an unfinished task is refused: failed task-active, nothing chosen past the request', async () => {
        const hunting: Page[] = [
            GREETING,
            pick('I need another assignment.', 'Do you have anything for trade?', 'Er...nothing...'),
            cont('I need another assignment.'),
            cont("You're still hunting something; come back when you've finished your task."),
            null,
        ];
        const { r } = await run(hunting);
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('task-active');
        expect(r.result.reason).toBe('talk: Vannaka refuses a new task until the current one is finished');
    });

    test('too weak for the master: failed too-weak', async () => {
        const weak: Page[] = [
            GREETING,
            pick('I need another assignment.', 'Do you have anything for trade?', 'Er...nothing...'),
            cont('I need another assignment.'),
            cont(
                "Sorry, but you're not strong enough to be taught by me. Your best trainer would be Vannaka under Edgeville.",
            ),
            null,
        ];
        // Chaeldar's gate is combat 70: the world says 70, the dialog says otherwise.
        const w = world()
            .player({ at: SLAYER_MASTERS.Chaeldar, combatLevel: 70 })
            .npcBeside('Chaeldar', { options: ['Talk-to', 'Trade'] });
        const { r } = await run(weak, { master: 'Chaeldar' }, w);
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('too-weak');
    });

    test('a page with none of the wanted options fails naming them and closes the dialog', async () => {
        const odd: Page[] = [GREETING, pick('Buy a hat', 'Sell a hat'), pick('Buy a hat', 'Sell a hat')];
        const { r } = await run(odd);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('talk: no wanted option on the page: "Buy a hat" | "Sell a hat"');
        expect(r.driver.commands.some(c => c.type === 'send' && c.action.type === 'closeModal')).toBe(true);
    });

    test("Turael with another master's task unfinished: declining his offer ends task-active", async () => {
        const offer: Page[] = [
            GREETING,
            pick('I need another assignment.', 'Do you have anything for trade?', 'Er...nothing...'),
            cont('I need another assignment.'),
            pick('Yes, please.', 'No, thanks.'),
            cont('No, thanks.'),
            null,
        ];
        // The offer's text is the "still hunting" line, in the recorded history of the choice page.
        offer[3] = {
            say: "You're still hunting something, although it's a tougher assignment than I'd normally give...",
            options: ['Yes, please.', 'No, thanks.'],
        };
        const w = world()
            .player({ at: SLAYER_MASTERS.Turael, combatLevel: 50 })
            .npcBeside('Turael', { options: ['Talk-to', 'Trade'] });
        const { r } = await run(offer, { master: 'Turael' }, w);
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('task-active');
        expect(logged(r)).toContain('dialog: choosing "No, thanks."');
    });

    describe('reroll at Turael', () => {
        const OFFER = "You're still hunting something, although it's a tougher assignment than I'd normally give...";
        const turael = world()
            .player({ at: SLAYER_MASTERS.Turael, combatLevel: 70 })
            .npcBeside('Turael', { options: ['Talk-to', 'Trade'] });
        const rerolled = (): Page[] => [
            GREETING,
            pick('I need another assignment.', 'Do you have anything for trade?', 'Er...nothing...'),
            cont('I need another assignment.'),
            { say: OFFER, options: ['Yes, please.', 'No, thanks.'] },
            cont('Yes, please.'),
            cont("Excellent, you're doing great. Your new task is to kill 25 Cows."),
            TIPS_OR_GREAT,
            ...GOOD_LUCK,
        ];

        test("takes his offer of a new task in place of another master's", async () => {
            const { r } = await run(rerolled(), { master: 'Turael', reroll: true }, turael);
            expect(r.result.status).toBe('done');
            expect(r.result.code).toBe('assigned');
            expect(r.result.reason).toBe('talk: Turael assigned: kill 25 Cows');
            expect(logged(r)).toContain('dialog: choosing "Yes, please."');
            expect(logged(r)).not.toContain('dialog: choosing "No, thanks."');
        });

        test('a `note` is logged once, before the walk and the talk', async () => {
            const note = '[slayer-skip] rockslugs x67: test';
            const { r } = await run(rerolled(), { master: 'Turael', reroll: true, note }, turael);
            expect(r.result.code).toBe('assigned');
            expect(logged(r)[0]).toBe(note);
            expect(logged(r).filter(l => l === note)).toHaveLength(1);
            expect(r.steps[0]).toBe('note');
        });

        test('without reroll the same offer is declined', async () => {
            // The script goes on as if "Yes" had been clicked: only the choice is what counts here.
            const { r } = await run(rerolled(), { master: 'Turael' }, turael);
            expect(logged(r)).toContain('dialog: choosing "No, thanks."');
            expect(logged(r)).not.toContain('dialog: choosing "Yes, please."');
        });

        test('a task of his own kind gets no offer: the plain refusal ends task-active', async () => {
            const own: Page[] = [
                GREETING,
                pick('I need another assignment.', 'Do you have anything for trade?', 'Er...nothing...'),
                cont('I need another assignment.'),
                cont("You're still hunting something; come back when you've finished your task."),
                null,
            ];
            const { r } = await run(own, { master: 'Turael', reroll: true }, turael);
            expect(r.result.status).toBe('failed');
            expect(r.result.code).toBe('task-active');
        });

        test('is refused for any other master, and in check mode', async () => {
            const vannaka = await simulate(slayerMaster, {
                params: { master: 'Vannaka', reroll: true },
                timeline: dungeon.series(5),
            });
            expect(vannaka.result.status).toBe('failed');
            expect(vannaka.result.reason).toMatch(/^preflight: `reroll` only goes with `assign` and Turael/);
            const check = await simulate(slayerMaster, {
                params: { master: 'Turael', mode: 'check', reroll: true },
                timeline: turael.series(5),
            });
            expect(check.result.reason).toMatch(/^preflight: `reroll` only goes with `assign` and Turael/);
        });
    });

    test('a completion message during a conversation assigns nothing: not no-task', async () => {
        const done: Page[] = [
            GREETING,
            pick('I need another assignment.', 'Er...nothing...'),
            cont("You've completed your task, return to a Slayer Master."),
            null,
        ];
        const { r } = await run(done);
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBeUndefined();
        expect(r.result.reason).toBe('talk: Vannaka said nothing about a task');
    });

    test('a click that leaves the page as it was fails', async () => {
        const stuck = simulate(slayerMaster, {
            params: {},
            timeline: dungeon.series(200),
            react: a =>
                a.type === 'interactNpc'
                    ? s =>
                          world(s)
                              .dialog({ text: 'page', options: ['I need another assignment.', 'Er...nothing...'] })
                              .build()
                    : undefined,
        });
        const r = await stuck;
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('talk: the dialog did not move on after a choice');
    });

    test('more choice pages than the longest script fail', async () => {
        const pages: Page[] = [GREETING];
        for (let i = 0; i < 12; i++) pages.push(pick('I need another assignment.', `Er... ${i}`));
        const { r } = await run(pages);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('talk: the conversation went past 8 choice pages');
    });

    test('talking that never opens a dialog fails after the streak', async () => {
        const r = await simulate(slayerMaster, { params: {}, timeline: dungeon.series(300) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^talk: 3 tries to talk to Vannaka failed \(last: .+\)$/);
    });

    test('a conversation that says nothing of a task fails', async () => {
        const { r } = await run([GREETING, pick('Er...nothing...', 'I need another assignment.'), null]);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('talk: Vannaka said nothing about a task');
    });

    test('a dialog left open is answered without talking again', async () => {
        const s = script(REPEAT, () => false, 2);
        // The conversation is on its choice page when the run starts.
        const open = dungeon.dialog({
            text: 'page',
            options: ['I need another assignment.', 'Do you have anything for trade?', 'Er...nothing...'],
        });
        const r = await simulate(slayerMaster, { params: {}, timeline: open.series(200), react: s.react });
        expect(r.sends.filter(x => x.startsWith('Talk-to'))).toEqual([]);
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('talk: Vannaka assigned: kill 42 Hill Giants');
    });
});

describe('slayer-master: finding the master', () => {
    const away = world()
        .player({ at: { x: VANNAKA_AT.x, z: VANNAKA_AT.z - 14 }, combatLevel: 50 })
        .npc('Vannaka', VANNAKA_AT.x, VANNAKA_AT.z, { options: ['Talk-to', 'Trade'] });

    test('no route to the master fails at once', async () => {
        const r = await simulate(slayerMaster, {
            params: {},
            timeline: away.series(80),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'no route' })),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^walk: can't walk to Vannaka: /);
    });

    test('three walks in a row that never arrive fail the run', async () => {
        const r = await simulate(slayerMaster, { params: {}, timeline: away.series(300) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^walk: 3 walks in a row failed toward Vannaka; last: /);
    });

    test('walks to the master first when away from him, then talks', async () => {
        const s = script(REPEAT, talkOpens);
        const r = await simulate(slayerMaster, { params: {}, timeline: away.series(300), react: walking(s.react) });
        expect(r.result.status).toBe('done');
        expect(r.steps.slice(0, 2)).toEqual(['walk', 'talk']);
    });

    test('no master in sight fails after the look streak', async () => {
        const r = await simulate(slayerMaster, {
            params: {},
            timeline: world().player({ at: VANNAKA_AT, combatLevel: 50 }).series(60),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('talk: no reachable Vannaka in sight');
    });

    test('the master must be one that can be talked to', async () => {
        const w = world()
            .player({ at: VANNAKA_AT, combatLevel: 50 })
            .npcBeside('Vannaka', { options: ['Trade'] });
        const r = await simulate(slayerMaster, { params: {}, timeline: w.series(60) });
        expect(r.result.reason).toBe('talk: no reachable Vannaka in sight');
    });
});

const parse = (p: object) => (slayerMaster.params as { safeParse(x: unknown): { success: boolean } }).safeParse(p);

describe('slayer-master: preflight', () => {
    test('Chaeldar and Duradel refuse a combat level below theirs', async () => {
        expect(MASTER_MIN_COMBAT).toEqual({ Chaeldar: 70, Duradel: 100 });
        const r = await simulate(slayerMaster, {
            params: { master: 'Chaeldar' },
            timeline: dungeon.series(10),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('preflight: Chaeldar teaches from combat level 70; the bot is 50');
    });

    test('check mode needs the gem', async () => {
        const r = await simulate(slayerMaster, { params: { mode: 'check' }, timeline: dungeon.series(10) });
        expect(r.result.reason).toBe('preflight: no Enchanted gem in the pack: a master gives one with the first task');
    });

    test('an unknown master is refused by the schema', () => {
        expect(parse({ master: 'Vannaka' }).success).toBe(true);
        expect(parse({ master: 'Nieve' }).success).toBe(false);
        expect(parse({ mode: 'sell' }).success).toBe(false);
    });
});

describe('slayer-master: check (the gem)', () => {
    const gem = world()
        .player({ combatLevel: 50 })
        .inv('Enchanted gem', 1, {
            id: 4155,
            options: [{ text: 'Activate', opIndex: 1 }],
        });
    const GEM_OPEN = cont('Hello there Tester, what can I help you with?');
    const checkRun = (pages: Page[]) => {
        const s = script(pages, gemOpens);
        return simulate(slayerMaster, { params: { mode: 'check' }, timeline: gem.series(200), react: s.react });
    };

    test('activates the gem, asks how it is going and leaves: the task and the kills left', async () => {
        const r = await checkRun([
            GEM_OPEN,
            pick('How am I doing so far?', 'Who are you?', 'Where are you?', 'Got any tips for me?', 'Nothing really.'),
            cont('How am I doing so far?'),
            cont("You're currently assigned to kill hill giants; only 17 more to go."),
            pick('Who are you?', 'Where are you?', 'Got any tips for me?', "That's all thanks."),
            cont("That's all thanks."),
            null,
        ]);
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('tasked');
        expect(r.result.reason).toBe('gem: kill hill giants; 17 left');
        expect(r.sends[0]).toBe('Activate Enchanted gem');
        expect(r.steps).toEqual(['gem']);
        expect(logged(r)).toEqual([
            'dialog: choosing "How am I doing so far?"',
            'dialog: choosing "That\'s all thanks."',
        ]);
    });

    /** The gem read with a dragon on the bot from the `from`-th state on; `pages` the gem shows, none when it never opens. */
    const attacked = async (from: number, pages: Page[]) => {
        const read = script(pages, gemOpens);
        const timeline = gem.series(200, (w, i) =>
            i < from
                ? w
                : w.player({ inCombat: true, lastDamageTick: i }).npcBeside('Black dragon', { attacking: true }),
        );
        const start = gem.build().tick;
        const { result, driver } = await simulate(slayerMaster, {
            params: { mode: 'check' },
            timeline,
            ...(pages.length && { react: read.react }),
        });
        return { ...result, ticks: driver.state().tick - start };
    };
    const PAGES = [
        GEM_OPEN,
        pick('How am I doing so far?', 'Nothing really.'),
        cont("You're currently assigned to kill hill giants; only 17 more to go."),
        pick('Got any tips for me?', "That's all thanks."),
        null,
    ];

    describe('attacked while it reads', () => {
        test('before the gem has opened, it ends at once: the plan gets the bot away and asks again', async () => {
            const r = await attacked(2, []);
            expect([r.status, r.code]).toEqual(['failed', 'attacked']);
            expect(r.ticks).toBeLessThanOrEqual(4);
        });

        test('before the gem has said the task, it ends at once as well', async () => {
            const r = await attacked(1, PAGES);
            expect([r.status, r.code]).toEqual(['failed', 'attacked']);
            expect(r.ticks).toBeLessThanOrEqual(3);
        });

        test('once the gem has said the task, it ends with it and does not wait for the fight to end', async () => {
            // On the page that says it, the choice after it, and the last tick of the read.
            const ends = await Promise.all([5, 7, 13].map(from => attacked(from, PAGES)));
            expect(ends.map(r => r.status)).toEqual(['done', 'done', 'done']);
            for (const r of ends) expect(r.reason).toContain('kill hill giants; 17 left');
            expect(ends.map(r => r.ticks)).toEqual([5, 7, 13]);
        });
    });

    test('a level-up page left by a killed run is clicked through and the gem still read', async () => {
        const read = script(
            [
                GEM_OPEN,
                pick('How am I doing so far?', 'Nothing really.'),
                cont("You're currently assigned to kill hill giants; only 17 more to go."),
                pick('Got any tips for me?', "That's all thanks."),
                null,
            ],
            gemOpens,
        );
        const r = await simulate(slayerMaster, {
            params: { mode: 'check' },
            timeline: gem.dialog({ text: 'Congratulations, you just advanced a slayer level.' }).series(200),
            react: (action, state) =>
                action.type === 'clickDialogOption' && read.shown === 0
                    ? s => world(s).dialog(false).build()
                    : read.react(action, state),
        });
        expect(r.result.reason).toBe('gem: kill hill giants; 17 left');
        expect(r.sends).toContain('Activate Enchanted gem');
    });

    test('no task held: done no-task', async () => {
        const r = await checkRun([
            GEM_OPEN,
            pick('How am I doing so far?', 'Who are you?', 'Where are you?', 'Got any tips for me?', 'Nothing really.'),
            cont('How am I doing so far?'),
            cont("You need something new to hunt. Come and see me when you can and I'll give you a new task."),
            pick('Who are you?', 'Where are you?', 'Got any tips for me?', "That's all thanks."),
            null,
        ]);
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('no-task');
    });

    const gemRun = (
        w: typeof gem,
        pages: Page[] = [],
        respond?: (a: BotAction) => { success: boolean; message: string } | undefined,
        bankBeside = false,
    ) =>
        simulate(slayerMaster, {
            params: { mode: 'check', bankBeside },
            timeline: w.series(200),
            react: script(pages, gemOpens).react,
            ...(respond ? { respond } : {}),
        });

    const noTask = [
        cont("You need something new to hunt. Come and see me when you can and I'll give you a new task."),
        pick('Who are you?', 'Where are you?', 'Got any tips for me?', "That's all thanks."),
        null,
    ];

    test('at low HP with no food and a bank beside it, it reads the gem and does not rest', async () => {
        const r = await gemRun(gem.player({ hp: 23, maxHp: 99 }), noTask, undefined, true);
        expect(r.result.code).toBe('no-task');
        expect(r.result.stepRuns['interrupt:low-hp']).toBeUndefined();
    });

    test('with no bank beside it, it rests first: the food trip may pass monsters', async () => {
        const r = await gemRun(gem.player({ hp: 23, maxHp: 99 }), noTask);
        expect(r.result.stepRuns['interrupt:low-hp']).toBeGreaterThan(0);
    });

    test('a gem without Activate fails', async () => {
        const noActivate = world()
            .player({ combatLevel: 50 })
            .inv('Enchanted gem', 1, { id: 4155, options: [{ text: 'Drop', opIndex: 5 }] });
        const r = await gemRun(noActivate);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('gem: no Activate option on Enchanted gem');
    });

    test('a gem that opens no dialog fails', async () => {
        const r = await simulate(slayerMaster, { params: { mode: 'check' }, timeline: gem.series(200) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^gem: the gem opened no dialog within \d+ ticks$/);
    });

    test('a refused activation fails', async () => {
        const r = await gemRun(gem, [], () => ({ success: false, message: 'not connected' }));
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('gem: could not activate the gem: not connected');
    });

    test('a gem page with none of the wanted options fails and closes the dialog', async () => {
        const r = await gemRun(gem, [GEM_OPEN, pick('Buy a hat', 'Sell a hat')]);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('gem: no wanted option on the page: "Buy a hat" | "Sell a hat"');
        expect(r.driver.commands.some(c => c.type === 'send' && c.action.type === 'closeModal')).toBe(true);
    });

    test('its choices are the gem menu', () => {
        expect(GEM_CHOICES.map(String)).toEqual(['/^How am I doing so far\\?/i', "/^That's all thanks/i"]);
        // "Nothing really." must not be a choice: it would end the talk with no report.
        expect(GEM_CHOICES.some(c => c.test('Nothing really.'))).toBe(false);
        expect(ASSIGN_CHOICES.some(c => c.test('Sounds useless to me.'))).toBe(false);
        expect(ASSIGN_CHOICES.some(c => c.test('Do you have anything for trade?'))).toBe(false);
    });
});

describe('slayer-master: guards', () => {
    test('low HP mid-conversation: the guard eats and the same dialog carries on', async () => {
        const s = script(REPEAT, talkOpens);
        const r = await simulate(slayerMaster, {
            params: {},
            timeline: dungeon.inv('Shrimps', 1).series(80, (w, i) => w.player({ hp: i >= 6 && i < 9 ? 3 : 10 })),
            react: orConsume(s.react),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('assigned');
        expect(r.sends.filter(x => x.startsWith('Talk-to'))).toHaveLength(1);
        expect(r.sends.some(x => /eat/i.test(x))).toBe(true);
    });
});

describe('slayer-master: the walk to the master', () => {
    // Lumbridge to Turael (Burthorpe): the Camelot cast (air and law) lands beside the way on, saving most of it.
    const LANDING = { x: 2757, z: 3478 };
    const cast = (a: BotAction): Effect | undefined =>
        a.type === 'clickComponent' && a.componentId === 1174
            ? t => world(t).player({ at: LANDING }).inv('Air rune', 0).inv('Law rune', 0).build()
            : undefined;
    const start = world()
        .player({ at: { x: 3221, z: 3218 } })
        .skill('Magic', 45, 0);
    const walkTo = (w: typeof start) =>
        simulate(slayerMaster, {
            params: { master: 'Turael' },
            timeline: w.series(1),
            react: walking(cast),
            stops: [{ kind: 'ticks', ticks: 120 }],
        });

    test('with the runes it holds the walk casts a teleport', async () => {
        const r = await walkTo(start.inv('Air rune', 5).inv('Law rune', 1));
        expect(r.sends).toContain('cast Camelot Teleport');
    });

    test('with none held it walks', async () => {
        const r = await walkTo(start);
        expect(r.sends).not.toContain('cast Camelot Teleport');
    });
});
