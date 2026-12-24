// A fresh account from Lumbridge to Aemad's counter in East Ardougne, by the two ships (60 coins, pickpocketed from Men).
import { CUSTOMS_ANSWERS } from '@conductor/lib/customs';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import interact from '@conductor/tasks/interact';
import talk from '@conductor/tasks/talk';
import thieving from '@conductor/tasks/thieving';
import travel from '@conductor/tasks/travel';

const AEMAD = { x: 2614, z: 3293 };
const x = (v: PlanView) => v.state.player!.worldX;
const z = (v: PlanView) => v.state.player!.worldZ;
const deck = (v: PlanView) => v.floor === 1;
const karamja = (v: PlanView) => x(v) >= 2740 && x(v) <= 2975 && z(v) < 3250;
const ardougne = (v: PlanView) => x(v) < 2740;
const mainland = (v: PlanView) => x(v) > 2975;
const cross = (cx: number, cz: number) => ({
    target: 'loc' as const,
    name: '^Gangplank$',
    option: 'Cross',
    tile: { x: cx, z: cz, level: 1 },
});

export default definePlan({
    name: 'scout-to-aemad',
    description: 'A fresh account to Aemad in East Ardougne by ship',
    until: v => v.floor === 0 && Math.abs(x(v) - AEMAD.x) <= 3 && Math.abs(z(v) - AEMAD.z) <= 3,
    phases: [
        phase(interact, cross(2956, 3144), { name: 'off-musa', when: v => deck(v) && x(v) > 2900 && x(v) < 2975 }),
        phase(interact, cross(2683, 3269), { name: 'off-ardougne', when: v => deck(v) && x(v) < 2740 }),
        phase(
            travel,
            { to: AEMAD, tolerance: 2, flee: true },
            { name: 'to-aemad', when: v => !deck(v) && ardougne(v), onFail: 'retry', maxFails: 3 },
        ),
        phase(
            travel,
            { to: { x: 2772, z: 3230 }, tolerance: 4, flee: true },
            { name: 'to-brimhaven', when: v => !deck(v) && karamja(v) && x(v) > 2780, onFail: 'retry', maxFails: 3 },
        ),
        phase(
            talk,
            {
                npc: 'Customs officer',
                at: { x: 2772, z: 3228, tolerance: 3 },
                choices: CUSTOMS_ANSWERS,
                travels: true,
            },
            { name: 'sail-ardougne', when: v => !deck(v) && karamja(v), onFail: 'retry', maxFails: 3 },
        ),
        phase(
            thieving,
            { npc: 'Man', area: { x: 3222, z: 3218, level: 0, radius: 10 } },
            { name: 'coins', when: v => mainland(v) && v.coins < 62, until: v => v.coins >= 62 },
        ),
        phase(
            talk,
            { npc: 'Captain Tobias', at: { x: 3028, z: 3216, tolerance: 3 }, choices: ['Yes please'], travels: true },
            { name: 'sail-karamja', when: v => mainland(v), onFail: 'retry', maxFails: 3 },
        ),
    ],
});
