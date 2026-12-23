import { expect, test } from 'bun:test';
import { retryStocked, retryUnhurt } from '../../lib/on-fail';
import type { OnFail, PlanView } from '../../lib/plan';
import type { TaskResult } from '../../lib/task';
import demonSlayer from '../../plans/demon-slayer';
import dragonSlayer from '../../plans/dragon-slayer';
import ewPrep from '../../plans/ew-prep';
import hammerPrep from '../../plans/hammer-prep';
import hazeelCult from '../../plans/hazeel-cult';
import knifePrep from '../../plans/knife-prep';
import touristTrap from '../../plans/tourist-trap';
import treeGnomeVillage from '../../plans/tree-gnome-village';

const after = (onFail: OnFail | undefined, code?: string) =>
    typeof onFail === 'function' ? onFail({ status: 'failed', code } as TaskResult, {} as PlanView) : onFail;

test('a fight that ended low on Hitpoints is not begun again', () => {
    expect(['low-hp', 'losing-fight', 'no-target', undefined].map(c => after(retryUnhurt, c))).toEqual([
        'fail',
        'fail',
        'retry',
        'retry',
    ]);
    const fights = [
        [treeGnomeVillage, 'warlord'],
        [touristTrap, 'fight'],
        [touristTrap, 'defend'],
        [touristTrap, 'defend-mine'],
        [demonSlayer, 'delrith'],
        [hazeelCult, 'alomone'],
        [dragonSlayer, 'lair-walk'],
        [ewPrep, 'mine-coal'],
    ] as const;
    for (const [plan, name] of fights) {
        const { onFail } = plan.phases.find(p => p.name === name)!;
        expect([name, after(onFail, 'low-hp'), after(onFail)]).toEqual([name, 'fail', 'retry']);
    }
});

test('an empty shelf is not walked up to again', () => {
    expect([after(retryStocked, 'sold-out'), after(retryStocked)]).toEqual(['fail', 'retry']);
    for (const [plan, name] of [
        [hammerPrep, 'shop-hammer'],
        [knifePrep, 'shop-knife'],
        [ewPrep, 'shop-hammer'],
        [ewPrep, 'shop-needle-thread'],
    ] as const)
        expect(after(plan.phases.find(p => p.name === name)!.onFail, 'sold-out')).toBe('fail');
});
