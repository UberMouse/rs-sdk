// The doors the walker must not send Open to: walker doors (lib/walker-doors.ts) whose script turns this account
// away. The collision pathfinder knows every door as passable, so without these a route runs through one and the walk
// spends its door attempts on a guard's refusal (the King Lathas training ground gate without Biohazard).
import type { BotWorldState } from '../../sdk/types';
import type { Gate } from '../../wiki/world/types';
import { type DoorInfo, gateDoor, unindexedSources } from '../actions/paths';
import { type Account, accountOf, meetsToken } from './account';
import { questProgress } from './quests';
import { isWalkerDoor } from './walker-doors';

/**
 * Whether the state shows the requirement unmet. What it cannot settle (a quest stage past "started", a started
 * quest whose gate may open mid-quest, `other:`, categories, coins) is not, and the door is tried as before.
 */
function unmet(state: BotWorldState, account: Account, token: string): boolean {
    if (account.met?.has(token)) return false;
    const quest = /^quest:([a-z0-9_]+)(>=\d+)?$/.exec(token);
    if (quest) return !account.met?.has(`quest:${quest[1]}`) && questProgress(state, quest[1]!) === 'none';
    return /^(skill|item):/.test(token) && !meetsToken(account, token);
}

/** accountOf, with each skill at the higher of its base and current level: a script may check either. */
function doorAccount(state: BotWorldState, met: Iterable<string>): Account {
    const account = accountOf(state);
    const levels = Object.fromEntries(
        Object.entries(account.levels).map(([name, base]) => [name, Math.max(base, account.current?.[name] ?? base)]),
    );
    return { ...account, levels, met: new Set([...(account.met ?? []), ...met]) };
}

let rows: readonly Gate[] | undefined;
/**
 * The walker-door rows with a requirement that holds from both sides. A row checked from one side (`from`) is left
 * out: walling it would shut the free way out too, so its checked side is tried as before.
 */
function checkedDoors(): readonly Gate[] {
    if (rows) return rows;
    try {
        const { gates, opName } = unindexedSources.load();
        return (rows = gates.filter(g => !g.from && g.requires.length && isWalkerDoor(g, opName)));
    } catch (e) {
        // As unindexedDoors(): a missing or stale index bars nothing, and a later call tries again.
        console.warn(`[barred-doors] not derived: ${e instanceof Error ? e.message : String(e)}`);
        return [];
    }
}

/** The doors to route around for the bot in `state`; `met` is what the caller has checked (WalkOptions.met). */
export function barredDoors(state: BotWorldState, met: Iterable<string> = []): DoorInfo[] {
    const account = doorAccount(state, met);
    return checkedDoors()
        .filter(g => g.requires.every(set => set.some(r => unmet(state, account, r))))
        .map(gateDoor);
}
