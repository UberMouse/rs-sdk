// Guards for deleting generated files: refuseSymlink (used by render.ts writeFiles) and stalePages, with the
// Pages the wiki/npcs, wiki/shops and wiki/items generators return.
import { existsSync, lstatSync, readdirSync } from 'fs';
import { join } from 'path';
import { ROOT } from './paths';
import { cmp } from './util';

/** Throws when `dir` is a symlink (a dangling one too), since deleting through it would delete wherever it points. */
export function refuseSymlink(dir: string): void {
    // lstat, not exists: a dangling link is still a link.
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new Error(`${dir} is a symlink; stale files are removed only from a real folder`);
}

/** A folder's README.md is placed by hand, never generated, so it is never stale. */
const README = 'README.md';

/** What a generator would write (repo-relative path -> content) and the pages it would remove (repo-relative). */
export interface Pages {
    files: Map<string, string>;
    stale: string[];
}

/**
 * The `.md` files in the repo-relative folder `dir` under `root` not among `files`' paths, README.md aside, as
 * repo-relative paths, sorted; none when the folder is missing. For the generators of wiki/npcs, wiki/shops
 * and wiki/items, whose pages are all generated. It throws when `dir` is a symlink or `files` holds an empty
 * slug (`<dir>/.md`), which names no page.
 */
export function stalePages(dir: string, files: ReadonlyMap<string, string>, root: string = ROOT): string[] {
    const at = join(root, dir);
    refuseSymlink(at);
    if (files.has(`${dir}/.md`)) throw new Error(`a page with an empty slug (.md) was generated in ${dir}`);
    if (!existsSync(at)) return [];
    return readdirSync(at)
        .filter(f => f.endsWith('.md') && f !== README && !files.has(`${dir}/${f}`))
        .map(f => `${dir}/${f}`)
        .sort(cmp);
}
