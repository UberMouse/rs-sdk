import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import {
    type Answer,
    converse,
    MAX_CLICKS,
    PAGE_STALL_LIMIT,
    CHOICE_REOPEN_TICKS,
    REOPEN_GRACE_TICKS,
    startTalk,
    type TalkProgress,
} from '../../actions/talk';
import { type Page, dialogScript } from '../dialog-script';
import { PACKETS_A_TICK } from '../../core/op';
import { world } from '../world';
import { refuse, runOp } from './harness';

const base = world();
/** The conversation already open on its first page. */
const open = (page: Page) => base.dialog({ text: 'page 0', options: page ?? [] }).series(3);
const run = async (pages: Page[], choices: Answer[], progress: TalkProgress = { answered: 0 }) => {
    const script = dialogScript(pages, () => false, 1);
    // Show page 0 as the first state, then let clicks move on.
    const r = await runOp(open(pages[0] ?? null), ctx => converse(ctx, choices, progress), {
        react: (a, s) => (a.type === 'clickDialogOption' ? script.react(a, s) : undefined),
    });
    return { ...r, progress };
};
const clickIndexes = (sends: { type: string; optionIndex?: number; reason?: string }[]) =>
    sends.filter(s => s.type === 'clickDialogOption' && s.reason !== 'continue ahead').map(s => s.optionIndex);

const page = (i: number, tick: number) =>
    base
        .tick(tick)
        .dialog({ text: `p${i}`, options: [] })
        .build();
const closed = (tick: number) => base.tick(tick).build();

/** One menu for each option asked for, then the end. */
const menus = (...asked: string[]): Page[] => [...asked.map(a => ['other', a]), null];

describe('converse', () => {
    test('clicks continue pages, answers the choice by its text, and is done when the dialog closes', async () => {
        // Pages: continue, choice (B is the second option), continue, closed.
        const { result, sends, progress } = await run([[], ['A one', 'B two', 'C three'], [], null], [/^B/]);
        // The scripted script starts counting at the first click: its page 0 is the one already shown.
        expect(result).toEqual({ ok: true, answered: 1 });
        expect(progress.answered).toBe(1);
        expect(clickIndexes(sends)).toEqual([0, 1, 0]);
    });

    test('colour tags are not part of the option text', async () => {
        const { result } = await run([['@blu@Yes, ok.@bla@', 'No'], null], [/^yes/i]);
        expect(result).toEqual({ ok: true, answered: 1 });
    });

    test('a missing option fails naming the options on offer, and clicks nothing', async () => {
        const { result, sends } = await run([['Alpha', 'Beta']], [/gamma/]);
        expect(result).toMatchObject({ ok: false, reason: 'missing-option' });
        expect(clickIndexes(sends)).toEqual([]);
    });

    test('a choice after the last was answered is unexpected', async () => {
        const { result } = await run([['a', 'b'], [], ['c', 'd']], [/a/]);
        expect(result).toMatchObject({ ok: false, reason: 'unexpected-choice' });
        expect(result.ok ? '' : result.message).toBe('a choice came after all 1 were answered: "c" | "d"');
    });

    test('the dialog closing with choices left fails closed-early', async () => {
        const { result } = await run([[], null], [/a/]);
        expect(result).toEqual({
            ok: false,
            reason: 'closed-early',
            message: 'the dialog closed after 0 of 1 choices (next: /a/)',
        });
    });

    describe('a `maybe` choice', () => {
        const choices: Answer[] = [/first/, { maybe: /second/ }, /third/];

        test('is answered when its page comes, and passed over when the next one does', async () => {
            const all = await run(menus('first', 'second', 'third'), choices);
            expect(all.result).toMatchObject({ ok: true });
            expect(clickIndexes(all.sends)).toHaveLength(3);
            const two = await run(menus('first', 'third'), choices);
            expect(two.result).toMatchObject({ ok: true });
            expect(clickIndexes(two.sends)).toHaveLength(2);
            expect(two.progress).toEqual({ answered: 3 });
        });

        test('leaves a page that answers to neither a failure, with nothing clicked', async () => {
            const r = await run(menus('first', 'else', 'third'), choices);
            expect(r.result).toMatchObject({ ok: false, reason: 'missing-option' });
            expect((r.result as { message: string }).message).toContain('/second/ or /third/');
            expect(clickIndexes(r.sends)).toHaveLength(1);
        });

        test('does not let the choice after it go unasked', async () => {
            expect((await run(menus('first'), choices)).result).toMatchObject({ ok: false, reason: 'closed-early' });
            expect((await run(menus('first', 'second'), choices)).result).toMatchObject({
                ok: false,
                reason: 'closed-early',
            });
        });

        test('does not reach past the next choice that is always asked', async () => {
            const r = await run(menus('third'), choices);
            expect(r.result).toMatchObject({ ok: false, reason: 'missing-option' });
        });

        test('may be the last one and never come', async () => {
            const r = await run(menus('first'), [/first/, { maybe: /second/ }]);
            expect(r.result).toMatchObject({ ok: true });
        });
    });

    test('progress from an earlier call skips the choices already answered', async () => {
        const { result } = await run([['b1', 'b2'], null], [/a/, /b2/], { answered: 1 });
        expect(result).toEqual({ ok: true, answered: 2 });
    });

    test('a page that never moves is stuck after PAGE_STALL_LIMIT clicks', async () => {
        const r = await runOp(open([]), ctx => converse(ctx, [], { answered: 0 }));
        expect(r.result).toMatchObject({ ok: false, reason: 'stuck' });
        expect(clickIndexes(r.sends)).toHaveLength(PAGE_STALL_LIMIT);
    });

    test('a choice that does not move on is stuck at once', async () => {
        const r = await runOp(open(['a', 'b']), ctx => converse(ctx, [/a/], { answered: 0 }));
        expect(r.result).toMatchObject({ ok: false, reason: 'stuck' });
        expect(clickIndexes(r.sends)).toHaveLength(1);
    });

    test('a dialog closed for a tick or two between pages is not the end', async () => {
        // A page with no option published waits OPTION_APPEAR_TICKS for one before the bare click.
        const states = [0, 1, 2]
            .map(t => page(0, t))
            .concat(
                [3, 4].map(closed),
                [5, 6, 7].map(t => page(1, t)),
                [closed(8)],
            );
        const r = await runOp(states, ctx => converse(ctx, [], { answered: 0 }));
        expect(r.result).toEqual({ ok: true, answered: 0 });
        expect(clickIndexes(r.sends)).toHaveLength(2);
    });

    test('with a choice left, a dialog closed longer than the grace is waited for (Harold drinking his ale)', async () => {
        for (const gap of [REOPEN_GRACE_TICKS, REOPEN_GRACE_TICKS + 1, CHOICE_REOPEN_TICKS]) {
            const states = [page(0, 0), page(0, 1)].concat(
                Array.from({ length: gap }, (_, i) => closed(2 + i)),
                [
                    base
                        .tick(2 + gap)
                        .dialog({ text: 'menu', options: ['Where were you?', 'Would you like to gamble?'] })
                        .build(),
                    closed(3 + gap),
                ],
            );
            const r = await runOp(states, ctx => converse(ctx, [/gamble/], { answered: 0 }));
            expect(r.result).toEqual({ ok: true, answered: 1 });
        }
    });

    test('a conversation is cut off at MAX_CLICKS', async () => {
        const pages: Page[] = Array.from({ length: MAX_CLICKS + 20 }, () => []);
        const script = dialogScript(pages, () => false, 1);
        const r = await runOp(open([]), ctx => converse(ctx, [], { answered: 0 }), { react: script.react });
        expect(r.result).toMatchObject({ ok: false, reason: 'stuck' });
        expect(clickIndexes(r.sends)).toHaveLength(MAX_CLICKS);
    });
});

describe('startTalk', () => {
    const duke = base.npc('Duke Horacio', 3211, 3220, { index: 9, options: ['Talk-to'] });
    const npc = duke.build().nearbyNpcs[0]!;

    test('another option can start the conversation', async () => {
        const shop = base.npc('Aubury', 3253, 3402, { index: 4, options: ['Talk-to', 'Trade'] });
        const aubury = shop.build().nearbyNpcs[0]!;
        const r = await runOp(shop.series(10), ctx => startTalk(ctx, aubury, /^trade$/i), {
            react: dialogScript([[]]).react,
        });
        expect(r.result).toEqual({ ok: true });
        expect(r.sends[0]).toMatchObject({ optionIndex: 2 });
    });

    test('the NPC leaving view is target-gone', async () => {
        const r = await runOp([duke.tick(0).build(), base.tick(1).build()], ctx => startTalk(ctx, npc));
        expect(r.result).toMatchObject({ ok: false, reason: 'target-gone' });
    });
});

/** The server's side of the clicks: a continue only moves a continue page, so one sent too many does nothing. */
const GO = ['Click here to continue'];
function server(pages: Page[], words: (i: number) => string = i => `page ${i}`) {
    let at = 0;
    const read: number[] = [];
    const show = (w: typeof base, i: number) => {
        const p = pages[Math.min(i, pages.length - 1)] ?? null;
        return w.dialog(p === null ? false : { text: words(i), options: p });
    };
    const react = (a: BotAction): Effect | undefined => {
        if (a.type !== 'clickDialogOption') return undefined;
        const p = pages[at];
        const isContinue = p?.length === 1 && p[0] === GO[0];
        if (!p || (a.ahead && !isContinue)) return undefined;
        read.push(at++);
        const i = at;
        return s => show(world(s), i).build();
    };
    return { read, react, first: show(base, 0).series(3) };
}
/** `states` as a client that keeps the pages a burst passes publishes them. */
const keeping = (states: BotWorldState[]): BotWorldState[] => states.map(s => ({ ...s, dialogPagesKept: true }));
const bursting = async (pages: Page[], choices: RegExp[], words?: (i: number) => string) => {
    const sv = server(pages, words);
    const progress = { answered: 0 };
    const r = await runOp(keeping(sv.first), ctx => converse(ctx, choices, progress, true), { react: sv.react });
    return { ...r, pressed: sv.read };
};
const ahead = (sends: BotAction[]) => sends.filter(a => a.type === 'clickDialogOption' && a.ahead).length;

describe('converse with burst', () => {
    test('a run of continue pages goes in one batch of five clicks', async () => {
        const { result, sends, pressed } = await bursting([GO, GO, GO, GO, GO, GO, GO, null], []);
        expect(result).toEqual({ ok: true, answered: 0 });
        expect(pressed).toEqual([0, 1, 2, 3, 4, 5, 6]);
        expect(sends.filter(a => a.type === 'clickDialogOption')).toHaveLength(2 * PACKETS_A_TICK);
    });
    test('a choice is never pressed ahead: it is read off its page, and continues follow it', async () => {
        const { result, pressed, sends } = await bursting([GO, GO, ['A', 'B'], GO, ['C', 'D'], null], [/^B/, /^C/]);
        expect(result).toEqual({ ok: true, answered: 2 });
        expect(pressed).toEqual([0, 1, 2, 3, 4]);
        const choices = sends.filter(a => a.type === 'clickDialogOption' && a.reason === 'dialog choice');
        expect(choices.map(a => a.type === 'clickDialogOption' && a.ahead)).toEqual([undefined, undefined]);
    });
    test('a choice nobody expected still stops the talk on its page', async () => {
        const { result, pressed } = await bursting([GO, ['A', 'B'], null], []);
        expect(result).toMatchObject({ ok: false, reason: 'unexpected-choice' });
        expect(pressed).toEqual([0]);
    });
    test('a level-up box is clicked alone', async () => {
        const { sends } = await bursting([GO, null], [], () => 'Congratulations, you just advanced an attack level.');
        expect(ahead(sends)).toBe(0);
    });

    test('a continue refused because the dialog has already closed is no failure', async () => {
        // The page the burst is decided on is gone by the time its clicks are sent, and the client refuses them all.
        const states = [base.dialog({ text: 'page 0', options: GO }).build(), base.tick(1).build()];
        const r = await runOp(keeping(states), ctx => converse(ctx, [], { answered: 0 }, true), {
            respond: a => (a.type === 'clickDialogOption' ? refuse() : undefined),
        });
        expect(r.result).toEqual({ ok: true, answered: 0 });
    });

    test('a client that does not keep passed pages is clicked a page at a time', async () => {
        const sv = server([GO, GO, null]);
        const r = await runOp(sv.first, ctx => converse(ctx, [], { answered: 0 }, true), { react: sv.react });
        expect(ahead(r.sends)).toBe(0);
        expect(sv.read).toEqual([0, 1]);
    });

    test('nothing is sent ahead in a fight', async () => {
        const sv = server([GO, GO, null]);
        const fighting = keeping(sv.first).map(s =>
            world(s).player({ inCombat: true }).npcBeside('Jogre', { attacking: true }).build(),
        );
        const r = await runOp(fighting, ctx => converse(ctx, [], { answered: 0 }, true), { react: sv.react });
        expect(ahead(r.sends)).toBe(0);
    });

    test('a menu that comes back as it was within one burst is a new page, not a stuck one', async () => {
        const MENU = ['Ask', 'Leave'];
        let id = 0;
        let at = 0;
        const show = (s: BotWorldState): BotWorldState => {
            const w = world(s)
                .dialog(at >= 2 ? false : { text: 'menu', options: MENU })
                .build();
            return { ...w, dialog: { ...w.dialog, pageId: `p${id}`, isWaiting: false } };
        };
        // Each choice's answer and its continues are read within the tick, which ends on the menu again, or closed.
        const react = (a: BotAction): Effect | undefined => {
            if (a.type !== 'clickDialogOption' || a.ahead) return undefined;
            id++;
            at++;
            return show;
        };
        const progress = { answered: 0 };
        const r = await runOp(keeping([show(base.build())]), ctx => converse(ctx, [/^Ask/, /^Ask/], progress, true), {
            react,
        });
        expect(r.result).toEqual({ ok: true, answered: 2 });
    });
});
