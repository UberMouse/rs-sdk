// How often each guard, wait, refusal and fallback of a run really acted, by name (`TaskResult.ran`): one that is wired
// up wrong shows as a count that is missing, not as nothing at all. Names: conductor/docs/interruptible-tasks.md.

/** By name; the run that counts holds one. */
export class Ran {
    private readonly counts = new Map<string, number>();

    add(name: string, times = 1): void {
        this.counts.set(name, (this.counts.get(name) ?? 0) + times);
    }

    /** Adds what a run inside this one reported. */
    addAll(counts: Readonly<Record<string, number>> = {}): void {
        for (const [name, times] of Object.entries(counts)) this.add(name, times);
    }

    /** By name in order; `{}` for a run in which nothing acted. */
    report(): Record<string, number> {
        return Object.fromEntries([...this.counts].sort(([a], [b]) => (a < b ? -1 : 1)));
    }
}
