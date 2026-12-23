// The `spells` param of the tasks whose walks may cast a teleport (WalkOptions.spells).
import { z } from 'zod/v4';

export const CastRuleSchema = z.union([
    z.boolean(),
    z.strictObject({
        leaves: z
            .record(z.string(), z.number().int().min(0))
            .describe(
                'Runes (name -> count) the pack must still hold after a cast: one that would leave fewer is not made.',
            ),
    }),
]);
