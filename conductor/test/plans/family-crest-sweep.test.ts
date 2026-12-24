import { expect, test } from 'bun:test';
import { isInWilderness } from '../../lib/wilderness';
import { type Bits, fresh, quest, sweep } from './family-crest-paper';
import { type Act, play } from './paper-quest';

sweep('as it comes', {});
sweep('two splashes before each Blast', { splashes: 2 });

const never: Act<Bits> = () => {
    throw new Error('never');
};
test.each(['den-gate', 'den-in', 'blast-1', 'blast-3', 'demon'])(
    '%s never works: the run ends out of the Wilderness, not in it',
    name => {
        const r = play({ ...quest, acts: { ...quest.acts, [name]: never } }, fresh({}));
        expect(r.stuck).toBeDefined();
        expect(r.states.map(s => s.phase)).toContain(name);
        const [x, z, level = 0] = r.end.at;
        expect(isInWilderness(level, x, z)).toBe(false);
    },
);
