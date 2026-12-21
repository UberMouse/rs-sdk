// The route smoke's pre-bank refusal: one leg whose until reads the bank (so a run would open it first), its plan the
// smoke's failing draft. The smoke seeds the leg's repeat-failure record and checks a run refuses before the bank open.
import { defineRoute } from '@conductor/lib/route';

export default defineRoute({
    name: 'smoke-bank-repeat',
    legs: [
        {
            name: 'banked',
            draft: 'conductor/test/fixtures/plans/needs-missing.ts',
            until: v => (v.bank('Dragon longsword') ?? 0) >= 1,
        },
    ],
});
