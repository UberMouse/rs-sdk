// The bot beside the 3D view: where it stands, its hitpoints, and the game's inventory, worn equipment and skills tabs.
import { q } from './api';
import { $, type Child, add, h } from './dom';
import type { HeldItem, BotSnapshot } from './model';
import { skillTab } from './skill-tab';
import { bot, live, viewing, botSnap } from './state';
import { num, type Status, badge } from './words';

/** Fills the panel beside the 3D view in place, keeping where the viewer scrolled it to. */
export function renderBot() {
    const panel = $('bot-panel');
    const scroll = panel.scrollTop;
    panel.replaceChildren();
    add(panel, botPanel());
    panel.scrollTop = scroll;
}

function botPanel(): Child[] {
    const b = botSnap;
    const watching = viewing === live;
    const title = h('h2', {}, `Bot${bot ? ` · ${bot}` : ''}`);
    if (!b) return [title, h('p', { class: 'muted' }, 'connecting…')];
    const stMap: Record<BotSnapshot['status'], Status> = {
        live: 'running',
        stale: 'stuck',
        connecting: 'killed',
        offline: 'error',
    };
    const label = { live: 'live', stale: 'stale', connecting: 'connecting', offline: 'offline' }[b.status];
    const p = b.player;
    return [
        title,
        h('div', {}, badge(stMap[b.status], label), b.message ? h('span', { class: 'muted' }, ` ${b.message}`) : null),
        !watching ? h('div', { class: 'sub-h' }, 'Now, not at the time of the plan shown.') : null,
        p
            ? h(
                  'div',
                  {},
                  h(
                      'div',
                      { class: 'kv' },
                      h(
                          'span',
                          {},
                          'at ',
                          h('b', { class: 'mono' }, `${p.x}, ${p.z}${p.plane ? ` (plane ${p.plane})` : ''}`),
                      ),
                      h('span', {}, 'combat ', h('b', {}, p.combatLevel)),
                      p.inCombat ? h('span', {}, h('b', {}, '⚔ in combat')) : null,
                  ),
                  h('div', { class: 'sub-h' }, `HP ${p.hp} / ${p.maxHp}`),
                  h(
                      'div',
                      {
                          class: 'hp',
                          role: 'meter',
                          'aria-valuenow': p.hp,
                          'aria-valuemax': p.maxHp,
                          'aria-valuemin': 0,
                      },
                      h('span', { style: `width:${p.maxHp ? Math.round((100 * p.hp) / p.maxHp) : 0}%` }),
                  ),
              )
            : null,
        sideTabs(b),
    ];
}

// ---- side tabs: the game's inventory, worn equipment and skills tabs ----

type SideTab = 'skills' | 'inventory' | 'equipment';
const SIDE_TABS: { tab: SideTab; label: string; icon: number }[] = [
    { tab: 'skills', label: 'Skills', icon: 1 },
    { tab: 'inventory', label: 'Inventory', icon: 3 },
    { tab: 'equipment', label: 'Worn equipment', icon: 4 },
];
const SIDE_TAB_KEY = 'plan-view.side-tab';
let sideTab: SideTab = (() => {
    const saved = localStorage.getItem(SIDE_TAB_KEY);
    return SIDE_TABS.some(t => t.tab === saved) ? (saved as SideTab) : 'inventory';
})();
function setSideTab(tab: SideTab) {
    sideTab = tab;
    localStorage.setItem(SIDE_TAB_KEY, tab);
    renderBot();
}

function sideTabs(b: BotSnapshot): Child[] {
    const caption = {
        skills: 'Skills',
        inventory: `Inventory (${b.slots - b.inventory.length} free)`,
        equipment: 'Worn equipment',
    }[sideTab];
    return [
        h(
            'div',
            { class: 'side-tabs', role: 'tablist', 'aria-label': 'Bot tabs' },
            SIDE_TABS.map(t =>
                h(
                    'button',
                    {
                        type: 'button',
                        role: 'tab',
                        class: `side-tab${t.tab === sideTab ? ' on' : ''}`,
                        'aria-selected': String(t.tab === sideTab),
                        'aria-label': t.label,
                        title: t.label,
                        onclick: () => setSideTab(t.tab),
                    },
                    h('i', { style: `background-position:-${t.icon * 30}px 0`, 'aria-hidden': true }),
                ),
            ),
        ),
        h('div', { class: 'sub-h' }, caption),
        sideTab === 'skills'
            ? b.skills.length
                ? skillTab(b.skills)
                : h('p', { class: 'muted' }, 'No skills reported.')
            : sideTab === 'inventory'
              ? inventoryTab(b)
              : equipmentTab(b.equipment),
    ];
}

/**
 * The stack size an icon is drawn for: items like coins and arrows change model with their stack,
 * at these counts. Bucketing keeps a stack that changes every tick from asking for a new icon.
 */
const ICON_COUNTS = [10_000, 1_000, 250, 100, 25, 5, 4, 3, 2];
const iconCount = (n: number) => ICON_COUNTS.find(c => n >= c) ?? 1;

/** A stack's count as the game prints it: yellow, then white thousands, then green millions. */
function stackLabel(n: number): HTMLElement {
    if (n < 100_000) return h('span', { class: 'stack' }, n);
    if (n < 10_000_000) return h('span', { class: 'stack k' }, `${Math.floor(n / 1000)}K`);
    return h('span', { class: 'stack m' }, `${Math.floor(n / 1_000_000)}M`);
}

function itemIcon(i: HeldItem): Child[] {
    const src = `/api/item-icon?${q({ bot: bot ?? '', id: String(i.id), count: String(iconCount(i.count)) })}`;
    return [
        h('img', {
            src,
            alt: i.name,
            width: 32,
            height: 32,
            draggable: 'false',
            // No icon (the engine is down, or serves none): the item's name stands in.
            onerror: (ev: Event) => (ev.target as Element).replaceWith(h('span', { class: 'item-name' }, i.name)),
        }),
        i.count > 1 ? stackLabel(i.count) : null,
    ];
}

const itemTip = (i: HeldItem) => (i.count > 1 ? `${i.name}\n${num(i.count)}` : i.name);

function inventoryTab(b: BotSnapshot): HTMLElement {
    const bySlot = new Map(b.inventory.map(i => [i.slot, i]));
    return h(
        'div',
        { class: 'rs-panel inv-tab' },
        Array.from({ length: b.slots }, (_, slot) => {
            const i = bySlot.get(slot);
            return i
                ? h('div', { class: 'inv-slot', 'data-tip': itemTip(i) }, itemIcon(i))
                : h('div', { class: 'inv-slot' });
        }),
    );
}

/** Wear positions as the worn equipment tab lays them out, and each slot's empty-slot icon. */
const WORN: Record<number, { area: string; icon: number }> = {
    0: { area: 'head', icon: 0 },
    1: { area: 'cape', icon: 1 },
    2: { area: 'neck', icon: 2 },
    3: { area: 'weapon', icon: 3 },
    4: { area: 'body', icon: 5 },
    5: { area: 'shield', icon: 6 },
    7: { area: 'legs', icon: 7 },
    9: { area: 'hands', icon: 8 },
    10: { area: 'feet', icon: 9 },
    12: { area: 'ring', icon: 4 },
    13: { area: 'ammo', icon: 10 },
};
const WORN_ICON = 32;

function equipmentTab(equipment: HeldItem[]): HTMLElement {
    const bySlot = new Map(equipment.map(i => [i.slot, i]));
    const other = equipment.filter(i => !WORN[i.slot]);
    return h(
        'div',
        { class: 'rs-panel worn-tab' },
        h(
            'div',
            { class: 'worn' },
            Object.entries(WORN).map(([slot, { area, icon }]) => {
                const i = bySlot.get(Number(slot));
                return h(
                    'div',
                    { class: 'worn-slot', style: `grid-area:${area}`, 'data-tip': i ? itemTip(i) : null },
                    i
                        ? itemIcon(i)
                        : h('i', {
                              class: 'worn-empty',
                              style: `background-position:-${(icon % 4) * WORN_ICON}px -${Math.floor(icon / 4) * WORN_ICON}px`,
                              'aria-label': `${area}: empty`,
                          }),
                );
            }),
        ),
        other.length ? h('div', { class: 'item-name' }, other.map(i => i.name).join(', ')) : null,
    );
}
