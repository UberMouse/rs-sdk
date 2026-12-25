// Poison as the game messages show it: the client publishes no poison state (server skill_combat/scripts/poison.rs2).
// "You have been poisoned!" is printed only when the player was not poisoned already, a stronger or repeated poison
// says nothing, and nothing says when it wears off. A death (death.rs2 `clear_poison`) and an antipoison drink end it.
import type { BotWorldState } from '../../sdk/types';
import { GAME_MESSAGE_SYSTEM } from '../actions/messages';
import { facingFoes } from './threat';
import { playerCanAttack } from './wilderness';

export { GAME_MESSAGE_SYSTEM };
export const POISONED_MESSAGE = /you have been poisoned/i;
export const ANTIPOISON_MESSAGE = /you drink some of your antipoison/i;
export const DEATH_MESSAGE = /oh dear,? you are dead/i;
/**
 * How long a poison counts after its last evidence: a severity of 36 (cave crawlers, the strongest the slayer spots
 * hold) hits every 30 ticks and loses one severity each time (poison.rs2).
 */
export const POISON_LASTS_TICKS = 36 * 30;
/** Ticks between a poison's hits (poison.rs2 `set_poison_timer`), and the slack on what the states show of it. */
export const POISON_HIT_TICKS = 30;
export const POISON_HIT_SLACK_TICKS = 2;
/** A hit at most this old is fresh: who faces the bot now is who did when it landed. */
export const FRESH_HIT_TICKS = 2;

/**
 * The client's tick (it counts from its login) that shows the first hit of a poison the bot logged in with: the server
 * keeps the poison over a logout, starts its timer again at the login (login.rs2 `set_poison_login`) and says nothing.
 */
export const LOGIN_POISON_HIT_TICK = POISON_HIT_TICKS + 2;
/**
 * The longest a poison's hit is waited for after the last one, in ticks at which it could have come: the server deals none while a
 * main window or a chat box is open (Player.ts processTimers, canAccess), and the one held up right after it closes.
 */
const POISON_LATE_TICKS = 2 * POISON_HIT_TICKS + POISON_HIT_SLACK_TICKS;
/** Hits on the poison's beat that are taken for a poison no message announced: two full intervals. */
export const POISON_PROOF_HITS = 3;
/**
 * The hardest hit the inference accepts: severity 36, (36 + 4) / 5 (poison.rs2). Stronger poisons exist (tribesmen:
 * severity 55, 11 damage) and are read as combat on purpose.
 */
export const POISON_MAX_HIT = 8;
/** States further apart than this may have lost a hit: the client drops one from `combatEvents` after 50 ticks. */
export const HIT_GAP_TICKS = 40;
/** The message poisonPin adds for a poisoning read from its hits; it matches POISONED_MESSAGE. */
export const INFERRED_POISON_MESSAGE = 'You have been poisoned! (inferred from its hits)';
/** The same while only a login speaks for it: known in the client before, or its first hit or two. */
export const LOGIN_POISON_MESSAGE = 'You have been poisoned! (inferred from the login)';

const isPoisoning = (m: BotWorldState['gameMessages'][number]) =>
    m.type === GAME_MESSAGE_SYSTEM && POISONED_MESSAGE.test(m.text);

/** `s` without what only a login says of a poison: nothing to remember once its pin has let it go. */
export const withoutLoginPoison = (s: BotWorldState): BotWorldState => ({
    ...s,
    gameMessages: s.gameMessages.filter(m => m.text !== LOGIN_POISON_MESSAGE),
});

/** The tick of the newest system message matching `re`, or -1. */
export const lastSystemMessage = (messages: BotWorldState['gameMessages'], re: RegExp): number =>
    Math.max(-1, ...messages.filter(m => m.type === GAME_MESSAGE_SYSTEM && re.test(m.text)).map(m => m.tick));

/**
 * The tick of the last evidence of a poison no death or antipoison has ended, or null: the newest poisoning message,
 * or `seen` from earlier states (safeSpotTracker, which also renews it from the poison's hits).
 */
export function poisonedAt(s: BotWorldState, seen: number | null = null): number | null {
    const at = Math.max(seen ?? -1, lastSystemMessage(s.gameMessages, POISONED_MESSAGE));
    if (at < 0) return null;
    const ended = Math.max(
        lastSystemMessage(s.gameMessages, ANTIPOISON_MESSAGE),
        lastSystemMessage(s.gameMessages, DEATH_MESSAGE),
    );
    return ended >= at ? null : at;
}

/** The poison is one only a login speaks for: nothing has shown it to this client. */
export const poisonOnlyBelieved = (s: BotWorldState): boolean => {
    const at = poisonedAt(s);
    return (
        at !== null &&
        s.gameMessages.every(m => m.tick !== at || !POISONED_MESSAGE.test(m.text) || m.text === LOGIN_POISON_MESSAGE)
    );
};

/** Poisoned: evidence of it within POISON_LASTS_TICKS. */
export function isPoisoned(s: BotWorldState, seen: number | null = null): boolean {
    const at = poisonedAt(s, seen);
    return at !== null && s.tick - at <= POISON_LASTS_TICKS;
}

/**
 * No attackable NPC faces a player and a poisoning is still in the messages: a recent hit, and the combat flag with it,
 * is the poison's and no fight. However old the message is: the poison may still tick and is not announced again, and
 * with nothing to fight facing the bot there is nothing to fight anyway.
 */
export const poisonOnly = (s: BotWorldState): boolean => facingFoes(s).length === 0 && poisonedAt(s) !== null;

/** A window that holds up the poison's hits is open. */
const shut = (s: BotWorldState): boolean => s.modalOpen || s.dialog.isOpen;

/** For states fed in order: the ticks since the last one at which a poison's hit could have come. */
function hittable(): (s: BotWorldState) => number {
    let last = { tick: -1, shut: false };
    return s => {
        const before = last;
        last = { tick: s.tick, shut: shut(s) };
        return before.shut || last.shut ? 0 : Math.max(0, s.tick - before.tick);
    };
}

/** The tick of the hit that proved a poison, and whether by its beat (`sure`) or only by a login. */
interface Proof {
    at: number;
    sure: boolean;
}

/**
 * A poison read from its hits, for one bot's states fed in order, or null.
 * The server takes (severity + 4) / 5 HP every POISON_HIT_TICKS, the severity falling by one each time. So
 * POISON_PROOF_HITS hits in a row, each POISON_HIT_TICKS after the last (POISON_HIT_SLACK_TICKS), of 1 to
 * POISON_MAX_HIT and each as hard as the one before or one less, are a poison, if until then each also had no source
 * (the bot faced nothing), no NPC that could have dealt it faced a player and no spell landed on the bot. Any other hit
 * breaks the run, a 0 included, so a fight is never taken for one. One such hit is enough when it is the first since the
 * login, with no player in view who may attack, and comes at LOGIN_POISON_HIT_TICK, or at any tick when the poison was
 * `known` in the client before (a bot still in the world keeps its old beat). Such a proof is not `sure`: until there are
 * POISON_PROOF_HITS it takes a late hit, and ends when none has come for POISON_LATE_TICKS. Once it is sure, who faces
 * whom no longer counts (that is poisonOnly's to judge); it ends on a hit off the beat or out of step, a 0 or one over
 * POISON_MAX_HIT, an antipoison or a death, states more than HIT_GAP_TICKS apart, or a hit the event list does not hold.
 * Hits that simply stop end only a login's proof. `ticks`: those since the last state at which a hit could have come (`hittable`).
 */
function hitRhythm(): (s: BotWorldState, known: boolean, ticks: number) => Proof | null {
    let run = 0;
    let last = { tick: -1, damage: 0 };
    let proven: number | null = null;
    // Hits up to `read` are judged; `fed` is the last state's tick.
    let read = -1;
    let fed = -1;
    // A poison known at the first state is waited for from there.
    let from = -1;
    // The ticks without a hit, of those at which one could have come.
    let quiet = Infinity;
    const broken = () => {
        run = 0;
        proven = null;
    };
    return (s, known, ticks) => {
        // Another login's clock, a poison known at the first state, or a gap that may have lost hits.
        if (s.tick < fed || (fed < 0 && known)) {
            const kept = known || proven !== null;
            from = fed < 0 ? s.tick : -1;
            read = -1;
            last = { tick: -1, damage: 0 };
            quiet = Infinity;
            broken();
            if (kept) proven = s.tick;
        } else if (fed >= 0 && s.tick - fed > HIT_GAP_TICKS) broken();
        fed = s.tick;
        const ended = Math.max(
            lastSystemMessage(s.gameMessages, ANTIPOISON_MESSAGE),
            lastSystemMessage(s.gameMessages, DEATH_MESSAGE),
        );
        if (ended >= 0 && (ended >= last.tick || (proven !== null && ended >= proven))) {
            read = Math.max(read, ended);
            broken();
        }
        const doubt = facingFoes(s).length > 0 || (s.player?.spotanimId ?? -1) !== -1;
        /** Known from before the login, or by the login's first hit or two. */
        const byLogin = () => proven !== null && run < POISON_PROOF_HITS;
        quiet = Math.min(quiet + ticks, s.tick - Math.max(last.tick, from));
        if (byLogin() && quiet > POISON_LATE_TICKS) broken();
        const hits = s.combatEvents
            .filter(e => e.type === 'damage_taken' && e.targetType === 'player' && e.tick > read)
            .sort((a, b) => a.tick - b.tick);
        for (const e of hits) {
            const off = e.tick - last.tick - POISON_HIT_TICKS;
            const onBeat =
                (Math.abs(off) <= POISON_HIT_SLACK_TICKS || (byLogin() && off > 0)) &&
                (e.damage === last.damage || e.damage === last.damage - 1);
            const firstOfLogin =
                last.tick < 0 && !playerCanAttack(s) && (proven !== null || e.tick === LOGIN_POISON_HIT_TICK);
            const small = e.damage >= 1 && e.damage <= POISON_MAX_HIT;
            const sourceless = e.sourceType === 'npc' && e.sourceIndex === -1;
            if (!small || (run < POISON_PROOF_HITS && (!sourceless || doubt))) broken();
            else if (run > 0 && onBeat) run++;
            else {
                broken();
                run = 1;
            }
            last = { tick: e.tick, damage: e.damage };
            read = e.tick;
            if (run === POISON_PROOF_HITS || (run > 0 && firstOfLogin)) proven = e.tick;
        }
        // A hit the list does not hold.
        const newest = s.player?.combat.lastDamageTick ?? -1;
        if (newest > read) {
            read = newest;
            broken();
        }
        if (proven === null && doubt) run = 0;
        return proven === null ? null : { at: proven, sure: !byLogin() };
    };
}

/** The first state seen holds a poisoning message too old to count, and a hit such as a poison's not one beat ago: bitten again since, maybe. */
const bitesOn = (s: BotWorldState): boolean =>
    s.gameMessages.some(isPoisoning) &&
    s.combatEvents.some(
        e =>
            e.type === 'damage_taken' &&
            e.targetType === 'player' &&
            e.damage >= 1 &&
            e.damage <= POISON_MAX_HIT &&
            s.tick - e.tick <= POISON_HIT_TICKS + POISON_HIT_SLACK_TICKS,
    );

/** A system message of the memory's own. */
const messageOf = (text: string, tick: number) => ({
    type: GAME_MESSAGE_SYSTEM,
    text,
    sender: '',
    tick,
    fromSelf: false,
});

/** The hits the bot took that the client marks as a poison's, oldest first. */
const markedHits = (s: BotWorldState) =>
    s.combatEvents
        .filter(e => e.poison === true && e.type === 'damage_taken' && e.targetType === 'player')
        .sort((a, b) => a.tick - b.tick);

/**
 * The last of POISON_PROOF_HITS hits that keep the poison's beat and its damage (as hard as the one before, or one less), or -1:
 * for a poison already known, from a client that does not mark its hits. A fight's blows in between do not count, whoever deals them.
 */
function beatWatch(): (s: BotWorldState) => number {
    let hits: { tick: number; damage: number }[] = [];
    return s => {
        for (const e of s.combatEvents)
            if (
                e.type === 'damage_taken' &&
                e.targetType === 'player' &&
                e.damage >= 1 &&
                e.damage <= POISON_MAX_HIT &&
                !hits.some(h => h.tick === e.tick && h.damage === e.damage)
            )
                hits.push({ tick: e.tick, damage: e.damage });
        hits = hits.filter(h => h.tick <= s.tick && s.tick - h.tick <= POISON_PROOF_HITS * POISON_LATE_TICKS);
        const before = (h: { tick: number; damage: number }) =>
            hits.filter(
                b =>
                    Math.abs(h.tick - b.tick - POISON_HIT_TICKS) <= POISON_HIT_SLACK_TICKS &&
                    (b.damage === h.damage || b.damage === h.damage + 1),
            );
        const runsOf = (h: { tick: number; damage: number }, n: number): boolean =>
            n <= 1 || before(h).some(b => runsOf(b, n - 1));
        return Math.max(-1, ...hits.filter(h => runsOf(h, POISON_PROOF_HITS)).map(h => h.tick));
    };
}

/**
 * The one memory of a bot's poison: every state of the bot goes through it in order (core/drivers/live.ts), and whoever asks
 * `poisonedAt` or `isPoisoned` of a state it gave back asks it. While the bot is poisoned the state holds one poisoning message, at the
 * tick of the last evidence; once the poison is over it holds none, though the client's buffer (50 messages) may keep the old line for
 * thousands of ticks, or have lost it long before the end.
 *
 * The evidence is the message, which is printed for a bot not poisoned yet and never for a poison bitten afresh, and the poison's own
 * hits: those the client marks (`CombatEvent.poison`). Once it has marked one, only they and a new message count, and with none for
 * POISON_LATE_TICKS the poison is over. A client that marks none (an old recording) leaves the beat: a known poison is renewed
 * by `beatWatch` and lasts POISON_LASTS_TICKS from its last evidence, and one that no message announced is `hitRhythm`'s, with
 * INFERRED_POISON_MESSAGE. An antipoison or a death ends it.
 *
 * It outlives the client: a poison known when a client dies is believed in the one that takes its place (LOGIN_POISON_MESSAGE, which
 * another pin does not keep) until its hits have not come for POISON_LATE_TICKS, an antipoison or a death; no other hit ends it.
 * `known`: the process before this one left the bot poisoned.
 */
export function poisonPin(known = false): (s: BotWorldState) => BotWorldState {
    let pinned: BotWorldState['gameMessages'][number] | null = null;
    /** The client marks the poison's hits: seen of one. */
    let marks = false;
    /** The ticks without evidence that end a marked poison, or one a login speaks for: of those at which a hit could have come, since nothing was missed. */
    let quiet = 0;
    /** The last tick a poison is known to be over by: what is older counts no more. */
    let over = -1;
    let fed = -1;
    /** The last state was given back as poisoned. */
    let told = false;
    const rhythm = hitRhythm();
    const ticksOf = hittable();
    const beat = beatWatch();
    /** `s` with that poisoning message for its own, or none but what another memory says of a login. */
    const telling = (s: BotWorldState, message: typeof pinned): BotWorldState => {
        const isOwn = (m: (typeof s.gameMessages)[number]) =>
            isPoisoning(m) && (message !== null || m.text !== LOGIN_POISON_MESSAGE);
        const own = s.gameMessages.filter(isOwn);
        if (message ? own.length === 1 && own[0]!.tick === message.tick : own.length === 0) return s;
        const rest = s.gameMessages.filter(m => !isOwn(m));
        return { ...s, gameMessages: message ? [message, ...rest] : rest };
    };
    return s => {
        const first = fed < 0;
        const newClient = s.tick < fed;
        const believed = (first && (known || bitesOn(s))) || (newClient && told);
        if (newClient) {
            over = -1;
            pinned = null;
        }
        const ticks = ticksOf(s);
        quiet = first || newClient || s.tick - fed > HIT_GAP_TICKS ? 0 : quiet + ticks;
        fed = s.tick;
        const cured = Math.max(
            lastSystemMessage(s.gameMessages, ANTIPOISON_MESSAGE),
            lastSystemMessage(s.gameMessages, DEATH_MESSAGE),
        );
        if (cured > over) over = cured;
        const hits = markedHits(s);
        marks ||= hits.length > 0;
        const proof = rhythm(s, believed || pinned !== null, ticks);
        const renewed = marks ? (hits.at(-1)?.tick ?? -1) : pinned ? beat(s) : (beat(s), -1);

        if (pinned && over >= pinned.tick) pinned = null;
        for (const m of s.gameMessages)
            if (isPoisoning(m) && m.text !== LOGIN_POISON_MESSAGE && m.tick > Math.max(over, pinned?.tick ?? -1))
                pinned = m;
        if (renewed > Math.max(over, pinned?.tick ?? -1))
            pinned = messageOf(
                pinned && pinned.text !== LOGIN_POISON_MESSAGE ? pinned.text : INFERRED_POISON_MESSAGE,
                renewed,
            );
        // Whether the client marks the hits or not, and whatever else hits the bot: a new one has shown none yet.
        if (believed && !pinned && over < 0) pinned = messageOf(LOGIN_POISON_MESSAGE, s.tick);
        // A hit that fits it renews it, from a client that does not mark them.
        if (!marks && pinned?.text === LOGIN_POISON_MESSAGE && proof && proof.at > pinned.tick)
            pinned = messageOf(LOGIN_POISON_MESSAGE, proof.at);

        const byHits = marks || pinned?.text === LOGIN_POISON_MESSAGE;
        if (pinned) quiet = Math.min(quiet, s.tick - pinned.tick);
        if (pinned && (byHits ? quiet > POISON_LATE_TICKS : s.tick - pinned.tick > POISON_LASTS_TICKS)) {
            over = Math.max(over, pinned.tick);
            pinned = null;
        }
        const inferred =
            proof && !marks ? messageOf(proof.sure ? INFERRED_POISON_MESSAGE : LOGIN_POISON_MESSAGE, proof.at) : null;
        told = (pinned ?? inferred) !== null;
        return telling(s, pinned ?? inferred);
    };
}
