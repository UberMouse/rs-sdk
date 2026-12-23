/** A loop's sleep that `wake` ends early. */
export class Wake {
    private woken = false;
    private end: (() => void) | null = null;

    readonly wake = (): void => {
        this.woken = true;
        this.end?.();
    };

    /** Waits until `deadline` (performance.now: a wall clock that steps back would hold the frames) or a wake, one since the last call included. Returns whether it was a wake. */
    async until(deadline: number): Promise<boolean> {
        const left = deadline - performance.now();
        if (!this.woken && left > 0) {
            await new Promise<void>(resolve => {
                const timer = setTimeout(resolve, left);
                this.end = () => {
                    clearTimeout(timer);
                    resolve();
                };
            });
            this.end = null;
        }
        const woken = this.woken && performance.now() < deadline;
        this.woken = false;
        return woken;
    }
}
