// Prints what a set of weapon, gear, boosts and prayers does a tick against each Slayer monster of Chaeldar's list, and
// the fight ticks of Slayer 1 to 99 with it (lib/damage.ts).
//
//   bun conductor/tools/damage.ts [--switch <ticks>] [--miss <share>] [--from <level>] [--by-monster]
import { type Boosts, type GearSet, kill, npc, slayerBlock, CHAELDAR } from '../lib/damage';
import { fail, parseCli } from '../lib/util';

const usage =
    'usage: bun conductor/tools/damage.ts [--switch <ticks>] [--miss <share>] [--from <level>] [--by-monster]';
const { values, positionals } = parseCli(
    {
        switch: { type: 'string', default: '0' },
        miss: { type: 'string', default: '0' },
        from: { type: 'string', default: '1' },
        'by-monster': { type: 'boolean', default: false },
    },
    usage,
);
if (positionals.length) fail(usage, 2);
const losses = { switchTicks: Number(values.switch), missShare: Number(values.miss) };

const bare: Boosts = { attack: 99, strength: 99, ranged: 99, attackPrayer: 100, strengthPrayer: 100 };
/** What the plans flick: Ultimate Strength beside the protection. */
const prayed: Boosts = { ...bare, strengthPrayer: 115 };
/** Super attack and Super strength as the plans drink them: +12 of 19 on average over recorded hellhound fights. */
const potted: Boosts = { ...prayed, attack: 111, strength: 111 };
const reflexes = (b: Boosts): Boosts => ({ ...b, attackPrayer: 115 });
const BOOTS = ['Climbing boots'];
const POWER = [...BOOTS, 'Amulet of power'];
const STRENGTH = [...BOOTS, 'Amulet of strength'];
const slash = { style: 'aggressive', type: 'slash' } as const;
const set = (name: string, weapon: string, worn: string[], boosts: Boosts, more: Partial<GearSet> = {}): GearSet => ({
    name,
    weapon,
    ...slash,
    worn,
    boosts,
    ...more,
});
const LONGSWORD = 'Dragon longsword';
const DAGGER = { special: 'Dragon dagger' };
const RAPID = { style: 'rapid', type: 'ranged' } as const;
const SETS: GearSet[] = [
    set('Longsword, no prayer', LONGSWORD, BOOTS, bare),
    set('Longsword', LONGSWORD, BOOTS, prayed),
    set('Longsword, power amulet', LONGSWORD, POWER, prayed),
    set('Longsword, strength amulet', LONGSWORD, STRENGTH, prayed),
    set('Longsword, Reflexes', LONGSWORD, BOOTS, reflexes(prayed)),
    set('Longsword, potions', LONGSWORD, BOOTS, potted),
    set('Longsword, potions, own special', LONGSWORD, BOOTS, potted, { special: LONGSWORD }),
    set('Longsword, potions, dagger special', LONGSWORD, BOOTS, potted, DAGGER),
    set('Longsword, potions, power amulet', LONGSWORD, POWER, potted),
    set('Longsword, potions, power, Reflexes', LONGSWORD, POWER, reflexes(potted)),
    set('Dagger, potions, special', 'Dragon dagger', BOOTS, potted, { type: 'stab', ...DAGGER }),
    set('Dagger, potions, special, power', 'Dragon dagger', POWER, potted, { type: 'stab', ...DAGGER }),
    set('Rune scimitar, potions', 'Rune scimitar', BOOTS, potted),
    set('Rune scimitar, potions, dagger special', 'Rune scimitar', BOOTS, potted, DAGGER),
    set('Whip, controlled, potions', 'Abyssal whip', BOOTS, potted, { style: 'controlled' }),
    set('Dragon battleaxe, potions', 'Dragon battleaxe', BOOTS, potted),
    set('Dragon mace, potions', 'Dragon mace', BOOTS, potted, { type: 'crush' }),
    set('Granite maul, potions', 'Granite maul', BOOTS, potted, { type: 'crush' }),
    set('Magic shortbow, rune arrows', 'Magic shortbow', ['Rune arrow'], bare, RAPID),
    set('Magic shortbow, adamant arrows', 'Magic shortbow', ['Adamant arrow'], bare, RAPID),
    set('Rune knives', 'Rune knife', [], bare, RAPID),
];

const HEADS = ['hellhound', 'firegiant', 'black_demon', 'slayer_jelly_1', 'babybluedragon', 'slayer_pyrefiend_1'];
console.log(
    `${'set'.padEnd(42)} max  ${HEADS.map(h => h.replace('slayer_', '').slice(0, 10).padStart(10)).join(' ')}   fight 1-99  XP/tick`,
);
for (const s of SETS) {
    const cells = HEADS.map(h => kill(s, npc(h), losses));
    const block = slayerBlock(s, losses, { from: Number(values.from) });
    console.log(
        `${s.name.padEnd(42)} ${String(cells[0]!.max).padStart(3)}  ${cells.map(c => (10 * c.perTick).toFixed(1).padStart(10)).join(' ')}   ${Math.round(block.fight).toString().padStart(9)}  ${block.xpPerTick.toFixed(1)}`,
    );
}
if (values['by-monster']) {
    const { byTask } = slayerBlock(set('today', LONGSWORD, BOOTS, prayed), losses);
    for (const task of CHAELDAR) {
        const row = byTask.get(task.key);
        if (!row) continue;
        console.log(
            `${task.key.padEnd(20)} ${Math.round(row.xp).toString().padStart(8)} XP ${Math.round(row.ticks).toString().padStart(7)} ticks ${row.xpPerTick.toFixed(1)}`,
        );
    }
}
