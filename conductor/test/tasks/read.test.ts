import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import read, { NEXT_PAGE } from '../../tasks/read';
import { simulate } from '../simulate';
import { world } from '../world';

const base = world()
    .player({ hp: 10 })
    .inv('Diary', 1, { id: 3395, options: [{ text: 'Read', opIndex: 1 }] });
const params = { item: '^Diary$', lastPage: 'Index of Solution' };

/** The book opens a tick after Read, turns a page a tick after a click (none past the last), and closes at once. */
function book(pages: string[], opts: { opens?: boolean } = {}) {
    let page = -1;
    let shownAt = 0;
    let started = false;
    const shown: Effect = s => {
        if (page < 0 || s.tick < shownAt) return { ...s };
        const open = world(s).modal(NEXT_PAGE.interfaceId).build();
        const text = `    #900 type=4 btn=0 text=${JSON.stringify(pages[page])}`;
        return { ...open, interface: { ...open.interface, debugInfo: [text] } };
    };
    return (action: BotAction, state: BotWorldState): Effect | undefined => {
        if (action.type === 'useInventoryItem' && opts.opens !== false) page = 0;
        else if (action.type === 'clickComponent' && action.componentId === NEXT_PAGE.componentId)
            page = Math.min(page + 1, pages.length - 1);
        else if (action.type === 'closeModal') page = -1;
        else return undefined;
        shownAt = state.tick + 1;
        if (started) return undefined;
        started = true;
        return shown;
    };
}
const run = (pages: string[], opts?: { opens?: boolean }) =>
    simulate(read, { params, timeline: base.series(1), react: book(pages, opts) });

describe('read', () => {
    test('turns to the last page and closes the book', async () => {
        const r = await run(['Page 11', 'Page 12', 'Page 25 Index of Solution']);
        expect(r.result.reason).toBe('read: read to its last page (2 turns)');
        expect(r.sends).toEqual(['read Diary', 'next page', 'next page', 'close book']);
    });

    test('fails when the last page never shows, and closes the book', async () => {
        const r = await run(['Page 11', 'Page 12']);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('no page after 1 turns shows');
        expect(r.sends.at(-1)).toBe('close book');
    });

    test('fails when the book does not open, and is refused without one', async () => {
        const r = await run(['x'], { opens: false });
        expect(r.result.reason).toContain('Diary did not open');
        const none = await simulate(read, { params, timeline: world().player({ hp: 10 }).series(1) });
        expect(none.result.reason).toContain('no /^Diary$/i in inventory');
    });
});
