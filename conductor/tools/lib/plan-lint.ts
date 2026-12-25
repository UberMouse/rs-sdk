// A static check of one plan module: what a live run would only find when the phase that trips it comes up, or never
// (a phase-name comparison that can never match reads false silently). Parse only, no type check, so a lint of every
// promoted plan stays cheap.
import ts from 'typescript';
import { invalidParams, type PlanDef } from '../../lib/plan';

/**
 * Calls whose string-literal arguments name phases: the view's methods and the plans' own helpers of those names (each
 * argument), and the phase builders of plans/lib/phases.ts (the first, the name of the phase built).
 */
const PHASE_CALLS = new Map<string, 'each' | 'first'>([
    ...['runs', 'ran', 'timesDone', 'did', 'lastDone', 'lastFailed', 'lastWas', 'lastIs'].map(
        n => [n, 'each'] as const,
    ),
    ...[
        'talkTo',
        'dialog',
        'talkUse',
        'locOp',
        'ladderUp',
        'ladderDown',
        'stairs',
        'openLoc',
        'search',
        'interactUse',
        'itemOp',
        'eat',
        'walk',
        'flee',
        'cast',
        'bankAt',
        'buy',
        'wear',
        'unequipAll',
        'combine',
    ].map(n => [n, 'first'] as const),
]);
/** Where plans import shared helpers from: run-task copies only the plan file for the viewer, so not a relative path. */
const HELPERS = '@conductor/plans/lib/';
/** Item names a woodcutting-axe pattern must tell apart: an unanchored `/axe$/i` takes both. */
const AXE_TRAP = ['Bronze axe', 'Bronze pickaxe'];

const calleeName = (e: ts.Expression): string | undefined =>
    ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : undefined;
const isPhaseAccess = (e: ts.Expression) => ts.isPropertyAccessExpression(e) && e.name.text === 'phase';
/** String methods whose pattern rewrites text (`name.replace(/ /g, '-')`) rather than picking an item. */
const TEXT_METHODS = new Set(['replace', 'replaceAll', 'split']);
/** Whether a RegExp literal is the pattern argument of one of TEXT_METHODS. */
const rewritesText = (re: ts.Node) =>
    ts.isCallExpression(re.parent) &&
    re.parent.arguments[0] === re &&
    ts.isPropertyAccessExpression(re.parent.expression) &&
    TEXT_METHODS.has(re.parent.expression.name.text);

/** String methods that match a reason's text: `reason.includes('x')`, `reason.match(/x/)`, `reason.startsWith('x')`. */
const MATCH_METHODS = new Set(['includes', 'match', 'matchAll', 'search', 'startsWith', 'endsWith', 'indexOf']);
/** `e` without the parentheses, `!` and `?? ''` that wrap a value for a match. */
const unwrap = (e: ts.Expression): ts.Expression => {
    for (;;) {
        if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
        else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) e = e.left;
        else return e;
    }
};
/** A result's `.reason`, or a variable named `reason`. */
const isReason = (e: ts.Expression) => {
    const u = unwrap(e);
    return (
        (ts.isPropertyAccessExpression(u) && u.name.text === 'reason') || (ts.isIdentifier(u) && u.text === 'reason')
    );
};
/** Whether a call matches a reason's text: `re.test(reason)`, or one of MATCH_METHODS on it. */
const matchesReason = (call: ts.CallExpression) => {
    if (!ts.isPropertyAccessExpression(call.expression)) return false;
    const method = call.expression.name.text;
    if (method === 'test') return call.arguments.some(isReason);
    return MATCH_METHODS.has(method) && isReason(call.expression.expression);
};
const isLiteral = (e: ts.Expression) => ts.isStringLiteralLike(unwrap(e));
/** Whether `n` compares a reason with a string literal (`reason === 'x'`, either side, `!==` too). */
const comparesReason = (n: ts.BinaryExpression) => {
    const k = n.operatorToken.kind;
    if (k !== ts.SyntaxKind.EqualsEqualsEqualsToken && k !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return false;
    return (isReason(n.left) && isLiteral(n.right)) || (isReason(n.right) && isLiteral(n.left));
};
/** Whether `n` holds a `.code === …` (or `!==`) comparison. */
const hasCodeCheck = (n: ts.Node): boolean =>
    (ts.isBinaryExpression(n) &&
        (n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
            n.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) &&
        [n.left, n.right].some(side => ts.isPropertyAccessExpression(side) && side.name.text === 'code')) ||
    (ts.forEachChild(n, hasCodeCheck) ?? false);
/**
 * Whether `n` runs only after a code test in the same `&&` chain (`last.code === 'dialog' && /Dad/.test(reason)`):
 * the code picks the ending and the text is game text it carries, not our wording.
 */
const afterCodeCheck = (n: ts.Node): boolean => {
    for (let child = n, p = n.parent; p; child = p, p = p.parent) {
        if (ts.isParenthesizedExpression(p)) continue;
        if (!ts.isBinaryExpression(p) || p.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) return false;
        if (p.right === child && hasCodeCheck(p.left)) return true;
    }
    return false;
};

/** The player's combat flag read off the state (`player?.combat.inCombat`); an NPC's `inCombat` is its own field. */
const isRawCombatFlag = (n: ts.Node) =>
    ts.isPropertyAccessExpression(n) &&
    n.name.text === 'inCombat' &&
    ts.isPropertyAccessExpression(n.expression) &&
    n.expression.name.text === 'combat';

const FIGHT = 'fight, stops on the first failure: nothing looks at food, Hitpoints and gear again before a second try';

/**
 * Why a phase's first failure ends its plan, by plan and phase: each phase that says `onFail: 'fail'` itself (`once` in
 * quest-steps) is here, and only those. The ticks are what a second try into the same dead end was measured to cost.
 */
export const ONE_TRY: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    'elemental-workshop': { fight: FIGHT },
    'holy-grail': { 'titan-melee': FIGHT },
    'lost-city': { spirit: FIGHT, 'get-axe': FIGHT },
    'merlins-crystal': {
        bats: FIGHT,
        mordred: FIGHT,
        'crate-in': 'a walk that finds no way to the crate gives up after some 330 ticks, and again after as many',
    },
    'mortton-temple': {
        'razmire-untreated':
            'it is there to end the run failed, after three doses that missed him: a new run has its own tries, and its own end so is a dead end',
    },
    'plague-city': {
        berries: 'stuck on the way to the berries it gives up after some 400 ticks, and again after as many',
    },
    'priest-in-peril': { dog: FIGHT, monks: FIGHT },
    'recut-dramen': { spirit: FIGHT, 'get-axe': FIGHT },
};

/** What is wrong between the phases of `def` that get one try by their own word and their reasons. */
export function oneTryProblems(def: PlanDef, reasons = ONE_TRY[def.name] ?? {}): string[] {
    const once = def.phases.filter(p => p.onFail === 'fail').map(p => p.name);
    const unsaid = once.filter(n => !reasons[n]?.trim());
    const stale = Object.keys(reasons).filter(n => !once.includes(n));
    return [
        ...(unsaid.length ? [`one try with no reason in ONE_TRY (tools/lib/plan-lint.ts): ${unsaid.join(', ')}`] : []),
        ...(stale.length
            ? [`ONE_TRY gives a reason for ${stale.join(', ')}, which no longer says onFail: 'fail'`]
            : []),
    ];
}

const CHECKED = 'its `when` asks for food above a floor';
const REFUSED = 'without food the task itself refuses it (NO_FOOD_MAX_NPC_LEVEL)';

/**
 * Why a fight is tried again though 'retry' itself looks at nothing, by plan and phase (`*`: each fight of the plan). A new one
 * gets `retryUnhurt`, or a `when` that looks at food, Hitpoints and gear and its line here.
 */
export const FOUGHT_AGAIN: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    'body-talisman': { guards: CHECKED },
    'eadgars-ruse': {
        druids: 'Chaos druids (level 13): no danger to an account that can start the quest',
        chickens: 'Chickens (level 1)',
    },
    'elemental-workshop': { cow: 'Cows (level 2)' },
    'holy-grail': {
        titan: 'its `when` asks for prayer points and the sword: Protect from Melee sees it through without food',
    },
    'magic-blast-giants': { '*': CHECKED },
    'magic-paladins': { '*': CHECKED },
    'power-amulet': { beings: `waits for a respawn; ${REFUSED}` },
    'prayer-99': { '*': `${CHECKED} and prayer points for the way out` },
    'ranged-dragons': { fight: `${CHECKED}, the bow and arrows` },
    'slayer-chaeldar': { finish: CHECKED },
    'underground-pass': {
        '*': '`eat` comes before each of them below 40 Hitpoints, and all they do is melee, which the flicked prayer stops',
    },
    'troll-stronghold': {
        general: `waits for a General that is busy or between respawns; ${REFUSED}`,
    },
};

/** What is wrong between the fights of `def` on plain 'retry' and their reasons in FOUGHT_AGAIN. */
export function foughtAgainProblems(def: PlanDef, reasons = FOUGHT_AGAIN[def.name] ?? {}): string[] {
    const again = def.phases
        .filter(p => p.task.name === 'combat' && (p.onFail ?? def.defaults?.onFail) === 'retry')
        .map(p => p.name);
    const unsaid = again.filter(n => !(reasons[n] ?? reasons['*'])?.trim());
    const stale = Object.keys(reasons).filter(n => (n === '*' ? !again.length : !again.includes(n)));
    return [
        ...(unsaid.length
            ? [
                  `a fight on plain 'retry' with no reason in FOUGHT_AGAIN (tools/lib/plan-lint.ts): ${unsaid.join(', ')}; use retryUnhurt, or say what its \`when\` looks at`,
              ]
            : []),
        ...(stale.length ? [`FOUGHT_AGAIN gives a reason for ${stale.join(', ')}, no fight on plain 'retry'`] : []),
    ];
}

/** The phases on 'retry' whose first try, also a failed one, is what the plan asks for (`runs`), and why. */
export const TRIED_IS_MEANT: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    'agility-99': { dress: 'one try: what cannot be worn stays in the pack, and the leg is done without it' },
    'elemental-workshop': {
        'leather-bank': 'a visit that failed says too that Leather is wanted; it is tried again before the cow is',
    },
    'priest-in-peril': {
        'drop-marker': 'a drop that reads as failed may have dropped it; still held, the item asks for it again',
        pour: 'a pour that reads as failed may have poured; the bucket still full asks for it again',
    },
    'rune-mysteries': {
        'aubury-package': 'a talk that reads as failed may have handed it over; still held, it is handed over again',
    },
    'druidic-ritual': {
        'sanfew-turnin': 'a talk that reads as failed may have taken the meats; still held, they are handed in again',
    },
    'death-plateau': { refit: 'however it ended, a death took the coins, so fewer of them do not show the ale bought' },
    'family-crest': { 'refused-out': 'the step it leaves for would be refused again, however the first try out ended' },
    watchtower: { berry: 'a try that failed is a berry another player took: it waits until all else is done' },
    'leg-coins': { knights: 'once at the Knights the coins come from them, however the first try there ended' },
    'heroes-quest': {
        'grip-again':
            'whose shot killed Grip is asked of the last try; before the first of these the quest stage says it',
        grip: 'a fight that reads as failed may have killed him; the stage, asked beside it, says whether it did',
    },
    'heroes-quest-partner': {
        cabinet: 'a try that reads as failed may have called Grip all the same',
        'give-key': 'a trade that reads as failed may have handed the key over; still held, it is offered again',
    },
    'nature-spirit': {
        reveal: 'the pouch is used on a Ghast only once it is filled, so any try says the game knows it',
        'cast-sickle': 'a cast read as failed may have grown the logs: what grew there is picked all the same',
    },
};

/** Whether a failure of phase `name` is tried again: only there do its tries and its done runs answer differently. */
const triedAgain = (def: PlanDef, name: string) => {
    const onFail = def.phases.find(p => p.name === name)?.onFail ?? def.defaults?.onFail;
    return onFail === 'retry' || typeof onFail === 'function';
};

/** The string `e` gives as argument `at`, when it is a call of `fn`. */
function named(e: ts.Node, fn: string, at: number): string | undefined {
    if (!ts.isCallExpression(e) || calleeName(e.expression) !== fn) return undefined;
    const arg = e.arguments[at];
    return arg && ts.isStringLiteral(arg) ? arg.text : undefined;
}

/** The phase a test asks "tried at all?" of: `v.runs('x') > 0` (`=== 0`, ...), `ran('x').some` (`.none`), `ran(v, 'x')`. */
function triedAtAll(n: ts.Node): string | undefined {
    if (ts.isPropertyAccessExpression(n) && (n.name.text === 'some' || n.name.text === 'none'))
        return named(n.expression, 'ran', 0);
    if (ts.isCallExpression(n) && n.arguments.length === 2) return named(n, 'ran', 1);
    if (!ts.isBinaryExpression(n) || !ts.isNumericLiteral(n.right)) return undefined;
    const op = ts.tokenToString(n.operatorToken.kind);
    const zero = n.right.text === '0' && ['>', '===', '!=='].includes(op ?? '');
    const one = n.right.text === '1' && ['>=', '<'].includes(op ?? '');
    return zero || one ? named(n.left, 'runs', 0) : undefined;
}

/**
 * What the tries decided on for the plans a route plays cost at most, in ticks, by plan and phase, when the first failure
 * is a real dead end: the tries after it, at the time the task takes to give up. About 300 is the limit; past it a phase
 * gets fewer tries.
 */
export const TRIES_DECIDED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
    // Of these the costliest phase stands for its plan.
    'buy-dragon-dagger': { 'pay-door': 230 },
    crafting80: { 'tower-down': 230 },
    'elemental-workshop': { 'valve-right': 230 },
    'fight-arena': { 'wear-helmet': 230 },
    'ghast-prayer': { barrier: 230 },
    'ghast-ranged': { barrier: 230 },
    'gnome-errands': { catch: 230 },
    'holy-grail': { 'whistle-door': 230 },
    'knight-coins-opening': { disembark: 230 },
    'knight-coins-rc': { disembark: 230 },
    'knight-coins': { disembark: 230 },
    'knights-sword': { 'exit-dungeon': 230 },
    'lost-city': { 'off-deck': 230 },
    'merlins-crystal': { repellent: 260 },
    'mortton-temple': { 'to-razmire': 130 },
    'nature-spirit': { 'craft-sickle': 230 },
    observatory: { telescope: 230 },
    'plague-city': { 'stairs-up': 230 },
    'poison-dagger': { unwield: 40 },
    'power-amulet': { 'to-zanaris': 130 },
    'priest-in-peril': { mine: 300, 'enter-mine': 240, 'cell-door': 226 },
    'recut-dramen': { 'off-deck': 230 },
    'slayer-chaeldar': { via: 130 },
    'slayer-supplies': { 'to-magic-store-owner-water-rune': 130 },
    'waterfall-rush': { 'rune-coins': 295 },
    // A route's preps, each phase.
    'dk-prep': { 'leave-market': 130, 'strip-staff': 40 },
    'ew-prep': {
        'fetch-tools': 30,
        // an empty shelf is not tried again (lib/on-fail.ts retryStocked)
        'shop-hammer': 175,
        'shop-needle-thread': 175,
        'drop-jug': 80,
        'drop-pot': 80,
        'drop-swordfish': 80,
        'drop-bucket': 80,
        'to-coal': 130,
        'mine-coal': 300,
    },
    'hammer-prep': { 'shop-hammer': 175 },
    'knife-prep': { 'shop-knife': 175 },
    'ks-prep': { 'to-mine': 130 },
    'way-out': {
        'leave-wilderness': 130,
        'off-entrana': 230,
        'off-sarim-entrana': 230,
        'off-sarim-karamja': 230,
        'off-musa': 230,
        'off-brimhaven': 230,
        'off-ardougne': 230,
        'sail-home': 180,
        'magic-door': 230,
        'blow-out': 230,
        'to-musa': 130,
        cross: 230,
        fare: 294,
        ferry: 180,
        'to-block-door': 130,
        'leave-block': 230,
        'to-manhole': 130,
        'mud-pile': 230,
        'leave-falls': 130,
        'to-ladder': 130,
        'over-ridge': 130,
        'leave-trolls': 130,
    },
};

/** The plans whose tries became real with the same change and that no route plays: nobody has worked out what they cost. */
export const TRIES_OFF_ROUTE: ReadonlySet<string> = new Set([
    'big-chompy-bird-hunting',
    'biohazard',
    'clock-tower',
    'demon-slayer',
    'dragon-slayer',
    'dwarf-cannon',
    'fishing-contest',
    'fremennik-trials',
    'grand-tree',
    'hazeel-cult',
    'monks-friend',
    'murder-mystery',
    'scorpion-catcher',
    'sea-slug',
    'shilo-village',
    'tourist-trap',
    'tree-gnome-village',
    'tribal-totem',
    'vampire-slayer',
    'waterfall-armour',
    'waterfall-quest',
    'witchs-house',
]);

/**
 * The phases that ask for more than one failure in a row without saying what one means: `maxFails` counts under 'retry'
 * and 'continue' only, so the first failure ends the plan (lib/plan/runner.ts onFailOf).
 */
export function untriedPhases(def: PlanDef): string[] {
    if (def.defaults?.onFail !== undefined) return [];
    const every = (def.defaults?.maxFails ?? 1) > 1;
    return def.phases.filter(p => p.onFail === undefined && (p.maxFails ?? (every ? 2 : 1)) > 1).map(p => p.name);
}

/** The fights that get their tries from the plan's `defaults`, unsaid (quest-steps refuses its own as the plan loads). */
export function unsaidFights(def: PlanDef): string[] {
    if (!def.defaults?.onFail || def.defaults.onFail === 'fail') return [];
    return def.phases.filter(p => p.task.name === 'combat' && p.onFail === undefined).map(p => p.name);
}

/** The problems of a plan module: its default export `def` and its source text. Empty when it is clean. */
export function lintPlan(def: PlanDef, source: string): string[] {
    const problems = invalidParams(def);
    const names = def.phases.map(p => p.name);
    const dups = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
    // definePlan refuses these at load; a draft that fails there never reaches the other checks
    if (dups.length)
        problems.push(`phase name(s) used twice: ${dups.join(', ')}; give a repeated task a distinct \`name\``);
    const untried = untriedPhases(def);
    if (untried.length)
        problems.push(
            `maxFails without onFail: the first failure of ${untried.join(', ')} ends the plan; say onFail: 'retry' or 'continue', or drop maxFails`,
        );
    const unsaid = unsaidFights(def);
    if (unsaid.length)
        problems.push(
            `the plan's defaults would try the fight ${unsaid.join(', ')} again: say \`onFail\` on it ('fail', retryUnhurt, or 'retry' where its \`when\` looks at food, Hitpoints and gear)`,
        );
    return [...problems, ...oneTryProblems(def), ...foughtAgainProblems(def), ...lintSource(def, source)];
}

/**
 * The problems of source text read against the plan `def`: a plan's own file, or a shared module under
 * conductor/plans/lib/ it imports (its phase names checked against each importing plan's phases).
 */
export function lintSource(def: PlanDef, source: string): string[] {
    const problems: string[] = [];
    const phases = new Set(def.phases.map(p => p.name));
    const file = ts.createSourceFile('plan.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const where = (n: ts.Node) => `line ${file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1}`;
    const checkName = (lit: ts.Node, context: string) => {
        if (ts.isStringLiteral(lit) && !phases.has(lit.text))
            problems.push(`${where(lit)}: ${context} names "${lit.text}", which is no phase of plan "${def.name}"`);
    };

    // A builder's first argument names a phase only when it is the helpers' builder, not a plan's own of that name:
    // each imported builder by the name the source calls it.
    const builders = new Map<string, string>();
    for (const st of file.statements) {
        if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
        const from = st.moduleSpecifier.text;
        if (from.startsWith('.'))
            problems.push(`${where(st)}: imports '${from}': import shared plan helpers from '${HELPERS}...'`);
        const bindings = st.importClause?.namedBindings;
        if (from.startsWith(HELPERS) && bindings && ts.isNamedImports(bindings))
            for (const el of bindings.elements)
                if (PHASE_CALLS.get((el.propertyName ?? el.name).text) === 'first')
                    builders.set(el.name.text, (el.propertyName ?? el.name).text);
    }

    const visit = (n: ts.Node): void => {
        const asked = triedAtAll(n);
        if (asked !== undefined && triedAgain(def, asked) && !TRIED_IS_MEANT[def.name]?.[asked])
            problems.push(
                `${where(n)}: ${n.getText(file)} counts failed runs of "${asked}", which is tried again after one: ask \`did\` or \`v.timesDone\` (tried at all is meant: TRIED_IS_MEANT in tools/lib/plan-lint.ts)`,
            );
        if (ts.isCallExpression(n)) {
            const name = calleeName(n.expression);
            const builder = ts.isIdentifier(n.expression) ? builders.get(n.expression.text) : undefined;
            if (builder !== undefined) {
                const first = n.arguments[0];
                if (first) checkName(first, `${builder}(...)`);
            } else if (name !== undefined && PHASE_CALLS.get(name) === 'each')
                for (const a of n.arguments) checkName(a, `${name}(...)`);
            if (matchesReason(n) && !afterCodeCheck(n))
                problems.push(
                    `${where(n)}: ${n.getText(file)} matches a reason's text, which may be reworded: branch on \`last.code\``,
                );
        } else if (ts.isBinaryExpression(n)) {
            if (comparesReason(n) && !afterCodeCheck(n))
                problems.push(
                    `${where(n)}: ${n.getText(file)} matches a reason's text, which may be reworded: branch on \`last.code\``,
                );
            const op = n.operatorToken.kind;
            if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
                const text = ts.tokenToString(op);
                if (isPhaseAccess(n.left)) checkName(n.right, `.phase ${text}`);
                if (isPhaseAccess(n.right)) checkName(n.left, `.phase ${text}`);
            }
        } else if (isRawCombatFlag(n)) {
            problems.push(
                `${where(n)}: ${n.getText(file)} is the client's flag, which outlasts the fight: use \`inCombat\` of plans/lib/view.ts`,
            );
        } else if (n.kind === ts.SyntaxKind.RegularExpressionLiteral && !rewritesText(n)) {
            const text = n.getText(file);
            const slash = text.lastIndexOf('/');
            const re = new RegExp(text.slice(1, slash), text.slice(slash + 1).replace(/[gy]/g, ''));
            if (AXE_TRAP.every(item => re.test(item)))
                problems.push(`${where(n)}: ${text} matches both ${AXE_TRAP.map(i => `"${i}"`).join(' and ')}`);
        }
        ts.forEachChild(n, visit);
    };
    visit(file);
    return problems;
}
