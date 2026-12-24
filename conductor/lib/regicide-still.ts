// The fractionalizing still at Rimmington (server/content/scripts/quests/quest_regicide/scripts/regicide_fractionalizing_still.rs2):
// with the tar flowing in full and the heat in the green, every beat distils 2 of the 26 parts that fill the barrel. The
// client is told neither, so the stoking goes by the clock, from this model of it. Pure.

/** The still's own clock runs every second tick. */
export const BEAT_TICKS = 2;
/** The beats a coal goes in on, two on the first: of the schedules tried, the one that a throw a beat late or early harms least. */
export const COAL_BEATS: readonly number[] = [1, 1, 3, 6, 9, 12, 15];
/** By then the barrel is full, however late or early each throw was by a beat (the test tries them). */
export const FULL_BEATS = 17;

const PARTS = 26;
const PARTS_A_BEAT = 2;
const HEAT_OF_A_COAL = 60;
/** The heat needle's marks: the green, and the last one before the still is reset. */
const GREEN = { from: 6, to: 11 };
const HOTTEST = 12;

/** The beat the barrel is full on when a coal goes in on each of `coal`; undefined when it boils over or never fills. */
export function fullOn(coal: readonly number[], beats = 60): number | undefined {
    let fire = 0;
    let needle = 0;
    let parts = 0;
    for (let beat = 1; beat <= beats; beat++) {
        fire += coal.filter(b => b === beat).length * HEAT_OF_A_COAL;
        if (fire === 0) needle--;
        if (fire > 80) needle += 2;
        else if (fire === 80) needle--;
        else if (fire > 50) needle++;
        needle = Math.max(0, needle);
        if (needle > HOTTEST) return undefined;
        fire = Math.max(0, fire - (5 + 6 * needle));
        if (needle >= GREEN.from && needle <= GREEN.to) parts += PARTS_A_BEAT;
        if (parts >= PARTS) return beat;
    }
    return undefined;
}
