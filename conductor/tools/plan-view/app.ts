// The plan viewer page: follows a bot's newest run (a plan, or a task run of its own) over /api/live,
// or shows a past one picked from the session list, and the bot in a live 3D world (rs-world). What it shows is in
// state.ts, a panel draws its part of it; this draws them all, and sets the page up.
import { getJson } from './api';
import { renderBot } from './bot-panel';
import { $, h } from './dom';
import { renderNow } from './now-panel';
import { phasePanel } from './phase-panel';
import { phaseTable } from './phase-table';
import { runHeader } from './run-header';
import type { BotInfo } from './server';
import { renderSessions } from './session-list';
import { sourcePanel, keepSource } from './source-panel';
import { initSplits } from './splits-panel';
import { loadSprites } from './sprites';
import {
    bot,
    follow,
    connected,
    live,
    viewing,
    schedule,
    drawWith,
    readHash,
    writeHash,
    connect,
    setFollow,
    ensurePhaseLog,
    setBot,
    openOn,
} from './state';
import { timeline } from './timeline';
import { loadWorld, renderWorld, initWorld } from './world-panel';

function render() {
    ensurePhaseLog();
    const follower = $<HTMLButtonElement>('follow');
    follower.setAttribute('aria-pressed', String(follow));
    $('conn').textContent = connected ? '' : 'reconnecting…';
    renderNow(viewing !== null && viewing === live ? viewing.run.runId : null, connected);
    renderSessions();
    renderMain();
    renderBot();
    // Its status reads the bot snapshot; the iframe stays put unless its source changes.
    renderWorld();
}

function renderMain() {
    const main = $('main');
    const scroll = main.querySelector('.source')?.scrollTop ?? null;
    const linesScroll = main.querySelector('.lines');
    const stick = linesScroll ? linesScroll.scrollTop + linesScroll.clientHeight >= linesScroll.scrollHeight - 4 : true;
    if (!viewing) {
        main.replaceChildren(h('p', { class: 'empty' }, bot ? 'No runs for this bot yet.' : 'No bots with run logs.'));
        return;
    }
    const run = viewing.run;
    // A task run of its own is one phase run: no timeline, phases or source to show.
    main.replaceChildren(
        ...(run.kind === 'plan'
            ? [runHeader(viewing), timeline(run), phaseTable(viewing), phasePanel(run), sourcePanel(viewing)]
            : [runHeader(viewing), phasePanel(run)]),
    );
    keepSource(main, scroll);
    const lines = main.querySelector('.lines');
    if (lines && stick) lines.scrollTop = lines.scrollHeight;
}

function initTip() {
    const tip = $('tip');
    document.addEventListener('pointermove', ev => {
        const el = (ev.target as Element | null)?.closest?.('[data-tip]');
        if (!el) {
            tip.hidden = true;
            return;
        }
        const [head, ...rest] = (el.getAttribute('data-tip') ?? '').split('\n');
        tip.replaceChildren(h('b', {}, head ?? ''), ...rest.map(r => h('div', {}, r)));
        tip.hidden = false;
        const gap = 14;
        const w = tip.offsetWidth;
        const left = ev.clientX + gap + w > innerWidth ? ev.clientX - gap - w : ev.clientX + gap;
        tip.style.left = `${Math.max(4, left)}px`;
        tip.style.top = `${ev.clientY + gap}px`;
    });
}

async function init() {
    drawWith(render);
    initTip();
    initSplits();
    loadSprites();
    $('follow').addEventListener('click', () => setFollow(!follow));
    initWorld();
    const select = $<HTMLSelectElement>('bot');
    let bots: BotInfo[] = [];
    try {
        bots = await getJson<BotInfo[]>('/api/bots');
    } catch (e) {
        $('main').replaceChildren(h('p', { class: 'empty' }, `Could not list bots: ${String(e)}`));
        return;
    }
    const hash = readHash();
    // Integration tests' throwaway bots go last, apart, so they don't bury the real ones.
    const real = bots.filter(b => !b.test);
    const tests = bots.filter(b => b.test);
    const first = bots.find(b => b.bot === hash.bot)?.bot ?? real[0]?.bot ?? bots[0]?.bot;
    const botOption = (b: BotInfo) =>
        h(
            'option',
            { value: b.bot, selected: b.bot === first },
            `${b.bot}${b.latest?.state === 'running' ? ' ▶' : ''} (${b.runs})`,
        );
    select.replaceChildren(
        ...real.map(botOption),
        ...(tests.length ? [h('optgroup', { label: 'Integration test bots' }, tests.map(botOption))] : []),
    );
    select.addEventListener('change', () => {
        setBot(select.value);
        connect(select.value);
        void loadWorld(select.value);
        writeHash();
        schedule();
    });
    if (!first) {
        schedule();
        return;
    }
    void loadWorld(first);
    await openOn(first, hash.run);
    connect(first);
    // Durations and the timeline's "now" move while a run runs.
    setInterval(() => {
        if (viewing?.run.state === 'running') schedule();
    }, 1000);
    schedule();
}

void init();
