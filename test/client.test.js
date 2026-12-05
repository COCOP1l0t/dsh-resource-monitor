import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
let definition;
// Capture the actual module factory. Do not render or emulate React/the DOM.
const context = vm.createContext({
  window: { __ModuleLoader__: { load(value) { definition = value; } } },
  URL,
});
new vm.Script(source, { filename: 'client.js' }).runInContext(context, { timeout: 1000 });
const plugin = definition.factory(() => { throw new Error('Pure logic must not import React'); });
const { dictionaries, createStore, createSnapshotProbe, health, ratio, percent, bytes, rate, capacityLabel,
  sortedProcesses, processView, createCopyFeedback, sectionFresh, capacityView, appendSample, sparkPath, interval, capacityInterval } = plugin.internals;
const t = (key, params = {}) => dictionaries.en[key].replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
const plain = (value) => JSON.parse(JSON.stringify(value));
const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

function snapshot(sampledAt = 100000, extra = {}) {
  return {
    schemaVersion: 1, sampledAt,
    host: { hostname: 'host', platform: 'linux', cpuCount: 4, uptimeSeconds: 300 },
    cpu: { percent: 12.5, cores: [{ id: 0, percent: null }], load: [0, 0, 0] },
    memory: { usedBytes: 1024, totalBytes: 4096 },
    disks: { readBytesPerSecond: 4, writeBytesPerSecond: 5 },
    network: { receiveBytesPerSecond: 6, transmitBytesPerSecond: 7 },
    processes: null, capacities: [], errors: [], diagnostics: { sampleDurationMs: 1 }, ...extra,
  };
}

function harness({ visible = true, now = 100000 } = {}) {
  let clock = now;
  let isVisible = visible;
  let serial = 0;
  const timers = new Map();
  const visibilityListeners = new Set();
  const requests = [];
  let concurrent = 0;
  let maximum = 0;
  const env = {
    now: () => clock,
    visible: () => isVisible,
    baseURI: () => 'https://example.test/team/dsh/',
    AbortController,
    setTimeout(fn, delay) { const id = ++serial; timers.set(id, { at: clock + delay, fn }); return id; },
    clearTimeout(id) { timers.delete(id); },
    onVisibility(fn) { visibilityListeners.add(fn); return () => visibilityListeners.delete(fn); },
    fetch(url, options) {
      concurrent += 1;
      maximum = Math.max(maximum, concurrent);
      return new Promise((resolve, reject) => {
        let finished = false;
        function finish(callback) {
          if (finished) return;
          finished = true;
          concurrent -= 1;
          options.signal.removeEventListener('abort', abort);
          callback();
        }
        function abort() { finish(() => reject(new Error('aborted'))); }
        options.signal.addEventListener('abort', abort, { once: true });
        requests.push({
          url, options,
          resolve(data = snapshot(clock), status = 200) { finish(() => resolve({ ok: status >= 200 && status < 300, status, json: async () => data })); },
          reject() { finish(() => reject(new Error('offline'))); },
        });
      });
    },
  };
  const store = createStore(env);
  return {
    env, store, requests, timers, visibilityListeners,
    get now() { return clock; },
    get maximum() { return maximum; },
    async tick(ms) {
      const target = clock + ms;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        clock = next[1].at;
        next[1].fn();
        await settle();
      }
      clock = target;
      await settle();
    },
    async visibility(next) { isVisible = next; for (const fn of visibilityListeners) fn(); await settle(); },
  };
}

test('read-only inspection probes authenticated transport without altering hidden UI state', async () => {
  const h = harness({ visible: false });
  h.env.baseURI = () => 'https://example.test/team/dsh/?private=value#route';
  const probe = createSnapshotProbe(h.env);
  const before = h.store.getSnapshot();
  const resultPromise = probe.snapshot({ detail: true, sort: 'memory' });
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url.href, 'https://example.test/team/dsh/api/resource-monitor/snapshot?detail=1&sort=memory');
  assert.equal(h.requests[0].options.credentials, 'same-origin');
  assert.equal(h.requests[0].options.method, 'GET');
  h.requests[0].resolve(snapshot());
  const result = await resultPromise;
  assert.equal(result.httpStatus, 200);
  assert.equal(result.baseURI, 'https://example.test/team/dsh/');
  assert.equal(result.snapshot.schemaVersion, 1);
  assert.equal(h.store.getSnapshot(), before);
  assert.equal(h.store.getSnapshot().open, false);
  assert.equal(h.store.getSnapshot().hidden, true);
  assert.equal(h.store.getSnapshot().data, null);
  assert.equal(h.timers.size, 0);
  const defaultPromise = probe.snapshot();
  assert.equal(h.requests[1].url.search, '?detail=0&sort=cpu');
  h.requests[1].resolve(null, 403);
  assert.deepEqual(plain(await defaultPromise), { httpStatus: 403, baseURI: result.baseURI, snapshot: null, error: 'http' });
  probe.dispose();
  h.store.dispose();
});

test('read-only inspection honors timeout, outer cancellation and unload cleanup', async () => {
  const h = harness({ visible: false });
  const probe = createSnapshotProbe(h.env);
  const timeoutPromise = probe.snapshot();
  await h.tick(8000);
  assert.equal(h.requests[0].options.signal.aborted, true);
  assert.equal((await timeoutPromise).error, 'timeout');
  const outer = new AbortController();
  const cancelledPromise = probe.snapshot({}, outer.signal);
  outer.abort();
  assert.equal((await cancelledPromise).error, 'cancelled');
  assert.equal(h.requests[1].options.signal.aborted, true);
  const count = h.requests.length;
  assert.equal((await probe.snapshot({}, outer.signal)).error, 'cancelled');
  assert.equal(h.requests.length, count);
  const unloadPromise = probe.snapshot();
  probe.dispose();
  assert.equal((await unloadPromise).error, 'cancelled');
  assert.equal(h.timers.size, 0);
  assert.equal(h.store.getSnapshot().data, null);
  await assert.rejects(() => probe.snapshot({ sort: 'invalid' }), /Invalid/);
  h.store.dispose();
});

test('lazy self-contained module, matching slot seats, no private modules or global application', () => {
  assert.equal(definition.id, '@cocop1l0t/dsh-resource-monitor');
  assert.deepEqual(plain(plugin.inject), ['slots', 'locale']);
  assert.match(source, /const React = require\('react'\)/);
  assert.equal((source.match(/require\(/g) || []).length, 1);
  assert.doesNotMatch(source, /react-dom|createPortal|document\.body|innerHTML|localStorage|sessionStorage|setInterval\(/);
  assert.match(source, /ctx\.slots\.inject\('conversation\.session\.header\.utilities'/);
  assert.match(source, /name: 'conversation\.session\.header\.utilities', id: 'resource-monitor-strip', order: -10/);
  assert.doesNotMatch(source, /ctx\.slots\.inject\('conversation\.(?:composer|input)\.dock'/);
  assert.match(source, /ctx\.slots\.inject\('shell\.overlay'/);
  assert.doesNotMatch(source, /sidebar|shell\.navigation/);
  const dock = source.slice(source.indexOf('function Dock()'), source.indexOf('function Cpu('));
  assert.doesNotMatch(dock, /network|receive|transmit/);
  assert.match(source, /React\.useSyncExternalStore\(store\.subscribe, store\.getSnapshot/);
  assert.match(source, /React\.useSyncExternalStore\(localeSubscribe, localeSnapshot/);
  assert.match(source, /ctx\.effect\(\(\) => \(\) => store\.dispose\(\)/);
});

test('native overlay dialog has title, Escape, backdrop guard, focus containment and return', () => {
  assert.match(source, /dialog\.showModal\(\)/);
  assert.match(source, /if \(dialog\.open\) dialog\.close\(\)/);
  assert.match(source, /returnTo\?\.isConnected.*returnTo\.focus/);
  assert.match(source, /closeRef\.current\?\.focus/);
  assert.match(source, /onCancel:.*store\.setOpen\(false\)/);
  assert.match(source, /backdropDown\.current && outside\(event\)/);
  assert.match(source, /'aria-labelledby': titleId, 'aria-describedby': descriptionId/);
  assert.match(source, /'aria-sort': state\.sort === sort \? 'descending' : 'none'/);
});

test('styles use only the approved host aliases and no literal colors', () => {
  const css = source.slice(source.indexOf('const DOCK_CSS'), source.indexOf('    return {\n      inject:'));
  const permitted = new Set(['bg-base', 'bg-layer-1', 'bg-layer-2', 'bg-mask-2', 'border-l1', 'border-l2',
    'brand-primary', 'label-primary', 'label-secondary', 'state-error-primary', 'state-idle-primary', 'state-success-primary', 'state-warn-primary']);
  for (const match of css.matchAll(/--dsw-alias-([a-z0-9-]+)/g)) assert.ok(permitted.has(match[1]), match[0]);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|:\s*(?:white|black|red|blue|green|gray|grey)\s*[;}]/i);
  // The opaque bg-overlay surface would grey out the whole page; the scrim is a light mask.
  assert.match(css, /\.dshr-dialog::backdrop\{background:var\(--dsw-alias-bg-mask-2\)/);
  assert.doesNotMatch(css, /bg-overlay/);
  assert.match(css, /\.dshr-dialog\{box-shadow:var\(--dsw-elevation-prominent,none\)\}/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.dshr-dialog\[open\],\.dshr-dialog::backdrop\{animation:none\}/);
  assert.match(css, /\.dshr-dialog\{[^}]*pointer-events:auto/);
  assert.match(css, /\.dshr-dialog::backdrop\{[^}]*pointer-events:auto/);
});

test('read-only status reports only its own dialog styles and accessible title', () => {
  const diagnostic = source.slice(source.indexOf('async query(method, input, outer)'), source.indexOf('function useLocale()'));
  assert.match(diagnostic, /getComputedStyle\(element\)/);
  assert.match(diagnostic, /getComputedStyle\(element, '::backdrop'\)/);
  assert.match(diagnostic, /element\.querySelector\('h1'\)/);
  assert.match(diagnostic, /titleText: title\?\.textContent/);
  assert.match(diagnostic, /pointerEvents: style\.pointerEvents, display: style\.display/);
  assert.doesNotMatch(diagnostic, /document\.querySelector|document\.getElementById|showModal|\.close\(|setOpen|\.style\s*=/);
});

test('flat English/Chinese dictionaries agree and cover literal translation keys', () => {
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.zh).sort());
  for (const [key, value] of Object.entries(dictionaries.en)) {
    assert.equal(typeof value, 'string', key);
    assert.equal(typeof dictionaries.zh[key], 'string', key);
    assert.deepEqual((value.match(/\{\w+\}/g) || []).sort(), (dictionaries.zh[key].match(/\{\w+\}/g) || []).sort(), key);
  }
  for (const match of source.matchAll(/\bt\('([^']+)'/g)) assert.ok(match[1] in dictionaries.en, match[1]);
  assert.match(source, /ctx\.locale\.register\('resource-monitor', 'en', dictionaries\.en\)/);
  assert.match(source, /ctx\.locale\.register\('resource-monitor', 'zh', dictionaries\.zh\)/);
  assert.equal(dictionaries.en.mountScope, 'Capacity source: mount (statfs)');
  assert.equal(dictionaries.zh.mountScope, '容量来源: 挂载 (statfs)');
  assert.equal(dictionaries.en.diskScope, 'Scope: local block devices');
  assert.equal(dictionaries.zh.diskScope, '范围: 本地块设备');
  // Terse key-value copy: no sentence punctuation in any visible string.
  for (const [key, value] of Object.entries(dictionaries.zh)) assert.doesNotMatch(value, /[。；]/, key);
  for (const [key, value] of Object.entries(dictionaries.en)) if (!['history', 'timelineAria', 'expand'].includes(key)) assert.doesNotMatch(value, /\.(\s|$)|;/, key);
});

test('formatters distinguish missing, zero, overall CPU and multicore process CPU', () => {
  for (const unknown of [null, undefined, NaN, Infinity, -1, '0']) {
    assert.equal(percent(unknown, t), '—');
    assert.equal(bytes(unknown, t), '—');
    assert.equal(rate(unknown, t), '—');
  }
  assert.equal(percent(0, t), '0.0%');
  assert.equal(percent(240.2, t), '100.0%');
  assert.equal(percent(240.2, t, false), '240.2%');
  assert.equal(bytes(0, t), '0 B');
  assert.equal(bytes(1024 ** 3 * 1.5, t), '1.5 GiB');
  assert.equal(rate(1024, t), '1.0 KiB/s');
  assert.equal(ratio(null, 100), null);
  assert.equal(ratio(0, 0), null);
  assert.equal(ratio(40, 100), 40);
  assert.equal(ratio(200, 100), 100);
  assert.equal(capacityLabel({ labelKey: 'system', path: '/' }, t), 'System');
  assert.equal(capacityLabel({ labelKey: 'ceph', label: 'Team Ceph', path: '/mnt' }, t), 'Team Ceph');
  assert.equal(capacityLabel({ labelKey: 'unknown', path: '/mnt' }, t), '/mnt');
});

test('processes sort without mutation, put unknown last, keep multicore CPU, and cap at 20', () => {
  const items = [{ pid: 1, cpuPercent: null, rssBytes: 200 }, { pid: 2, cpuPercent: 300, rssBytes: 100 }, { pid: 3, cpuPercent: 0, rssBytes: 400 }];
  assert.deepEqual(plain(sortedProcesses(items, 'cpu')).map((item) => item.pid), [2, 3, 1]);
  assert.deepEqual(plain(sortedProcesses(items, 'memory')).map((item) => item.pid), [3, 1, 2]);
  assert.deepEqual(items.map((item) => item.pid), [1, 2, 3]);
  assert.equal(sortedProcesses(Array.from({ length: 30 }, (_, pid) => ({ pid, cpuPercent: pid })), 'cpu').length, 20);
});

test('history is a bounded 60-second memory buffer; gaps never turn into zero usage', () => {
  let history = [];
  for (let i = 0; i < 40; i += 1) history = appendSample(history, snapshot(100000 + i * 2000));
  assert.equal(history.length, 31);
  assert.equal(history[0].at, 118000);
  history = appendSample(history, snapshot(178000, { cpu: { percent: null } }));
  assert.equal(history.length, 31);
  assert.equal(history[30].cpu, null);
  assert.equal(appendSample(history, snapshot(100000)), history);
  assert.equal(appendSample(history, snapshot(300000)).length, 1);
  const path = sparkPath([{ at: 1000, cpu: 0 }, { at: 3000, cpu: 100 }, { at: 5000, cpu: null }, { at: 7000, cpu: 50 }], 'cpu', 100, 7000);
  assert.equal((path.match(/M/g) || []).length, 2);
  assert.match(path, /L/);
  assert.doesNotMatch(path, /NaN|Infinity/);
  assert.equal(sparkPath(history, 'cpu', 100, 400000), '');
});

test('failed sections break history instead of plotting fallback values as fresh', () => {
  const history = appendSample([], snapshot(100000, { errors: [{ section: 'cpu', message: 'read failed' }, { section: 'disks', message: 'read failed' }] }));
  assert.equal(history[0].cpu, null);
  assert.equal(history[0].read, null);
  assert.equal(history[0].write, null);
  assert.equal(history[0].memory, 25);
  assert.equal(history[0].receive, 6);
  assert.match(source, /stale: sectionFailed\(state\.data, 'cpu'\)/);
  assert.match(source, /className: 'dshr-cores', tabIndex: 0, role: 'region'/);
});

test('host clock offset/reset does not fabricate staleness or reject future samples', async () => {
  const h = harness();
  h.store.mountDock();
  h.requests[0].resolve(snapshot(1000));
  await settle();
  assert.equal(health(h.store.getSnapshot()), 'live');
  await h.tick(2000);
  h.requests[1].resolve(snapshot(3000));
  await settle();
  assert.equal(health(h.store.getSnapshot()), 'live');
  await h.tick(2000);
  h.requests[2].resolve(snapshot(500));
  await settle();
  assert.equal(h.store.getSnapshot().data.sampledAt, 500);
  assert.equal(h.store.getSnapshot().history.length, 1);
  assert.equal(health(h.store.getSnapshot()), 'live');
  // A responsive server repeating the same cached sample must still become stale.
  for (let i = 0; i < 3; i += 1) {
    await h.tick(2000);
    h.requests[h.requests.length - 1].resolve(snapshot(500));
    await settle();
  }
  assert.equal(health(h.store.getSnapshot()), 'stale');
  h.store.dispose();
});

test('all dock instances share one mount-aware, same-origin fetch and teardown', async () => {
  const h = harness();
  assert.equal(h.requests.length, 0);
  assert.equal(health(h.store.getSnapshot()), 'loading');
  const stop1 = h.store.mountDock();
  const stop2 = h.store.mountDock();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url.href, 'https://example.test/team/dsh/api/resource-monitor/snapshot?detail=0&sort=cpu');
  assert.equal(h.requests[0].options.credentials, 'same-origin');
  assert.equal(h.requests[0].options.method, 'GET');
  assert.equal(h.requests[0].options.cache, 'no-store');
  h.requests[0].resolve();
  await settle();
  assert.equal(health(h.store.getSnapshot()), 'live');
  await h.tick(1999);
  assert.equal(h.requests.length, 1);
  await h.tick(1);
  assert.equal(h.requests.length, 2);
  stop1();
  assert.equal(h.requests[1].options.signal.aborted, false);
  stop2();
  assert.equal(h.requests[1].options.signal.aborted, true);
  await settle();
  assert.equal(h.timers.size, 0);
  assert.equal(h.visibilityListeners.size, 0);
  assert.equal(h.maximum, 1);
  h.store.dispose();
});

test('detail/sort requests coalesce without overlap and closing fetches detail=0', async () => {
  const h = harness();
  const stop = h.store.mountDock();
  h.store.setOpen(true);
  h.store.setSort('memory');
  h.store.setSort('cpu');
  h.store.setSort('memory');
  assert.equal(h.requests.length, 1);
  h.requests[0].resolve();
  await settle();
  await h.tick(0);
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].url.search, '?detail=1&sort=memory');
  h.requests[1].resolve(snapshot(h.now, { processes: { sampledAt: h.now, sort: 'memory', total: 0, items: [] } }));
  await settle();
  assert.equal(h.store.getSnapshot().detailPending, false);
  h.store.setOpen(false);
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[2].url.searchParams.get('detail'), '0');
  assert.equal(h.maximum, 1);
  stop();
  h.store.dispose();
  await settle();
});

test('overlay registration alone is idle; open overlay survives dock removal and cleans up', async () => {
  const h = harness();
  const overlayStop = h.store.mountOverlay();
  assert.equal(h.requests.length, 0);
  const dockStop = h.store.mountDock();
  h.requests[0].resolve();
  await settle();
  h.store.setOpen(true);
  h.requests[1].resolve();
  await settle();
  dockStop();
  assert.equal(h.store.inspect().polling, true);
  overlayStop();
  await settle();
  assert.equal(h.store.getSnapshot().open, false);
  assert.equal(h.store.inspect().polling, false);
  assert.equal(h.timers.size, 0);
  h.store.dispose();
});

test('hidden page aborts and suspends, then resumes; timeouts retain stale last sample', async () => {
  const h = harness();
  h.store.mountDock();
  h.requests[0].resolve();
  await settle();
  await h.tick(2000);
  await h.visibility(false);
  assert.equal(h.requests[1].options.signal.aborted, true);
  assert.equal(h.timers.size, 0);
  await h.tick(20000);
  assert.equal(h.requests.length, 2);
  await h.visibility(true);
  assert.equal(h.requests.length, 3);
  assert.equal(health(h.store.getSnapshot()), 'stale');
  await h.tick(8000);
  assert.equal(h.requests[2].options.signal.aborted, true);
  assert.equal(h.store.getSnapshot().error.kind, 'timeout');
  assert.equal(h.store.getSnapshot().data.cpu.percent, 12.5);
  assert.equal(health(h.store.getSnapshot()), 'stale');
  await h.tick(2000);
  assert.equal(h.requests.length, 4);
  assert.equal(h.maximum, 1);
  h.store.dispose();
  await settle();
  assert.equal(h.timers.size, 0);
  assert.equal(h.visibilityListeners.size, 0);
});

test('initial hidden page stays idle until visible', async () => {
  const h = harness({ visible: false });
  h.store.mountDock();
  assert.equal(h.requests.length, 0);
  assert.equal(health(h.store.getSnapshot()), 'paused');
  await h.visibility(true);
  assert.equal(h.requests.length, 1);
  h.store.dispose();
  await settle();
});

test('auth failure pauses until retry or visible and never clears an existing sample', async () => {
  const h = harness();
  h.store.mountDock();
  h.requests[0].resolve();
  await settle();
  await h.tick(2000);
  h.requests[1].resolve(null, 403);
  await settle();
  assert.equal(h.store.getSnapshot().error.kind, 'auth');
  assert.equal(health(h.store.getSnapshot()), 'stale');
  await h.tick(60000);
  assert.equal(h.requests.length, 2);
  h.store.retry();
  assert.equal(h.requests.length, 3);
  assert.equal(h.store.getSnapshot().error.kind, 'auth');
  h.requests[2].resolve(null, 401);
  await settle();
  await h.visibility(false);
  await h.visibility(true);
  assert.equal(h.requests.length, 4);
  h.requests[3].resolve(snapshot(h.now));
  await settle();
  assert.equal(h.store.getSnapshot().error, null);
  assert.equal(health(h.store.getSnapshot()), 'live');
  h.store.dispose();
});

test('HTTP/schema failures retain values and show stable failure instead of flashing loading', async () => {
  const h = harness();
  h.store.mountDock();
  h.requests[0].resolve(null, 500);
  await settle();
  assert.equal(health(h.store.getSnapshot()), 'failed');
  await h.tick(2000);
  assert.equal(health(h.store.getSnapshot()), 'failed');
  h.requests[1].resolve(snapshot(h.now));
  await settle();
  await h.tick(2000);
  h.requests[2].resolve({ schemaVersion: 2, sampledAt: h.now });
  await settle();
  assert.equal(h.store.getSnapshot().error.kind, 'schema');
  assert.equal(health(h.store.getSnapshot()), 'stale');
  assert.equal(h.store.getSnapshot().data.schemaVersion, 1);
  h.store.dispose();
});

test('configured cadence updates polling; stale threshold scales and default remains 2s/60s', async () => {
  const h = harness();
  assert.equal(interval(null), 2000);
  assert.equal(capacityInterval(null), 60000);
  h.store.mountDock();
  h.requests[0].resolve(snapshot(h.now, { settings: { sampleIntervalMs: 10000, capacityIntervalMs: 120000 } }));
  await settle();
  assert.equal(interval(h.store.getSnapshot().data), 10000);
  assert.equal(capacityInterval(h.store.getSnapshot().data), 120000);
  await h.tick(9999);
  assert.equal(h.requests.length, 1);
  assert.equal(health({ ...h.store.getSnapshot(), now: h.now }), 'live');
  await h.tick(1);
  assert.equal(h.requests.length, 2);
  h.store.dispose();
  await settle();
});

test('disposal aborts inflight work and drops timers/listeners, including StrictMode-like remount', async () => {
  const h = harness();
  const release = h.store.mountDock();
  release();
  const nextRelease = h.store.mountDock();
  await settle();
  await h.tick(0);
  assert.equal(h.requests.length, 2);
  h.requests[1].resolve(snapshot(h.now));
  await settle();
  assert.equal(health(h.store.getSnapshot()), 'live');
  let notifications = 0;
  h.store.subscribe(() => { notifications += 1; });
  h.store.dispose();
  nextRelease();
  await h.tick(100000);
  assert.equal(notifications, 0);
  assert.equal(h.requests.length, 2);
  assert.equal(h.timers.size, 0);
  assert.equal(h.visibilityListeners.size, 0);
});


test('history spans a minute at 1s, 2s and 250ms cadences without a fixed thirty-point label', () => {
  for (const cadence of [1000, 2000, 250]) {
    let history = [];
    for (let at = 0; at <= 120_000; at += cadence) history = appendSample(history, snapshot(at, { settings: { sampleIntervalMs: cadence } }));
    assert.equal(history.length, 60_000 / cadence + 1);
    assert.equal(history.at(-1).at - history[0].at, 60_000);
    assert.equal(history[0].at, 60_000);
  }
  let flood = [];
  for (let at = 0; at < 1000; at += 1) flood = appendSample(flood, snapshot(at));
  assert.equal(flood.length, 241, 'burst traffic still has an explicit hard cap');
  assert.equal(t('history', { label: 'CPU', count: 61 }), 'CPU: last minute, 61 samples');
  assert.doesNotMatch(dictionaries.zh.history, /30/);
});

test('panel freshness follows failed requests and repeated stale timestamps while retaining values', async () => {
  for (const failed of [true, false]) {
    const h = harness();
    const data = snapshot(h.now, { cpu: { percent: 95, cores: [{ id: 0, percent: 95 }] }, memory: { usedBytes: 95, totalBytes: 100 },
      capacities: [{ status: 'ok', sampledAt: h.now, usedBytes: 95, totalBytes: 100, availableBytes: 5 }] });
    h.store.mountDock(); h.requests[0].resolve(data); await settle();
    const gates = () => { const state = h.store.getSnapshot(); return [sectionFresh(state, 'cpu'), sectionFresh(state, 'memory'), capacityView(state, data.capacities[0]).fresh]; };
    assert.deepEqual(gates(), [true, true, true]);
    if (failed) { await h.tick(2000); h.requests.at(-1).reject(); await settle(); }
    else for (let i = 0; i < 3; i += 1) { await h.tick(2000); h.requests.at(-1).resolve(data); await settle(); }
    assert.equal(health(h.store.getSnapshot()), 'stale');
    assert.deepEqual(gates(), [false, false, false]);
    assert.equal(h.store.getSnapshot().data.cpu.percent, 95);
    assert.equal(h.store.getSnapshot().data.memory.usedBytes, 95);
    assert.equal(capacityView(h.store.getSnapshot(), data.capacities[0]).statusKey, 'capacityStale');
    h.store.dispose();
  }
  const state = { data: snapshot(), freshAt: 100000, now: 100000 };
  const item = { status: 'loading', sampledAt: 100000, totalBytes: 100, usedBytes: 95, availableBytes: 5 };
  assert.equal(capacityView(state, item).fresh, true, 'a recent routine capacity refresh retains colour');
  assert.equal(capacityView(state, { ...item, sampledAt: 0 }).fresh, false);
  assert.equal(capacityView(state, { ...item, status: 'timeout' }).fresh, false);
  assert.equal(capacityView(state, { ...item, sampledAt: null }).fresh, false);
  assert.equal(capacityView({ ...state, data: { ...state.data, errors: [{ section: 'capacities' }] } }, item).fresh, false);
  assert.equal(sectionFresh({ ...state, data: { ...state.data, errors: [{ section: 'cpu' }] } }, 'cpu'), false);
  assert.equal(sectionFresh({ ...state, data: { ...state.data, errors: [{ section: 'cpu' }] } }, 'memory'), true);
  assert.match(source, /const fresh = sectionFresh\(state, 'cpu'\)/);
  assert.match(source, /fresh: sectionFresh\(state, 'memory'\)/);
  assert.match(source, /capacityView\(state, item\)/);
});

test('expanded processes stay visible and collapsible after leaving Top or an empty list', async () => {
  const h = harness();
  h.store.setOpen(true);
  const response = (items) => snapshot(h.now, { processes: { sampledAt: h.now, total: items.length, items }, processDetail: { pid: 7, name: 'held' } });
  h.requests.at(-1).resolve(response([{ pid: 7, cpuPercent: 95 }])); await settle();
  h.store.setExpanded(7);
  assert.equal(h.requests.at(-1).url.searchParams.get('pid'), '7');
  h.requests.at(-1).resolve(response([{ pid: 8, cpuPercent: 96 }])); await settle();
  assert.equal(processView(h.store.getSnapshot()).pinnedPid, 7);
  assert.equal(processView(h.store.getSnapshot()).showTable, true);
  await h.tick(2000); h.requests.at(-1).resolve(response([])); await settle();
  assert.equal(processView(h.store.getSnapshot()).pinnedPid, 7);
  assert.equal(processView(h.store.getSnapshot()).showTable, true);
  h.store.setExpanded(h.store.getSnapshot().expandedPid); // The pinned collapse action.
  assert.equal(h.store.getSnapshot().expandedPid, null);
  assert.equal(processView(h.store.getSnapshot()).showTable, false);
  await h.tick(2000);
  assert.equal(h.requests.at(-1).url.searchParams.has('pid'), false);
  h.store.dispose();
  assert.match(source, /showTable \? h\('div', \{ className: 'dshr-scroll'/);
  assert.match(source, /pinnedPid !== null\s*&& h\(ProcessDetail/);
  assert.match(source, /'aria-label': t\('collapse', \{ pid: state.expandedPid \}\), onClick: \(\) => store.setExpanded\(state.expandedPid\)/);
  assert.match(source, /'aria-expanded': true, 'aria-controls': detailId/);
});

test('copy feedback replaces timers, ignores out-of-order promises and cleans up on unmount', async () => {
  const h = harness();
  const writes = [];
  const feedback = [];
  const copy = createCopyFeedback({ ...h.env, writeText: command => new Promise((resolve, reject) => writes.push({ command, resolve, reject })) }, value => feedback.push(value));
  const first = copy.copy('one'); writes[0].resolve(); await first;
  assert.equal(feedback.at(-1), 'copied'); assert.equal(h.timers.size, 1);
  await h.tick(1000);
  const second = copy.copy('two'); assert.equal(h.timers.size, 0);
  writes[1].resolve(); await second;
  await h.tick(500); assert.equal(feedback.at(-1), 'copied', 'the first timer cannot clear the second feedback');
  await h.tick(1000); assert.equal(feedback.at(-1), null); assert.equal(h.timers.size, 0);
  const slow = copy.copy('slow'); const fast = copy.copy('fast');
  writes[3].resolve(); await fast; writes[2].reject(new Error('late failure')); await slow;
  assert.equal(feedback.at(-1), 'copied'); assert.equal(h.timers.size, 1);
  const pending = copy.copy('pending'); copy.dispose(); const count = feedback.length;
  writes[4].resolve(); await pending; await h.tick(5000);
  assert.equal(feedback.length, count); assert.equal(h.timers.size, 0);
  await copy.copy('ignored'); assert.equal(writes.length, 5);
  const failed = createCopyFeedback({ ...h.env, writeText: () => { throw new Error('clipboard unavailable'); } }, value => feedback.push(value));
  await failed.copy('bad'); assert.equal(feedback.at(-1), 'copyFailed');
  failed.dispose(); assert.equal(h.timers.size, 0);
  h.store.dispose();
  assert.match(source, /const copyFeedback = React.useRef\(null\)/);
  assert.match(source, /return \(\) => \{ feedback.dispose\(\); copyFeedback.current = null; \}/);
});

test('network captions describe selection rather than every host interface', () => {
  assert.equal(dictionaries.en.netShort, 'selected interfaces');
  assert.equal(dictionaries.zh.netShort, '选定接口');
  assert.match(dictionaries.en.networkScope, /physical\/VM leaf.*excludes loopback, virtual bridges and tunnels/);
  assert.match(dictionaries.zh.networkScope, /选定物理.*排除回环、虚拟网桥与隧道/);
});
