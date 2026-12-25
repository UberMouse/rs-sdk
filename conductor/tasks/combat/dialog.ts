// `stopOnDialog`: the dialog a fight opens is left for the plan's next phase; a level-up in front of it is clicked away.
import type { BotWorldState } from '../../../sdk/types';
import { prayerActive, prayerIndex } from '../../actions/prayer';
import { send, ticks, wait } from '../../core/op';
import { isLevelUp, isUnlockPage } from '../../lib/interrupts';
import { type CombatStep, LEVEL_UP_FAILS, LEVEL_UP_WAIT_TICKS } from './params';

const notContinue = (x: string) => x !== '' && !/^click here to continue$/i.test(x.trim());
/**
 * A dialog's text for a log or a reason: what the NPC says, or the choices on offer. The "Click here to
 * continue" button label is dropped: the speaker and the line sit in `allComponents` beside it.
 */
export const dialogText = (s: BotWorldState) => {
    const choices = s.dialog.options.map(o => o.text).filter(notContinue);
    const shown = choices.length > 0 ? choices : (s.dialog.allComponents ?? []).map(c => c.text);
    const parts = [...new Set([s.dialog.text ?? '', ...shown].filter(notContinue))];
    return (parts.length > 0 ? parts.join(' | ') : s.dialog.options.map(o => o.text).join(' | ')).slice(0, 80);
};
/** What the dialog shows, to tell that a click moved it to another page. */
export const dialogPage = (s: BotWorldState) =>
    JSON.stringify([
        s.dialog.pageId,
        s.dialog.text,
        s.dialog.options.map(o => o.text),
        s.dialog.allComponents?.map(c => c.text),
    ]);
/**
 * A dialog `stopOnDialog` leaves for the next phase: open, and neither a level-up box nor (`unlock`) the unlock page
 * after one's click. The step passes whether it is within UNLOCK_PAGE_TICKS of its click; the engine's hook has no
 * click memory and takes any unlock-looking page as one, the safe side (an eat may then close it).
 */
export const keptDialog = (s: BotWorldState, unlock: boolean) => s.dialog.isOpen && !isLevelUp(s) && !unlock;
/** How long after a level-up click an unlock page still counts as part of it. */
export const UNLOCK_PAGE_TICKS = LEVEL_UP_WAIT_TICKS + 2;

export const dialogOpen: CombatStep = {
    name: 'dialog-open',
    when: ctx => ctx.params.stopOnDialog && ctx.state().dialog.isOpen,
    *run(ctx) {
        const s = ctx.state();
        // A level-up lands mid-fight like any other fight's; it is not what the plan waits for. Nor is
        // the unlock page that follows its click.
        const clicked = ctx.memory.levelUpClickedAtTick;
        const unlock = clicked !== null && s.tick - clicked <= UNLOCK_PAGE_TICKS && isUnlockPage(s);
        if (keptDialog(s, unlock)) {
            if (!ctx.memory.fought) return { fail: `dialog open before any fight: ${dialogText(s)}` };
            const left = ctx.memory.prayersTurnedOn.filter(n => prayerActive(s, prayerIndex(n) ?? -1));
            return {
                done: `dialog opened: ${dialogText(s)}${left.length ? `; prayers still on: ${left.join(', ')}` : ''}`,
                code: 'dialog',
            };
        }
        // One page at a time, not `dismiss`: the last hit's level-up can sit in front of the quest
        // dialog, and clicking on past its pages would answer or skip the very dialog left open.
        const page = dialogPage(s);
        const sent = yield* send({
            type: 'clickDialogOption',
            optionIndex: s.dialog.options[0]?.index ?? 0,
            reason: 'continue level-up dialog',
        });
        // A click the client rejects usually met a dialog that had just closed under a stale state: look again.
        const moved = sent.success
            ? yield* wait('level-up page', st => !st.dialog.isOpen || dialogPage(st) !== page, LEVEL_UP_WAIT_TICKS)
            : null;
        if (moved?.kind === 'met') {
            ctx.memory.levelUpClickedAtTick = s.tick;
            LEVEL_UP_FAILS.clear(ctx);
            return;
        }
        const failed = LEVEL_UP_FAILS.missWith(
            ctx,
            `level-up dialog would not clear${sent.success ? '' : `: ${sent.message}`}`,
        );
        if (failed) return failed;
        yield* ticks(1);
    },
};
