// A driver with every state it hands out shown to a watcher first.
import type { BotWorldState } from '../../../sdk/types';
import type { Driver } from '../interpret';

/** `d`, with `see` shown each state before the one who asked for it. */
export function watched(d: Driver, see: (s: BotWorldState) => void): Driver {
    const shown = (s: BotWorldState) => {
        see(s);
        return s;
    };
    return {
        state: () => shown(d.state()),
        nextTick: () => d.nextTick().then(shown),
        midTick: () => d.midTick(),
        send: action => d.send(action),
        scan: radius => d.scan(radius),
        log: (msg, data) => d.log(msg, data),
        screenshot: label => d.screenshot(label),
        noteBank: note => d.noteBank(note),
        robbed: owner => d.robbed(owner),
        now: () => d.now(),
    };
}
