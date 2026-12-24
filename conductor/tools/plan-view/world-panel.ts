// The 3D view: rs-world in a frame, following the bot over the engine's world feed.
import { getJson, q } from './api';
import { $, h } from './dom';
import { botSnap } from './state';
import type { WorldInfo } from './world';

/** Whether the 3D view is open; remembered per browser. */
const WORLD_OPEN_KEY = 'plan-view:world-open';
/** How often a feed that is not on is asked about again: an engine restart turns it on. */
const WORLD_RECHECK_MS = 15_000;
/** How long a hidden page keeps its connection to a server that isn't ours. */
const REMOTE_HIDDEN_MS = 30_000;
/** The page has been hidden that long: a remote feed is let go until it is looked at again. */
let worldUnwatched = false;
let worldOpen = true;
/** The world panel's bot, and what /api/world says of it. */
let worldBot: string | null = null;
let world: WorldInfo | null = null;
let worldError: string | null = null;
let worldTimer: ReturnType<typeof setTimeout> | null = null;

function readWorldOpen(): boolean {
    try {
        return localStorage.getItem(WORLD_OPEN_KEY) !== 'false';
    } catch {
        return true;
    }
}
function setWorldOpen(open: boolean) {
    worldOpen = open;
    try {
        localStorage.setItem(WORLD_OPEN_KEY, String(open));
    } catch {
        // storage blocked: open for this page only
    }
    renderWorld();
}

/** The 3D view's height in px, dragged by its handle; remembered per browser. */
const WORLD_HEIGHT_KEY = 'plan-view:world-height';
/** Matches .world-frame's min-height. */
const WORLD_MIN_HEIGHT = 240;
/** How far one arrow key press moves the handle. */
const WORLD_KEY_STEP = 40;

/** Sets the frame's height (clamped), or back to the stylesheet's default when null. */
function applyWorldHeight(px: number | null) {
    const frame = $('world-frame');
    frame.style.height = px === null ? '' : `${Math.max(WORLD_MIN_HEIGHT, Math.round(px))}px`;
}
function saveWorldHeight() {
    const px = $('world-frame').style.height;
    try {
        if (px) localStorage.setItem(WORLD_HEIGHT_KEY, String(parseInt(px, 10)));
        else localStorage.removeItem(WORLD_HEIGHT_KEY);
    } catch {
        // storage blocked: this height lasts for this page only
    }
}
function readWorldHeight(): number | null {
    try {
        const n = Number(localStorage.getItem(WORLD_HEIGHT_KEY));
        return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
        return null;
    }
}

/** The handle under the frame: drag (or arrow keys) to resize, double-click to reset. */
function initWorldResize() {
    const frame = $('world-frame');
    const handle = $('world-resize');
    applyWorldHeight(readWorldHeight());
    let drag: { y: number; height: number } | null = null;
    handle.addEventListener('pointerdown', ev => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        handle.setPointerCapture(ev.pointerId);
        drag = { y: ev.clientY, height: frame.getBoundingClientRect().height };
        frame.classList.add('resizing');
        handle.classList.add('active');
    });
    handle.addEventListener('pointermove', ev => {
        if (drag) applyWorldHeight(drag.height + ev.clientY - drag.y);
    });
    const end = () => {
        if (!drag) return;
        drag = null;
        frame.classList.remove('resizing');
        handle.classList.remove('active');
        saveWorldHeight();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', () => {
        applyWorldHeight(null);
        saveWorldHeight();
    });
    handle.addEventListener('keydown', ev => {
        const step = ev.key === 'ArrowDown' ? WORLD_KEY_STEP : ev.key === 'ArrowUp' ? -WORLD_KEY_STEP : 0;
        if (!step) return;
        ev.preventDefault();
        applyWorldHeight(frame.getBoundingClientRect().height + step);
        saveWorldHeight();
    });
}

/** rs-world, served by the viewer, streaming the engine's feed and following the bot. */
const worldSrc = (w: WorldInfo) => `/rs-world/?${q({ live: w.feed, follow: w.follow })}`;

export async function loadWorld(name: string) {
    if (worldTimer) clearTimeout(worldTimer);
    worldTimer = null;
    if (worldBot !== name) {
        worldBot = name;
        world = null;
        worldError = null;
        renderWorld();
    }
    try {
        const w = await getJson<WorldInfo>(`/api/world?${q({ bot: name })}`);
        if (worldBot !== name) return;
        world = w;
        worldError = null;
    } catch (e) {
        if (worldBot !== name) return;
        worldError = String(e);
    }
    // A remote server's answer is a rule of ours, not a probe: asking again changes nothing.
    if (world?.status !== 'on' && !world?.remote) worldTimer = setTimeout(() => void loadWorld(name), WORLD_RECHECK_MS);
    renderWorld();
}

/** The world panel's one line: what it follows, or why it shows nothing. */
function worldStatus(isolated: boolean): string {
    if (!worldBot) return '';
    if (worldError) return `Can't tell where ${worldBot} is: ${worldError}`;
    if (!world) return 'Asking the engine for its world feed…';
    if (world.status !== 'on') return `No 3D view: ${world.message ?? world.status}`;
    if (!isolated)
        return 'No 3D view: this page is not cross-origin isolated. Open the viewer at http://localhost or 127.0.0.1.';
    // The bot panel's observer knows whether a game client plays the bot now.
    if (botSnap && botSnap.status !== 'live')
        return `Not in the game now (${botSnap.status}): the view follows ${world.follow} once a client logs in`;
    return `Following ${world.follow} over ${world.feed}`;
}

/** Below this width rs-world's player list covers the player it follows. */
const NARROW_WORLD_PX = 600;
/** Folds rs-world's player list once it is drawn (it has no setting for it); a tap on it opens it again. */
function foldPlayerList(frame: HTMLElement) {
    const view = frame.querySelector('iframe');
    const timer = setInterval(() => {
        const list = view?.contentDocument?.querySelector<HTMLElement>('.live-header');
        if (list) list.click();
        if (list || !view?.isConnected) clearInterval(timer);
    }, 500);
}

function setWorldUnwatched(unwatched: boolean) {
    if (worldUnwatched === unwatched) return;
    worldUnwatched = unwatched;
    renderWorld();
}

/** Lets a remote feed go while nobody looks at the page. */
function initWorldWatch() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
        clearTimeout(timer);
        if (document.hidden) timer = setTimeout(() => setWorldUnwatched(true), REMOTE_HIDDEN_MS);
        else setWorldUnwatched(false);
    };
    document.addEventListener('visibilitychange', watch);
    watch();
}

export function renderWorld() {
    const toggle = $<HTMLButtonElement>('world-toggle');
    const status = $('world-status');
    const tab = $<HTMLAnchorElement>('world-tab');
    const frame = $('world-frame');
    toggle.setAttribute('aria-pressed', String(worldOpen));
    // rs-world shares memory with its workers, which only a cross-origin isolated page may: the
    // server sends the headers, but a browser isolates only a secure context (https or localhost).
    const isolated = window.crossOriginIsolated;
    /** The world to show: its feed is on and the page can run rs-world. */
    const ready = world?.status === 'on' && isolated ? world : null;
    status.textContent = worldStatus(isolated);
    tab.hidden = !ready;
    if (world) tab.href = worldSrc(world);
    // With the frame shown the bot panel sits beside it; without, it runs down beside the plan.
    $('content').classList.toggle('world-shown', worldOpen && !!ready);
    if (!worldOpen || !ready || (ready.remote && worldUnwatched)) {
        // Unloading it stops the renderer and closes its feed connection.
        frame.replaceChildren();
        frame.hidden = true;
        $('world-resize').hidden = true;
        return;
    }
    frame.hidden = false;
    $('world-resize').hidden = false;
    const src = worldSrc(ready);
    if (frame.querySelector('iframe')?.dataset.src === src) return;
    frame.replaceChildren(h('iframe', { src, 'data-src': src, title: `${ready.follow} in the game world (rs-world)` }));
    if (frame.clientWidth < NARROW_WORLD_PX) foldPlayerList(frame);
}

export function initWorld() {
    worldOpen = readWorldOpen();
    $('world-toggle').addEventListener('click', () => setWorldOpen(!worldOpen));
    initWorldResize();
    initWorldWatch();
}
