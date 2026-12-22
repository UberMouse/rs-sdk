import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Glob } from 'bun';
import { CLOSES_FOR_GOOD } from '../../lib/dialog-closes';
import { REPO_ROOT } from '../../lib/env';

const SCRIPTS = join(REPO_ROOT, 'server/content/scripts');
const read = (pattern: string) =>
    [...new Glob(pattern).scanSync(SCRIPTS)].map(f => readFileSync(join(SCRIPTS, f), 'utf8'));

/** Every script block by `[trigger,name]`. */
const blocks = new Map<string, { trigger: string; name: string; body: string }>();
for (const text of read('**/*.rs2')) {
    let block: { trigger: string; name: string; body: string } | undefined;
    for (const raw of text.split('\n')) {
        const line = raw.replace(/\/\/.*/, '');
        const head = /^\[(\w+),\s*([^\]]+)\](.*)/.exec(line);
        if (head) {
            const key = `${head[1]},${head[2]!.trim()}`;
            block = blocks.get(key) ?? { trigger: head[1]!, name: head[2]!.trim(), body: '' };
            block.body += `${head[3]}\n`;
            blocks.set(key, block);
        } else if (block) block.body += `${line}\n`;
    }
}

const npcs = new Map<string, Record<string, string>>();
for (const text of read('**/*.npc')) {
    let npc: Record<string, string> | undefined;
    for (const line of text.split('\n').map(l => l.trim())) {
        const eq = line.indexOf('=');
        if (line.startsWith('[')) npcs.set(line.slice(1, -1), (npc = {}));
        else if (npc && eq > 0) npc[line.slice(0, eq)] ??= line.slice(eq + 1);
    }
}

/** Ops that can close the chat while a script has more to say, or leave something behind that opens one. */
const CLOSERS =
    /\b(if_close|p_stopaction|p_clearpendingaction|p_op(npc|loc|obj|player)t?|if_openmain\w*|if_openside\w*|npc_queue|softtimer|settimer)\b|queue\*?\(/;

/** The blocks `body` jumps to, calls or queues. */
function* reached(body: string): Iterable<string> {
    for (const [, name] of body.matchAll(/[@~]\.?([\w:]+)/g))
        for (const trigger of ['proc', 'label']) if (blocks.has(`${trigger},${name}`)) yield `${trigger},${name}`;
}

/** Why the NPCs called `display` might close their chat and open it again; empty when they cannot. */
function closers(display: string): string[] {
    const ids = [...npcs].filter(([, c]) => c.name === display && Object.keys(c).some(k => /^op[1-5]$/.test(k)));
    const todo = [...blocks]
        .filter(
            ([, b]) =>
                /^(op|ap)npc[1-5u]?t?$/.test(b.trigger) &&
                ids.some(([id, c]) => b.name === id || (c.category && b.name === `_${c.category}`)),
        )
        .map(([key]) => key);
    if (!todo.length) return [`no Talk-to script for "${display}"`];
    const seen = new Set(todo);
    for (const key of todo) {
        for (const next of reached(blocks.get(key)!.body)) {
            if (!seen.has(next)) {
                seen.add(next);
                todo.push(next);
            }
        }
    }
    // A script whose last act is to open a shop has nothing left to say.
    const shopEnds = todo.every(key => !/~openshop_activenpc;\s*\S/.test(blocks.get(key)!.body));
    return todo.filter(key => CLOSERS.test(blocks.get(key)!.body) && !(shopEnds && key === 'proc,openshop_activenpc'));
}

describe('NPCs whose chat closes for good', () => {
    test("every listed NPC's scripts close the chat only by ending", () => {
        const wrong = [...CLOSES_FOR_GOOD].flatMap(n => (closers(n).length ? [[n, closers(n)]] : []));
        expect(wrong).toEqual([]);
    });
    test('NPCs seen to reopen are not listed, and the check finds why', () => {
        for (const name of ['Harold', 'King Narnode Shareen', 'Golrie', 'Holgart', 'Glough', 'Drezel', 'Luthas']) {
            expect(closers(name)).not.toEqual([]);
            expect(CLOSES_FOR_GOOD.has(name)).toBe(false);
        }
    });
});
