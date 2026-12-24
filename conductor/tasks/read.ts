import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { closeModalUntil } from '../actions/modal';
import { interfaceOpen, interfaceTexts, resolveComponent } from '../actions/press';
import { send, wait } from '../core/op';
import { patternParam } from '../lib/spot';
import { defineTask } from '../lib/task';
import { stuckWindowMs } from '../lib/stuck-window';

/** The arrow to the next page (server/content/scripts/general/scripts/book.rs2 `[if_button,book:com_86]`). */
export const NEXT_PAGE = resolveComponent('book:com_86')!;
/** Ticks the book gets to open: its "You prepare to read" box is answered on the way. */
const OPEN_TICKS = 10;
/** Ticks a turned page gets to show, and the clicks in a row that may show none. */
const PAGE_TICKS = 5;
const PAGE_CLICKS = 3;
/** Ticks each of the two closes gets. */
const CLOSE_TICKS = 5;
/** More turns than any book has. */
const MAX_PAGES = 40;
// A read moves nothing the watchdog watches: the whole run is one silent stretch.
const MAX_RUN_TICKS = OPEN_TICKS + (MAX_PAGES + PAGE_CLICKS) * PAGE_TICKS + CLOSE_TICKS + 1;
const STEP_TIMEOUT_MS = stuckWindowMs(MAX_RUN_TICKS);

const Params = z.object({
    item: patternParam('The book in the inventory, by name (`^Diary$`).'),
    lastPage: patternParam(
        "Text of the page to read on to, matched against the book's lines joined by single spaces: a book that starts a quest does so on its last page.",
    ),
});

const bookOpen = (s: BotWorldState) => interfaceOpen(s, NEXT_PAGE.interfaceId);
const pageOf = (s: BotWorldState) => (bookOpen(s) ? [...interfaceTexts(s).values()].join(' ') : '');

export default defineTask({
    name: 'read',
    description:
        'Reads a book in the inventory from its first page to the one showing `lastPage`, then closes it. For a book ' +
        'whose last page the game waits for. Fails when the page never shows. Needs the lite client: the browser ' +
        'client publishes no page text.',
    rules: ['The item must offer Read.'],
    spots: [
        'Herbi Flax\'s diary (Serum 207, wiki/skills/herblore.md): {"item":"^Diary$","lastPage":"Index of Solution"}.',
    ],
    params: Params,
    silent: [MAX_RUN_TICKS],
    stepTimeoutMs: STEP_TIMEOUT_MS,
    // The book is an interface this task opens and closes itself.
    allow: ['interface'],
    preflight(ctx) {
        const item = new RegExp(ctx.params.item, 'i');
        const book = ctx.state().inventory.find(i => item.test(i.name));
        if (!book) return `no /${ctx.params.item}/i in inventory`;
        return book.optionsWithIndex.some(o => /^read$/i.test(o.text)) ? null : `${book.name} has no Read option`;
    },
    steps: [
        {
            name: 'read',
            when: () => true,
            *run(ctx) {
                const item = new RegExp(ctx.params.item, 'i');
                const last = new RegExp(ctx.params.lastPage, 'i');
                try {
                    if (!bookOpen(ctx.state())) {
                        const book = ctx.state().inventory.find(i => item.test(i.name));
                        const read = book?.optionsWithIndex.find(o => /^read$/i.test(o.text));
                        if (!book || !read) return { fail: `no /${ctx.params.item}/i to read` };
                        const sent = yield* send({
                            type: 'useInventoryItem',
                            slot: book.slot,
                            optionIndex: read.opIndex,
                            reason: `read ${book.name}`,
                        });
                        if (!sent.success) return { fail: sent.message };
                        const w = yield* wait(`${book.name} open`, s => pageOf(s) !== '', OPEN_TICKS);
                        if (w.kind === 'timeout')
                            return {
                                fail: bookOpen(w.state) ? 'the book shows no text' : `${book.name} did not open`,
                            };
                    }
                    let unturned = 0;
                    for (let turns = 0; turns < MAX_PAGES;) {
                        const page = pageOf(ctx.state());
                        if (last.test(page)) return { done: `read to its last page (${turns} turns)` };
                        if (!page) return { fail: 'the book closed before its last page' };
                        const sent = yield* send({
                            type: 'clickComponent',
                            componentId: NEXT_PAGE.componentId,
                            reason: 'next page',
                        });
                        if (!sent.success) return { fail: sent.message };
                        const w = yield* wait('the next page', s => pageOf(s) !== page, PAGE_TICKS);
                        if (w.kind !== 'timeout') {
                            turns += 1;
                            unturned = 0;
                        } else if (++unturned >= PAGE_CLICKS)
                            return { fail: `no page after ${turns} turns shows /${ctx.params.lastPage}/i` };
                    }
                    return { fail: `${MAX_PAGES} turns without /${ctx.params.lastPage}/i` };
                } finally {
                    if (bookOpen(ctx.state())) yield* closeModalUntil(ctx, 'book', s => !bookOpen(s), CLOSE_TICKS);
                }
            },
        },
    ],
});
