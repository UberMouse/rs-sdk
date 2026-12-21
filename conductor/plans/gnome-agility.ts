// Varrock East bank (take up to 16 cooked trout/salmon) -> travel to the Gnome Stronghold course -> agility laps.
// Runs until the run's --until (e.g. level:Agility:N). The food covers the White Wolf Mountain walk;
// once at the course it laps from wherever it stands.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import agility from '@conductor/tasks/agility';
import travel from '@conductor/tasks/travel';

const vbank = place('bank:varrock-east-bank').area(3);
const atCourse = (v: PlanView) => nearSpot(v, { x: 2474, z: 3436 }, 40);

export default definePlan({
    name: 'gnome-agility',
    method: 'agility-gnome-course',
    description: 'Varrock East bank food -> travel to Gnome Stronghold -> agility laps',
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        phase(agility, { course: 'gnome' }, { when: v => atCourse(v) }),
        phase(
            travel,
            { to: { x: 2474, z: 3436 } },
            { when: v => v.runs('bank-food') > 0 || v.inv(/^(trout|salmon)$/i) >= 10 },
        ),
        bankAt('bank-food', vbank, { take: [upTo('Trout', 8), upTo('Salmon', 8)] }, undefined),
    ],
});
