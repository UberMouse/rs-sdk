// Whether the bot may heal at its own pace, or its Hitpoints belong to the guards.
import type { BotWorldState } from '../../sdk/types';
import { endangered } from './epilogue';
import { recentlyHit } from './interrupts';
import { POISON_MAX_HIT, poisonedAt, poisonOnly } from './poison';
import { nearDeath } from './vitals';

/** Something attacks the bot or just hit it; poison's hits are no fight. */
export const embattled = (s: BotWorldState): boolean => endangered(s) || (recentlyHit(s) && !poisonOnly(s));
/** The most the next poison hit takes; 0 when not poisoned. */
export const poisonHit = (s: BotWorldState): number => (poisonedAt(s) === null ? 0 : POISON_MAX_HIT);
/** Nothing hits the bot, and it can stand what may come before its next bite. */
export const calm = (s: BotWorldState): boolean =>
    !!s.player && !embattled(s) && !nearDeath({ ...s.player, poisonHit: poisonHit(s) });
