import { describe, expect, test } from 'bun:test';
import { dialogPageSince, messageCursor } from '../../actions/messages';
import { world } from '../world';

describe('dialog pages since a cursor', () => {
    const start = world().tick(1);
    const cursor = messageCursor(start.build());

    test('a page from before the cursor is not returned', () => {
        const old = start.recentDialog(['Old page']);
        expect(dialogPageSince(old.build(), messageCursor(old.build()))).toBeNull();
    });

    test('level-up pages are skipped, also behind colour tags; the next page is found', () => {
        const s = start
            .tick(2)
            .recentDialog(['@dbl@Congratulations, you just advanced a Woodcutting level.'])
            .recentDialog(['A message box'])
            .build();
        expect(dialogPageSince(s, cursor)).toBe('A message box');
        const only = start.tick(2).recentDialog(['Congratulations, you just advanced a Mining level.']).build();
        expect(dialogPageSince(only, cursor)).toBeNull();
    });
});
