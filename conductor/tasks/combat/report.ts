// What a run says of itself in its RESULT: kills, loot left behind and the setup's warnings.
import { areaWatchReport } from '../../lib/area-watch';
import { settleKill } from './fight';
import { type Ctx, LOOT_GIVE_UP_COOLDOWN_TICKS } from './params';

export function fightReport(ctx: Ctx) {
    // The run can end on the tick the last kill lands, before any step settles it; settleKill is idempotent.
    settleKill(ctx, ctx.state(), true);
    const { kills, lootPicked, fullPackTicks } = ctx.memory;
    const area = areaWatchReport(ctx.memory.areaWatch, ctx.params.area);
    const warnings = [...area.warnings];
    if (ctx.params.prayers.length > 0 && ctx.state().prayers.prayerPoints <= 0)
        warnings.push(
            'noPrayer: the prayer points are spent and the run fights without its prayers; restock or recharge',
        );
    if (ctx.params.flick !== undefined && ctx.params.prayers.length >= 3)
        warnings.push(
            `flick: ${ctx.params.prayers.length} prayers are flicked together; a flick is 2 clicks per prayer and the server takes 5 a tick, so the third and the re-attack land a tick late: only behind a swing the bot sees is that before the next one`,
        );
    const { skippedLoot } = ctx.memory;
    if (ctx.params.onFull === 'continue' && skippedLoot.size > 0) {
        const names = [...new Set(skippedLoot.values())].join(', ');
        warnings.push(
            `fullPackLoot: ${names} in reach while the pack was full, possibly left on the ground (${skippedLoot.size} distinct ${skippedLoot.size === 1 ? 'drop' : 'drops'}, ` +
                `fullPackTicks ${fullPackTicks}); set onFull: "stop" to end the run for a bank phase, or free slots first`,
        );
    }
    const { setupWarnings, lootGivenUp } = ctx.memory;
    const givenUp = [...lootGivenUp.values()];
    if (givenUp.length > 0)
        warnings.push(
            `lootGivenUp: pickups kept failing, so it was left on the ground for ${LOOT_GIVE_UP_COOLDOWN_TICKS} ticks: ` +
                givenUp.map(g => `${g.name} x${g.times}`).join(', '),
        );
    return {
        diagnostics: {
            ...area.diagnostics,
            kills,
            lootPicked,
            fullPackTicks,
            ...(givenUp.length > 0 && { lootGivenUp: Object.fromEntries(givenUp.map(g => [g.name, g.times])) }),
            ...(setupWarnings.length > 0 && { setupWarnings }),
        },
        warnings,
    };
}
