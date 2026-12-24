// A save (tools/lib/save-file.ts) as the world state and plan view a route's predicates read, so a leg's `until`, `requires`
// and preps can be asked of a save file with no server: what `load.ts <save> --check` of the route would say, bank known.
import type { BotWorldState, InventoryItem, SkillState } from '../../../sdk/types';
import { bankName } from '../../lib/items';
import { configId, configName, objInfo } from '../../lib/packs';
import type { PlanView } from '../../lib/plan';
import { type QuestProgress, QUESTS } from '../../lib/quests';
import { routeView } from '../../lib/route-view';
import { decodeSave, type SaveItem, saveProgress } from './save-file';

/** The tab colours lib/quests.ts colourProgress reads. */
const COLOUR: Record<QuestProgress, number> = { none: 0xf80000, started: 0xf8f800, done: 0x00f800 };

const displayName = (i: SaveItem): string => objInfo(configName('obj', i.id) ?? '')?.name ?? i.name;

/** With the pack options each obj's config gives: an unstrung bow is told from the strung one by them. */
const inventoryOf = (list: SaveItem[]): InventoryItem[] =>
    list.map((i, slot) => ({
        slot,
        id: i.id,
        name: displayName(i),
        count: i.count,
        optionsWithIndex: objInfo(configName('obj', i.id) ?? '')?.options ?? [],
    }));

/** Each display name's total over the lists given, as the bank memory keys them. */
export function itemTotals(...lists: SaveItem[][]): Map<string, number> {
    const out = new Map<string, number>();
    for (const i of lists.flat()) {
        const name = bankName({ id: i.id, name: displayName(i) });
        out.set(name, (out.get(name) ?? 0) + i.count);
    }
    return out;
}

/** A quest's stage in a save's varps, and what the quest tab would show of it. */
export function questStage(varps: Record<number, number>, id: string): { stage: number; progress: QuestProgress } {
    const { varp, complete } = QUESTS[id]!;
    const stage = varps[configId('varp', varp) ?? -1] ?? 0;
    return { stage, progress: stage >= complete ? 'done' : stage > 0 ? 'started' : 'none' };
}

/**
 * The state a client would show standing where the save stands: position, skills, pack, worn gear and quest tab.
 * Nothing nearby, no messages. A quest whose progress is in no plain varp shows as not started.
 */
export function stateOfSave(bytes: Uint8Array): { state: BotWorldState; bank: ReadonlyMap<string, number> } {
    const s = decodeSave(bytes);
    const { xp } = saveProgress(bytes);
    const skills: SkillState[] = Object.keys(xp).map(name => {
        const level = s.levels[name] ?? 1;
        return { name, level, baseLevel: level, experience: xp[name]! };
    });
    const hp = s.levels.Hitpoints ?? 10;
    const state = {
        tick: 0,
        inGame: true,
        player: {
            worldX: s.position.x,
            worldZ: s.position.z,
            level: s.position.level,
            hp,
            maxHp: hp,
            combatLevel: 0,
        },
        skills,
        inventory: inventoryOf(s.inventory),
        equipment: inventoryOf(s.worn),
        nearbyNpcs: [],
        nearbyPlayers: [],
        nearbyLocs: [],
        groundItems: [],
        gameMessages: [],
        recentDialogs: [],
        dialog: { isOpen: false },
        combatEvents: [],
        questTab: Object.keys(QUESTS).map(id => ({
            name: QUESTS[id]!.name,
            colour: COLOUR[questStage(s.varps, id).progress],
        })),
    } as unknown as BotWorldState;
    return { state, bank: itemTotals(s.bank) };
}

/** The save as a route's predicates see it between legs, its bank known. */
export function viewOfSave(bytes: Uint8Array): PlanView {
    const { state, bank } = stateOfSave(bytes);
    return routeView(state, bank);
}
