// Which slots of a save hold less than the account owns: `bun conductor/tools/worn-check.ts <npc config> <save.sav>...`
// prints, for each save, what is worn and the better piece in the pack or the bank against that npc (lib/intents.ts `wornAt`,
// and `armourAt` for the slots that only defend).
import { readFileSync } from 'node:fs';
import type { Slot } from '../lib/combat-data';
import { armourAt, toWear, wornAt } from '../lib/intents';
import type { PlanView } from '../lib/plan';
import { gameItems } from '../lib/item-props';
import { viewOfSave } from './lib/save-view';

const DEFENDS: readonly Slot[] = ['head', 'body', 'legs', 'shield'];
const HELPS: readonly Slot[] = ['cape', 'neck', 'hands', 'feet'];

/** Each slot with a better piece owned than the one worn. */
export function underdressed(v: PlanView, npc: string): { slot: Slot; worn: string | undefined; better: string }[] {
    const intents = [...DEFENDS.map(s => armourAt(s, npc)), ...HELPS.map(s => wornAt(s, npc))];
    return intents.flatMap(intent => {
        const better = toWear(intent, v);
        const slot = intent.where!.slot!;
        const worn = gameItems().find(i => i.slot === slot && v.worn(i.name) > 0)?.name;
        return better === undefined ? [] : [{ slot, worn, better }];
    });
}

if (import.meta.main) {
    const [npc, ...files] = process.argv.slice(2);
    if (!npc || !files.length) throw new Error('usage: worn-check.ts <npc config> <save.sav>...');
    for (const file of files)
        for (const { slot, worn, better } of underdressed(viewOfSave(readFileSync(file)), npc))
            console.log(`${file}: ${slot}: ${worn ?? 'nothing'} worn, ${better} owned`);
}
