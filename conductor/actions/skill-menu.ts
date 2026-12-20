// The make-menu flow fletch, spin and shape share (closest upstream: sdk/actions.ts fletchLogs @ 4c2069cc0).
// The op owns its skill menu: an open chat-modal menu freezes the player's queues and timers (HP regen
// needs canAccess) until some packet closes it, so it closes a stale one before it starts and the one it
// opened on every path that leaves it open (a bailout, a refused click, a cancel). The dialog guard leaves
// a skill make menu alone (isSkillMenu).
import { resolveSkillDialogProduct, skillDialogProductLabels } from '../../sdk/action-quantity';
import type { ActionResult, BotAction, BotWorldState } from '../../sdk/types';
import { type Op, send, wait } from '../core/op';
import { countItems, findSkill } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { isSkillMenu } from './dismiss';
import { dialogSince, messageCursor, messageSince } from './messages';

/** Ticks a closeModal gets to take the menu away. */
export const MENU_CLOSE_TICKS = 5;

/**
 * A game message since the op began matching `pattern` (with `dialogs`, a dialog page too) ends a wait as
 * failure `reason`, with `message` or else the text.
 */
export type Refusal<R extends string> = { reason: R; pattern: RegExp; dialogs?: boolean; message?: string };

export type SkillMenuSpec<R extends string> = {
    /** The skill whose XP (and base level) the op watches. */
    skill: string;
    /** "<name> menu" labels the wait for the menu, and "No <name> product matched" a missing product. */
    name: string;
    /** The menu its closeModal names: "close <closeName>", waited on as "<closeName> closed". Default "make menu". */
    closeName?: string;
    /** What opens the menu: a send (a refused one is `send-failed`), or an op whose failure ends this one. */
    open: BotAction | (() => Op<Failure<R> | null>);
    menuTicks: number;
    /** Checked in order once the menu wait ends, when no menu is open. */
    refusals: Refusal<R>[];
    /** Checks `refusals` even over an open menu, and ends with no-menu on the wait's timeout. */
    overMenu?: boolean;
    noMenu: string;
    /** The product's menu label; omitted, the first product. */
    product: string | undefined;
    /** A quantity button among the three before the product's own (Make 1); omitted, the product's own. */
    button?: { name: string; pattern: RegExp };
    clickReason: (chosen: string) => string;
    /** The count dialog answered after a Make X click. */
    count?: { value: number; reason: string };
    /** The wait for the first XP after the click, the refusals that end it, and its timeout message. */
    makeLabel: (chosen: string) => string;
    makeTicks: number;
    makeRefusals: Refusal<R>[];
    timeout: string;
    /** After the first XP, waits on XP until `target` of `input` have left the inventory, a level-up, or a stall. */
    batch?: { input: RegExp; target: number; label: string; stallTicks: number };
};

export type SkillMenuResult<R extends string> =
    | { ok: true; xpGained: number; chosen: string; state: BotWorldState }
    | Failure<R | 'no-menu' | 'no-product' | 'send-failed' | 'timeout'>;

/** A product's label without the literal "\n\n\n\n" the client publishes before it. */
const label = (text: string) => text.replaceAll('\\n', '').trim();

/** Closes the open modal and waits (bounded) for the menu to go; the caller checks whether it did. */
function* closeMenu(name: string): Op<ActionResult> {
    const sent = yield* send({ type: 'closeModal', reason: `close ${name}` });
    if (sent.success) yield* wait(`${name} closed`, st => !isSkillMenu(st.dialog), MENU_CLOSE_TICKS);
    return sent;
}

/** Runs `spec`'s make menu from `s`, the state the op already read. */
export function* skillMenu<R extends string>(
    ctx: ActionContext,
    s: BotWorldState,
    spec: SkillMenuSpec<R>,
): Op<SkillMenuResult<R>> {
    const xpOf = (st: BotWorldState) => findSkill(st, spec.skill)?.experience ?? 0;
    const levelOf = (st: BotWorldState) => findSkill(st, spec.skill)?.baseLevel ?? 0;
    const xpBefore = xpOf(s);
    const cursor = messageCursor(s);
    const closeName = spec.closeName ?? 'make menu';
    const refusal = (refusals: Refusal<R>[], st: BotWorldState): Failure<R> | null => {
        for (const r of refusals) {
            const text = messageSince(st, cursor, r.pattern) ?? (r.dialogs ? dialogSince(st, cursor, r.pattern) : null);
            if (text) return { ok: false, reason: r.reason, message: r.message ?? text };
        }
        return null;
    };

    // A menu already open would satisfy the wait below on the send tick, and the click would answer
    // whatever it is for: take it away first.
    if (isSkillMenu(s.dialog)) {
        const closed = yield* closeMenu(closeName);
        if (!closed.success) return { ok: false, reason: 'send-failed', message: closed.message };
        if (isSkillMenu(ctx.state().dialog))
            return { ok: false, reason: 'timeout', message: 'A make menu was already open and would not close' };
    }

    let opened = false;
    let clicked = false;
    try {
        if (typeof spec.open === 'function') {
            const failed = yield* spec.open();
            if (failed) return failed;
        } else {
            const sent = yield* send(spec.open);
            if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };
        }
        opened = true;
        const menu = yield* wait(
            `${spec.name} menu`,
            st => isSkillMenu(st.dialog) || !!refusal(spec.refusals, st),
            spec.menuTicks,
        );
        if (spec.overMenu || !isSkillMenu(menu.state.dialog)) {
            const refused = refusal(spec.refusals, menu.state);
            if (refused) return refused;
        }
        if (spec.overMenu ? menu.kind === 'timeout' : !isSkillMenu(menu.state.dialog))
            return { ok: false, reason: 'no-menu', message: spec.noMenu };

        const options = menu.state.dialog.options;
        const choice = resolveSkillDialogProduct(options, spec.product);
        if (!choice) {
            const available = skillDialogProductLabels(options)
                .map(l => `"${label(l)}"`)
                .join(', ');
            const message = `No ${spec.name} product matched "${spec.product}". Available: ${available}`;
            return { ok: false, reason: 'no-product', message };
        }
        const chosen = label(choice.text);
        // The product's own button is Make 1; its Make X / 5 / 10 sit in the three buttons before it.
        const at = options.indexOf(choice);
        const { button } = spec;
        const pick = button
            ? options.slice(Math.max(0, at - 3), at).find(o => button.pattern.test(label(o.text)))
            : choice;
        if (!pick) return { ok: false, reason: 'no-product', message: `No "${button?.name}" button for "${chosen}"` };
        const click = yield* send({
            type: 'clickDialogOption',
            optionIndex: pick.index,
            reason: spec.clickReason(chosen),
        });
        if (!click.success) return { ok: false, reason: 'send-failed', message: click.message };
        clicked = true;
        if (spec.count) {
            const count = yield* send({ type: 'submitCountDialog', ...spec.count });
            if (!count.success) return { ok: false, reason: 'send-failed', message: count.message };
        }

        const first = yield* wait(
            spec.makeLabel(chosen),
            st => xpOf(st) > xpBefore || !!refusal(spec.makeRefusals, st),
            spec.makeTicks,
        );
        if (xpOf(first.state) <= xpBefore)
            return refusal(spec.makeRefusals, first.state) ?? { ok: false, reason: 'timeout', message: spec.timeout };
        let state = first.state;
        const { batch } = spec;
        if (batch) {
            const held = countItems(s, batch.input);
            const levelBefore = levelOf(s);
            // A level-up opens a dialog that stops the queue: the batch is over, don't wait out the stall.
            while (held - countItems(state, batch.input) < batch.target && levelOf(state) === levelBefore) {
                const seen = xpOf(state);
                const next = yield* wait(batch.label, st => xpOf(st) > seen, batch.stallTicks);
                state = next.state;
                if (next.kind !== 'met') break;
            }
        }
        return { ok: true, xpGained: xpOf(state) - xpBefore, chosen, state };
    } finally {
        // The menu is the op's from the open until the click answers it. Under a cancel this runs in the
        // interpreter's bounded cleanup.
        if (opened && !clicked && isSkillMenu(ctx.state().dialog)) yield* closeMenu(closeName);
    }
}
