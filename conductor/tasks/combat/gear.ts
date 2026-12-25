// What the bot fights with: its gear, its combat style, and whether it hits back by itself.
import type { BotWorldState } from '../../../sdk/types';
import { equip } from '../../actions/equip';
import { setAutoRetaliate } from '../../actions/retaliate';
import { log, type Op, send, ticks, wait } from '../../core/op';
import { isUnlockPage } from '../../lib/interrupts';
import { carried, findEquippable, worn } from '../../lib/items';
import { findSkill } from '../../lib/util';
import { standsInWilderness } from '../../lib/wilderness';
import { MAX_XP } from '../../lib/xp';
import { keptDialog } from './dialog';
import {
    type CombatParams,
    type CombatStep,
    type Ctx,
    EQUIP_FAILS,
    RETALIATE_FAILS,
    STYLE_FAILS,
    STYLE_LIST_WAIT_TICKS,
    STYLE_WAIT_TICKS,
    weaponOf,
    WEAR_SWAP_SLACK,
} from './params';

/** The skill the fight trains now: `skill`, or once it is 99 the first of `thenSkills` that is not. */
export function skillNow(s: BotWorldState, p: Pick<CombatParams, 'skill' | 'thenSkills'>): CombatParams['skill'] {
    const maxed = (name: string) => (findSkill(s, name)?.experience ?? 0) >= MAX_XP;
    return maxed(p.skill) ? (p.thenSkills.find(n => !maxed(n)) ?? p.skill) : p.skill;
}

/**
 * The style that trains `skill`, preferring one that trains only it (not a controlled style). Ranged takes Rapid:
 * every style gives the same XP per hit and Rapid shoots a tick faster (a bow's 4 ticks become 3).
 */
export function styleFor(s: BotWorldState, skill: string) {
    const styles = s.combatStyle?.styles.filter(o => o.trainsSkills.includes(skill)) ?? [];
    const single = styles.filter(o => o.trainsSkills.length === 1);
    return (skill === 'Ranged' && single.find(o => /^rapid$/i.test(o.type))) || single[0] || styles[0];
}

export const wearGear: CombatStep = {
    name: 'equip',
    when: ctx => {
        const s = ctx.state();
        const { shield, ammo, wear } = ctx.params;
        const weapon = weaponOf(ctx);
        const pending = (n?: string) => !!n && !worn(s, n) && carried(s, n);
        // Carried ammo is wielded even with some already worn: arrows picked up land in the inventory.
        return pending(weapon) || pending(shield) || wear.some(pending) || (!!ammo && carried(s, ammo));
    },
    *run(ctx) {
        const { shield, ammo, wear } = ctx.params;
        const weapon = weaponOf(ctx);
        const swaps = ctx.counter('wearEquips');
        for (const n of [weapon, shield, ...wear, ammo]) {
            // Fresh state per item: equipping the weapon may have moved the shield's slot.
            const s = ctx.state();
            if (!n || (worn(s, n) && n !== ammo)) continue;
            const item = findEquippable(s, n);
            if (!item) continue;
            const r = yield* equip(ctx, item);
            if (r.ok) {
                // Two items of one slot take each other off: bound the loop (each equip is progress to the watchdog).
                if (wear.includes(n) && swaps.add() > wear.length + WEAR_SWAP_SLACK)
                    return {
                        fail: `\`wear\` items keep replacing each other (${wear.join(', ')}): they share a slot`,
                    };
                continue;
            }
            // An item with no equip option (an unstrung bow) never will: fail now, not after the streak.
            if (r.reason === 'no-option') return { fail: `cannot equip ${n}: ${r.message}` };
            const failed = EQUIP_FAILS.missWith(ctx, `cannot equip ${n}: ${r.message}`);
            if (failed) return failed;
        }
    },
};

export const setStyle: CombatStep = {
    name: 'set-style',
    when: ctx => {
        // A manual cast ignores the combat style.
        if (ctx.params.skill === 'Magic') return false;
        const s = ctx.state();
        const style = styleFor(s, skillNow(s, ctx.params));
        // No style for `skill` (wrong weapon, or a style list not loaded yet) also runs the step.
        return style ? s.combatStyle?.currentStyle !== style.index : !!s.combatStyle;
    },
    *run(ctx) {
        const s = ctx.state();
        const cs = s.combatStyle;
        const style = styleFor(s, skillNow(s, ctx.params));
        if (!style) {
            if (cs?.known && cs.styles.length > 0)
                return {
                    fail: `no combat style trains ${ctx.params.skill} with ${weaponOf(ctx) ?? 'current weapon'}`,
                };
            // The client has not published a real style list yet (login, or lagging the equip step).
            const failed = STYLE_FAILS.missWith(ctx, 'combat style list never loaded');
            if (failed) return failed;
            yield* ticks(STYLE_LIST_WAIT_TICKS);
            return;
        }
        // No op sets the combat style: one send, and the effect is checked on the combat tab below.
        const sent = yield* send({
            type: 'setCombatStyle',
            style: style.index,
            reason: `combat style ${style.name}`,
        });
        const set = sent.success
            ? yield* wait(
                  `combat style ${style.name}`,
                  st => st.combatStyle?.currentStyle === style.index,
                  STYLE_WAIT_TICKS,
              )
            : null;
        if (set?.kind === 'met') {
            yield* log(`combat style ${style.name} (${style.type}) for ${skillNow(s, ctx.params)}`);
        } else {
            return STYLE_FAILS.missWith(ctx, `could not set combat style ${style.name} for ${ctx.params.skill}`);
        }
    },
};

export const setRetaliate: CombatStep = {
    // A Magic run trains by manual casts, and a hit with auto-retaliate on starts a melee swing that takes the
    // next cast's turn. Every other run needs it on, also after a Magic run that was killed before its cleanup.
    name: 'retaliate',
    // For the Wilderness it stays off (playerFightGuard).
    when: ctx => {
        const s = ctx.state();
        if (ctx.params.skill === 'Magic') return s.autoRetaliateEnabled === true;
        return s.autoRetaliateEnabled === false && !ctx.params.wilderness && !standsInWilderness(s);
    },
    *run(ctx) {
        const r = yield* setAutoRetaliate(ctx.params.skill !== 'Magic');
        if (r.ok) RETALIATE_FAILS.clear(ctx);
        else return RETALIATE_FAILS.miss(ctx, r.message);
    },
};

/**
 * Auto-retaliate on again after a Magic run. Not over a dialog `stopOnDialog` keeps, which the click would close:
 * the next combat run turns it on.
 */
export function* restoreRetaliate(ctx: Ctx): Op<void> {
    const s = ctx.state();
    if (ctx.params.skill !== 'Magic' || s.autoRetaliateEnabled !== false || standsInWilderness(s)) return;
    if (ctx.params.stopOnDialog && keptDialog(s, isUnlockPage(s))) {
        yield* log('dialog open, leaving auto retaliate off');
        return;
    }
    const r = yield* setAutoRetaliate(true);
    if (!r.ok) yield* log(r.message);
}
