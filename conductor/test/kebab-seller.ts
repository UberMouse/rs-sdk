// The Kebab seller as the engine runs him, for unit tests: each click packet is read in the order sent and moves the
// conversation at once; the bot sees the result from the next tick.
import type { ActionResult, BotAction, BotWorldState, DialogState } from '../../sdk/types';
import type { Effect } from '../core/drivers/timeline';
import { YES_COMPONENT } from '../actions/kebab';
import { world } from './world';

/** The seller's spawn; the bot of `shopWorld` stands beside him. */
export const AT = { x: 3273, z: 3180 };

export const shopWorld = (coins: number, extra: { slots?: number; kebabs?: number } = {}) => {
    let w = world()
        .player({ at: { x: 3272, z: 3180 } })
        .npc('Kebab seller', AT.x, AT.z, { index: 7, options: ['Talk-to'] });
    if (coins > 0) w = w.inv('Coins', coins);
    w = w.inv('Kebab', extra.kebabs ?? 0, { id: 1971 }).inv('Logs', extra.slots ?? 0);
    return w.build();
};

/** A dialog page's lines as the client publishes them. */
const text = (lines: string[]) => lines.map((t, i) => ({ id: 4880 + i, type: 4, buttonType: 0, option: '', text: t }));

type Page = 'closed' | 'offer' | 'choice' | 'player';

export interface SellerOptions {
    /** The "Yes please." component (2472 during Family Crest). */
    yesComponent?: number;
    /** The client of an older lite runner: no continue ahead, one continue a tick. */
    oldClient?: boolean;
    /** Never answers a Talk-to. */
    deaf?: boolean;
    /** Sends (1-based, counted over the run) the server never reads. */
    lost?: (n: number) => boolean;
}

export function kebabSeller(opts: SellerOptions = {}) {
    const yes = opts.yesComponent ?? YES_COMPONENT;
    let page: Page = 'closed';
    let bought = 0;
    let installed = false;
    let sends = 0;
    /** An old client has sent a continue and seen no new page since. */
    let latched = false;

    const dialog = (): DialogState => {
        if (page === 'closed') return { isOpen: false, options: [], isWaiting: false };
        const go = [{ index: 1, text: 'Click here to continue', componentId: 4886, buttonType: 6 }];
        if (page === 'offer')
            return {
                isOpen: true,
                options: go,
                isWaiting: false,
                allComponents: text(['Kebab seller', 'Would you like to buy a nice kebab? Only one gold.']),
            };
        if (page === 'player')
            return { isOpen: true, options: go, isWaiting: false, allComponents: text(['Yes please.']) };
        return {
            isOpen: true,
            isWaiting: false,
            options: [
                { index: 1, text: "I think I'll give it a miss.", componentId: yes - 1, buttonType: 1 },
                { index: 2, text: 'Yes please.', componentId: yes, buttonType: 1 },
            ],
            allComponents: text(['Select an Option']),
        };
    };

    const render: Effect = (s: BotWorldState) => {
        latched = false;
        const inventory = s.inventory.slice();
        for (let i = 0; i < bought; i++) {
            const at = inventory.findIndex(x => x.name === 'Coins');
            const coins = inventory[at];
            if (!coins) break;
            if (coins.count > 1) inventory[at] = { ...coins, count: coins.count - 1 };
            else inventory.splice(at, 1);
            const used = new Set(inventory.map(x => x.slot));
            let slot = 0;
            while (used.has(slot)) slot++;
            inventory.push({
                slot,
                id: 1971,
                name: 'Kebab',
                count: 1,
                optionsWithIndex: [{ text: 'Eat', opIndex: 1 }],
            });
        }
        return { ...s, inventory, dialog: dialog() };
    };

    const read = (a: BotAction): void => {
        if (a.type === 'interactNpc') page = opts.deaf ? 'closed' : 'offer';
        else if (a.type === 'clickDialogOption' && a.optionIndex === 0) {
            if (page === 'offer') page = 'choice';
            else if (page === 'player') {
                page = 'closed';
                bought++;
            }
        } else if (a.type === 'clickComponent' && a.componentId === yes && page === 'choice') page = 'player';
        else if (a.type === 'clickDialogOption' && a.optionIndex === 2 && page === 'choice') page = 'player';
    };

    return {
        /** A client refusal, before the send reaches the server. */
        respond: (a: BotAction): ActionResult | undefined => {
            if (!opts.oldClient || a.type !== 'clickDialogOption' || a.optionIndex !== 0) return undefined;
            if (latched) return { success: false, message: 'Failed to click dialog option' };
            latched = true;
            return undefined;
        },
        react: (a: BotAction, state: BotWorldState): Effect | undefined => {
            sends++;
            if (!opts.lost?.(sends)) read(a);
            if (installed || state.tick < 0) return undefined;
            installed = true;
            return render;
        },
        bought: () => bought,
    };
}
