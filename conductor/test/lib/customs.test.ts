import { describe, expect, test } from 'bun:test';
import { CUSTOMS_ANSWERS } from '../../lib/customs';
import talk from '../../tasks/talk';
import { type Page, dialogScript } from '../dialog-script';
import { logged, simulate } from '../simulate';
import { world } from '../world';

// The pages of areas/area_karamja/scripts/customs_officer.rs2, for a player before Pirate's Treasure's chest key and past it.
const ASKED: Page = ['Can I journey on this ship?', 'Does Karamja have unusual customs then?'];
const SEARCH: Page = ['Why?', 'Search away, I have nothing to hide.', "You're not putting your hands on my things!"];
const PAY: Page = ['Ok.', "Oh, I'll not bother then."];
const BEFORE: Page[] = [[], ASKED, [], [], SEARCH, [], [], [], PAY, [], null];
const PAST: Page[] = [[], ASKED, [], [], [], [], PAY, [], null];

const officer = world().npcBeside('Customs officer', { options: ['Talk-to'] });
const sail = (pages: Page[], lands = true) =>
    simulate(talk, {
        params: { npc: 'Customs officer', choices: CUSTOMS_ANSWERS, travels: true },
        timeline: officer.series(90, (w, i) =>
            lands && i >= 45 ? w.player({ at: { x: 3032, z: 3217, level: 1 } }) : w,
        ),
        react: dialogScript(pages).react,
    });
const chosen = (r: Awaited<ReturnType<typeof sail>>) => logged(r).filter(l => l.includes('choosing'));

describe("the customs officer's answers", () => {
    test('a player he does not know is searched, pays and sails', async () => {
        const r = await sail(BEFORE);
        expect(r.result.status).toBe('done');
        expect(chosen(r)).toEqual([
            'dialog: choosing "Can I journey on this ship?"',
            'dialog: choosing "Search away, I have nothing to hide."',
            'dialog: choosing "Ok."',
        ]);
    });

    test('a player he knows from the plantation pays and sails', async () => {
        const r = await sail(PAST);
        expect(r.result.status).toBe('done');
        expect(chosen(r)).toEqual(['dialog: choosing "Can I journey on this ship?"', 'dialog: choosing "Ok."']);
    });

    test('rum found in the search ends the talk without a fare: it fails', async () => {
        const r = await sail([[], ASKED, [], SEARCH, [], null], false);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('the dialog closed after 2 of 3 choices');
    });

    test('a menu he has never shown fails with its options', async () => {
        const r = await sail([[], ASKED, [], ['Yes.', 'No.'], null], false);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('the dialog offers "Yes." | "No."');
    });
});
