// A plan asks for what it needs ("the best axe", lib/intents.ts). One that wants a single item of a kind wraps its name in
// `exact(item, reason)`; this test finds the names that do not, where they are written as a string of their own (not in a
// pattern or as an object's key). The plans off the Iron Man route that still name items
// are in fixtures/named-tiers.json, a list that only gets shorter: `UPDATE_NAMED_TIERS=1 bun test
// conductor/test/named-tiers.test.ts` takes out what is gone and adds nothing.
import { describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Glob } from 'bun';
import ts from 'typescript';
import { exact, FAMILIES, type FamilyName, tiers } from '../lib/intents';
import { gameItems } from '../lib/item-props';

const ROOT = join(import.meta.dir, '..');
const FIXTURE = join(import.meta.dir, 'fixtures/named-tiers.json');

/** Every item of a family; of what is worn, the armour and what adds to a fight, not the quest clothes and tools. */
const KINDS = new Set([
    ...(Object.keys(FAMILIES) as FamilyName[]).filter(f => f !== 'gear').flatMap(f => tiers({ best: f })),
    ...gameItems()
        .filter(i => i.slot && i.slot !== 'weapon' && i.slot !== 'ammo')
        .filter(i => i.armour || i.slot === 'neck' || i.strength > 0)
        .map(i => i.name),
]);

const parse = (name: string, text: string) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
/** The item names written in a source outside `exact(...)`. */
function named(source: ts.SourceFile): string[] {
    const out = new Set<string>();
    const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'exact') return;
        if (ts.isStringLiteralLike(n) && KINDS.has(n.text)) out.add(n.text);
        ts.forEachChild(n, visit);
    };
    visit(source);
    return [...out].sort();
}

const files = ['plans', 'plans/lib', 'routes', 'lib/slayer'].flatMap(d =>
    [...new Glob('*.ts').scanSync(join(ROOT, d))].map(f => join(ROOT, d, f)),
);
const sources = new Map(files.map(f => [relative(ROOT, f), parse(f, readFileSync(f, 'utf8'))]));

/** The route's files, the plans of its legs and preps, and every plan module those import. */
const onRoute = (() => {
    const seen = new Set<string>();
    const add = (file: string): void => {
        const source = sources.get(file);
        if (!source || seen.has(file)) return;
        seen.add(file);
        for (const [, path] of source.text.matchAll(/from '@conductor\/((?:plans|routes)\/[^']+)'/g)) add(`${path}.ts`);
        for (const [, plan] of source.text.matchAll(/plan: '([^']+)'/g)) add(`plans/${plan}.ts`);
    };
    for (const f of sources.keys()) if (/^(routes\/ironman|lib\/slayer\/)/.test(f)) add(f);
    return seen;
})();

const names = (route: boolean) =>
    Object.fromEntries(
        [...sources]
            .filter(([f]) => onRoute.has(f) === route)
            .map(([f, s]) => [f, named(s)] as const)
            .filter(([, found]) => found.length > 0)
            .sort(([a], [b]) => (a < b ? -1 : 1)),
    );

describe('named tiers', () => {
    test('the route names an item of a kind only through exact(item, reason)', () => {
        expect(onRoute.size).toBeGreaterThan(80);
        expect(names(true)).toEqual({});
    });

    test('the plans off the route name no more than they did', () => {
        const now = names(false);
        const before: Record<string, string[]> = JSON.parse(readFileSync(FIXTURE, 'utf8'));
        if (process.env.UPDATE_NAMED_TIERS) {
            const left = Object.entries(before).map(([f, l]) => [f, l.filter(n => now[f]?.includes(n))] as const);
            const list = Object.fromEntries(left.filter(([, l]) => l.length > 0));
            writeFileSync(FIXTURE, `${JSON.stringify(list, null, 4)}\n`);
            return;
        }
        expect(now).toEqual(before);
    });

    test('a name is found in a list, a template and a comparison, and not inside exact()', () => {
        const source = "f(['Steel axe', `Trout`]); if (x === 'Iron arrow') y('Knife'); exact('Rune axe', 'why');";
        expect(named(parse('t.ts', source))).toEqual(['Iron arrow', 'Steel axe', 'Trout']);
    });

    test('exact gives the name back, and wants a reason', () => {
        expect(exact('Steel axe', 'the leg buys it')).toBe('Steel axe');
        expect(() => exact('Steel axe', ' ')).toThrow('Steel axe');
    });

    test('every kind of item has members in the game', () => {
        for (const f of Object.keys(FAMILIES) as FamilyName[]) expect(tiers({ best: f }).length, f).toBeGreaterThan(5);
    });
});
