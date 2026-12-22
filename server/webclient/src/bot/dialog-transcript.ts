import IfType, { ButtonType } from '#/config/IfType.js';

// Chat pages the server passes within one tick (a continue sent ahead of its page) are never opened on the client:
// the server sends IF_OPENCHAT once a tick, for the page it ends on. Their lines still arrive, as IF_SETTEXT, one page
// after another, and this puts them back together for the dialog history.

const chat = new WeakMap<object, boolean>();
/** Whether the interface is a chat page: it has a "Click here to continue" button. */
function isChatPage(root: number): boolean {
    const com = IfType.list[root];
    if (!com) return false;
    let known = chat.get(com);
    if (known === undefined) {
        const has = (id: number, depth: number): boolean => {
            const c = IfType.list[id];
            if (!c || depth > 10) return false;
            return c.buttonType === ButtonType.BUTTON_CONTINUE || !!c.children?.some(child => has(child, depth + 1));
        };
        known = has(root, 0);
        chat.set(com, known);
    }
    return known;
}

/** The page whose lines are arriving. */
export class DialogTranscript {
    private root = -1;
    private readonly lines = new Map<number, string>();

    /** Notes a line set on `comId`; returns the lines of the page before it when this one starts another. */
    set(comId: number, text: string): string[] | null {
        const com = IfType.list[comId];
        if (!com || !isChatPage(com.layerId)) return null;
        const done = com.layerId !== this.root || this.lines.has(comId) ? this.take() : null;
        this.root = com.layerId;
        this.lines.set(comId, text);
        return done;
    }

    /**
     * Ends the page arriving and returns its lines. `opened`: the interface the server has just opened, whose page is
     * the one showing and is read from the interface instead.
     */
    take(opened = -1): string[] | null {
        const lines = this.root === opened ? [] : [...this.lines].sort((a, b) => a[0] - b[0]).map(([, t]) => t);
        this.lines.clear();
        this.root = -1;
        const clean = lines.map(t => t.trim().replace(/@\w{3}@/g, '')).filter(t => t && t !== 'Click here to continue');
        return clean.length > 0 ? clean : null;
    }
}
