// The level-up box, told apart from a quest dialog. A leaf, for the modules lib/interrupts.ts itself imports.
import type { BotWorldState } from '../../sdk/types';

/** levelup.dbrow: "Congratulations, you just advanced an attack level." (isLevelUp of lib/interrupts.ts is the same.) */
export const levelUpBox = (s: BotWorldState): boolean =>
    /you just advanced an? \w+ level/i.test(
        [s.dialog.text ?? '', ...(s.dialog.allComponents ?? []).map(c => c.text)].join(' '),
    );
