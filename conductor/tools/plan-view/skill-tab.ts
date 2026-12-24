// The skills tab, laid out like the game's.
import { xpForLevel } from '../../lib/xp';
import { h } from './dom';
import type { BotSnapshot } from './model';
import { num } from './words';

type Skill = BotSnapshot['skills'][number];
const TOTAL = 'Total level';
/**
 * The skills tab's grid, row by row, as the game lays it out: its icon sheet's rows are the
 * tab's columns. Skills it doesn't name follow the total.
 */
const SKILL_TAB = [
    ['Attack', 'Hitpoints', 'Mining'],
    ['Strength', 'Agility', 'Smithing'],
    ['Defence', 'Herblore', 'Fishing'],
    ['Ranged', 'Thieving', 'Cooking'],
    ['Prayer', 'Crafting', 'Firemaking'],
    ['Magic', 'Fletching', 'Woodcutting'],
    ['Runecraft', 'Slayer', TOTAL],
];
const ICON = 25;
/** A skill's icon: its sheet (staticons or staticons2) and pixel offset. */
function skillIcon(name: string): { sheet: 1 | 2; x: number; y: number } | null {
    if (name === 'Runecraft') return { sheet: 2, x: 0, y: 0 };
    if (name === 'Slayer') return { sheet: 2, x: ICON, y: 0 };
    for (const [row, names] of SKILL_TAB.slice(0, 6).entries()) {
        const col = names.indexOf(name);
        if (col >= 0) return { sheet: 1, x: row * ICON, y: col * ICON };
    }
    return null;
}

function skillTip(k: Skill): string {
    const lines = [`${k.name}`, `XP: ${num(k.xp)}`];
    if (k.baseLevel < 99) {
        const next = xpForLevel(k.baseLevel + 1);
        lines.push(`Next level at: ${num(next)}`, `Remaining XP: ${num(Math.max(0, next - k.xp))}`);
    }
    return lines.join('\n');
}

function skillCell(k: Skill): HTMLElement {
    const icon = skillIcon(k.name);
    return h(
        'div',
        { class: 'sk', 'data-tip': skillTip(k), 'aria-label': `${k.name} level ${k.level} of ${k.baseLevel}` },
        h('i', {
            class: `sk-icon${icon?.sheet === 2 ? ' s2' : ''}`,
            style: icon ? `background-position:-${icon.x}px -${icon.y}px` : null,
            'aria-hidden': true,
        }),
        h(
            'span',
            { class: 'sk-lv', 'aria-hidden': true },
            h('b', { class: 'cur' }, k.level),
            h('b', { class: 'slash' }, '/'),
            h('b', { class: 'base' }, k.baseLevel),
        ),
    );
}

/** The bot's skills laid out like the game's skills tab. */
export function skillTab(skills: Skill[]): HTMLElement {
    const byName = new Map(skills.map(k => [k.name, k]));
    const placed = new Set(SKILL_TAB.flat());
    const total = h(
        'div',
        {
            class: 'sk sk-total',
            'data-tip': `${TOTAL}\nTotal XP: ${num(skills.reduce((n, k) => n + k.xp, 0))}`,
        },
        h('span', {}, `${TOTAL}:`),
        h(
            'span',
            {},
            skills.reduce((n, k) => n + k.baseLevel, 0),
        ),
    );
    const cell = (name: string) => {
        if (name === TOTAL) return total;
        const k = byName.get(name);
        return k ? skillCell(k) : h('div', { class: 'sk sk-none' });
    };
    return h(
        'div',
        { class: 'rs-panel skill-tab' },
        SKILL_TAB.flat().map(cell),
        skills.filter(k => !placed.has(k.name)).map(skillCell),
    );
}
