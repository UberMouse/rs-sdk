// How old a published state is, and the waits that depend on it. By default the lite client publishes a tick's state on
// PLAYER_INFO, before it has read the rest of that tick: chat is this tick's, but its own tile, NPCs, ground items,
// inventory, XP and modals are the tick before's. With LITE_PUBLISH=tick-end it publishes the whole tick
// (`BotWorldState.tickEnd`). A wait counted from a send, or from a chat message, is the same either way; one counted
// from any other change seen is a tick longer with `tick-end`, as the change is seen a tick sooner.
import type { BotWorldState } from '../../sdk/types';

/** Ticks what `s` shows (chat aside) trails the server: 0 or 1. */
export const stateLag = (s: BotWorldState): 0 | 1 => (s.tickEnd ? 0 : 1);

/**
 * Ticks to wait, from the state `s` that first shows what a server script did, before a send is taken when the script
 * goes on with `p_delay(n)`. The server reads a tick's packets before it lifts a delay (World.processClientsIn, then
 * processPlayers), so after a change made on tick T the first packets it takes are read on T+n+2, sent on the state of T+n+1.
 * Sooner, the click is dropped with no message.
 */
export const delayTicks = (s: BotWorldState, n: number): number => n + 1 - stateLag(s);
