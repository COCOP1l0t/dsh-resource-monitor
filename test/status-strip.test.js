import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
let definition;
const context = vm.createContext({ window: { __ModuleLoader__: { load(value) { definition = value; } } } });
new vm.Script(source).runInContext(context, { timeout: 1000 });
const { memorySummary, memoryAmount, usageTone, loadColor, loadLevel, healthLevel, alertSettings, LOAD_TIERS, RPM_TIERS, HEALTH_TIERS, ALARM_LEVEL, formatCommand, cpuClock, healthTone, healthColor, llmHealthOf, recentOf, minuteHealth, outcomeTotals, requestCount, modelRowKey, ago, latency, meanLatencyTitle, dictionaries } = definition.factory(() => { throw new Error('No React or DOM in pure tests'); }).internals;
const t = (key, params = {}) => dictionaries.en[key].replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
const dockCss = source.match(/const DOCK_CSS = `([\s\S]*?)`;/)[1];
const dock = source.slice(source.indexOf('function Dock('), source.indexOf('function Cpu('));

test('memory summary always keeps used, total and percentage with a common unit', () => {
  const GiB = 1024 ** 3;
  assert.equal(memorySummary({ usedBytes: 32, totalBytes: 64 }, t), '32 / 64 B · 50.0%');
  assert.equal(memorySummary({ usedBytes: 32.8 * GiB, totalBytes: 62.3 * GiB }, t), '32.8 / 62.3 GiB · 52.6%');
  assert.equal(memorySummary({ usedBytes: 0, totalBytes: 64 * GiB }, t), '0.0 / 64.0 GiB · 0.0%');
  assert.equal(memorySummary({ usedBytes: null, totalBytes: 64 * GiB }, t), '— / 64.0 GiB · —');
  assert.equal(memorySummary({ usedBytes: GiB, totalBytes: null }, t), '1.0 GiB / — · —');
  assert.equal(memorySummary(undefined, t), '— / — · —');
  assert.equal(memoryAmount({ usedBytes: 32.8 * GiB, totalBytes: 62.3 * GiB }, t), '32.8 / 62.3 GiB');
});

test('utilization colors reflect explicit thresholds and never imply unknown is healthy', () => {
  assert.equal(usageTone(null), 'unknown');
  assert.equal(usageTone(0), 'normal');
  assert.equal(usageTone(59.9), 'normal');
  assert.equal(usageTone(60), 'elevated');
  assert.equal(usageTone(90), 'critical');
});

test('load colour is green to 60%, then blends smoothly to yellow and red using theme tokens', () => {
  const S = 'var(--dsw-alias-state-success-primary)';
  const W = 'var(--dsw-alias-state-warn-primary)';
  const E = 'var(--dsw-alias-state-error-primary)';
  assert.equal(loadColor(null), undefined);
  assert.equal(loadColor(0), S);
  assert.equal(loadColor(60), S);
  assert.equal(loadColor(70), `color-mix(in srgb, ${W} 50.0%, ${S})`);
  assert.equal(loadColor(80), `color-mix(in srgb, ${E} 0.0%, ${W})`);
  assert.equal(loadColor(87.5), `color-mix(in srgb, ${E} 50.0%, ${W})`);
  assert.equal(loadColor(95), E);
  assert.equal(loadColor(250), E);
  // Panel meters share one fill style, and changes animate; the header box has no meters.
  assert.equal((source.match(/style: fillStyle\(/g) || []).length, 1);
  assert.match(dockCss, /\.dshr-fill\{transition:width \.4s ease,background-color \.4s ease\}/);
  assert.match(dockCss, /@media\(prefers-reduced-motion:reduce\)\{\.dshr-fill,\.dshr-pill b\{transition:none\}\.dshr-pill\[data-pulse=true\] b\[data-level="3"\]\{animation:none;[^}]*\}\}/);
});

test('header box shows CPU and memory, then model RPM and health, as a two-by-two grid of numbers', () => {
  assert.match(source, /name: 'conversation\.session\.header\.utilities', id: 'resource-monitor-strip', order: -10/);
  assert.match(dock, /cell\('cpu', t\('cpu'\), percent\(cpuValue, t\), !fresh\('cpu'\), fresh\('cpu'\) \? loadLevel\(cpuValue, thresholds\.cpu\) : 0\),\s*cell\('memory', t\('memory'\), percent\(memoryValue, t\), !fresh\('memory'\), fresh\('memory'\) \? loadLevel\(memoryValue, thresholds\.memory\) : 0\),\s*cell\('rpm', t\('rpm'\), rpm, !recentFresh, recentFresh \? loadLevel\(recent\?\.requests, thresholds\.rpm\) : 0\),\s*\/\/[^\n]*\n\s*cell\('health', t\('healthShort'\), percent\(rating\.value, t\)/);
  // No bars: label | value | label | value, two compact rows.
  assert.doesNotMatch(source, /dshr-mini|dshr-pm-pct/);
  assert.match(dockCss, /\.dshr-pill\{display:grid;grid-template-columns:auto 6ch auto 6ch;[^}]*row-gap:3px;padding:2px 10px;line-height:11px/);
  assert.match(dockCss, /\.dshr-pm-value\{text-align:end\}/);
  assert.match(dockCss, /\.dshr-pill \.dshr-dot\{grid-column:5;grid-row:1 \/ 3;/);
  assert.doesNotMatch(dock, /dshr-pm-total|network|receive|transmit|readBytes|writeBytes|disks|cores|cpuAverage/);
  // Exact memory sizes and one-minute counts are available on hover, not printed in the box.
  assert.match(dock, /`\$\{t\('memory'\)\} \$\{memoryAmount\(resourceData\?\.memory, t\)\}`/);
  assert.match(dock, /t\('recentTooltip', \{ requests: requestCount\(recent\?\.requests, t\), health: percent\(rating\.value, t\) \}\)/);
  assert.equal(dictionaries.zh.rpm, 'RPM');
  assert.equal(dictionaries.zh.healthShort, '健康度');
  // A live box shows no status dot; only abnormal states add one.
  assert.match(dock, /status !== 'live' && h\('span', \{ className: 'dshr-dot'/);
  assert.match(dockCss, /min-height:24px/);
  assert.doesNotMatch(dockCss, /\.dshr-dock\{[^}]*position:(?:fixed|absolute)/);
  assert.doesNotMatch(dockCss, /dshr-pm-total/);
  // The header copy stays in flow; only the blank-Session frame fallback is positioned.
  assert.match(dockCss, /\.dshr-floating\{display:none;position:absolute;top:calc\(var\(--dsh-frame-chrome-top,0px\) \+ 10px\);right:84px;z-index:1;-webkit-app-region:no-drag\}/);
  // The frame copy must not cover an expanded right panel, and the drag row must not eat clicks.
  assert.match(dockCss, /\[data-rightbar-collapsed\] \.dshr-floating\{display:inline-flex\}/);
});

test('minute health stays unavailable on older Hosts instead of reusing count health', () => {
  assert.equal(recentOf(null), null);
  assert.equal(recentOf({ overall: {} }), null);
  assert.deepEqual({ ...recentOf({ overall: {}, recent: { requests: 3 } }) }, { requests: 3 });
  // Minute health never falls back to cumulative count-window percentages.
  assert.match(dock, /cell\('health', t\('healthShort'\), percent\(rating\.value, t\), !healthFresh,/);
  assert.match(dock, /const recentFresh = status !== 'stale' && !!recent;/);
});

test('panel labels total CPU as the average of all cores', () => {
  assert.equal(dictionaries.zh.cpuAverage, '{count} 核平均');
  assert.equal(dictionaries.en.cpuAverage, 'avg of {count} cores');
  assert.match(source, /coreCount\(state\.data\) && h\('span'/);
});

test('status colour comes from theme tokens; value text defaults to the text colour', () => {
  for (const tone of ['success', 'warn', 'error']) assert.match(dockCss, new RegExp(`state-${tone}-primary`));
  assert.match(dockCss, /\.dshr-pill b\{[^}]*color:var\(--dsw-alias-label-primary\)/);
  // Values read one size below their labels so the rows breathe in the header.
  assert.match(dockCss, /\.dshr-pill b\{font-weight:600;font-size:10px;/);
  assert.doesNotMatch(dockCss, /\bb\{[^}]*state-(?:success|warn|error)/);
});

test('command line renders like a shell and CPU time like ps', () => {
  assert.equal(formatCommand(['python3', 'train.py', '--token=abc', '--name', 'my run', "it's"]), "python3 train.py --token=abc --name 'my run' 'it'\\''s'");
  assert.equal(formatCommand([]), '');
  assert.equal(formatCommand(undefined), '');
  assert.equal(cpuClock(0), '0:00:00');
  assert.equal(cpuClock(3723.9), '1:02:03');
  assert.equal(cpuClock(90061), '1-1:01:01');
  assert.equal(cpuClock(null), null);
});

test('model health colour runs the other way: high is green, low is red, unknown has no colour', () => {
  const S = 'var(--dsw-alias-state-success-primary)';
  const W = 'var(--dsw-alias-state-warn-primary)';
  const E = 'var(--dsw-alias-state-error-primary)';
  assert.equal(healthColor(null), undefined);
  assert.equal(healthColor(100), S);
  assert.equal(healthColor(98), S);
  assert.equal(healthColor(94), `color-mix(in srgb, ${W} 50.0%, ${S})`);
  assert.equal(healthColor(82.5), `color-mix(in srgb, ${E} 50.0%, ${W})`);
  assert.equal(healthColor(75), E);
  assert.equal(healthColor(0), E);
  assert.equal(healthTone(null), 'unknown');
  assert.equal(healthTone(99), 'normal');
  assert.equal(healthTone(90), 'elevated');
  assert.equal(healthTone(50), 'critical');
});

test('model health tolerates hosts without the field and formats latency', () => {
  assert.equal(llmHealthOf({}), null);
  assert.equal(llmHealthOf({ llmHealth: null }), null);
  assert.ok(llmHealthOf({ llmHealth: { overall: {} } }));
  assert.equal(latency(null, t), '—');
  assert.equal(latency(420.4, t), '420 ms');
  assert.equal(latency(2345, t), '2.3 s');
  assert.match(dictionaries.zh.model, /^模型$/);
});

test('minute health derives success over every failed category and becomes unknown when idle', () => {
  const empty = { success: 0, failure: 0, config: 0, refused: 0, aborted: 0 };
  const recent = { ...empty, windowMs: 60000, success: 1, failure: 1, finished: 2, scored: 2, healthPercent: 50 };
  assert.deepEqual({ ...minuteHealth({ recent, healthPercent: 100, scored: 100 }) }, { available: true, finished: 2, scored: 2, value: 50 });
  assert.equal(minuteHealth({ recent: { ...recent, success: 0 } }).value, 0);
  assert.equal(minuteHealth({ recent: { ...recent, failure: 0 } }).value, 100);
  assert.equal(minuteHealth({ recent: { ...empty, windowMs: 60000, healthPercent: 100 }, healthPercent: 100 }).value, null);
  assert.equal(minuteHealth({ recent: { ...recent, config: 1, refused: 1, aborted: 4, healthPercent: 50 } }).value, 25, 'old Host formula is recomputed from real minute category counts');
  for (const key of ['failure', 'config', 'refused']) assert.equal(minuteHealth({ recent: { ...empty, windowMs: 60000, [key]: 1 } }).value, 0);
  assert.equal(minuteHealth({ recent: { ...empty, windowMs: 60000, aborted: 1 } }).value, null);
  for (const summary of [null, {}, { healthPercent: 100, scored: 100 }, { recent: { ...recent, windowMs: 1800000 } }, { recent: { windowMs: 60000, scored: 2, healthPercent: 100 } }]) {
    assert.equal(minuteHealth(summary).available, false);
    assert.equal(minuteHealth(summary).value, null);
  }
  assert.equal(minuteHealth({ recent: { ...recent, failure: NaN } }).value, null);
  assert.equal(ago(45 * 60000, t), '45 min');
});

test('timeline all-error aggregation counts each outcome once and keeps cancellations separate', () => {
  assert.deepEqual({ ...outcomeTotals({ success: 4, failure: 1, config: 2, refused: 3, aborted: 5 }) }, { success: 4, failure: 6, cancelled: 5 });
  for (const counts of [null, {}, { success: 1, failure: -1, config: 0, refused: 0, aborted: 0 }]) assert.equal(outcomeTotals(counts), null);
  assert.equal(dictionaries.zh['health.failure'], '错误');
  assert.equal(dictionaries.en['health.failure'], 'Errors');
  assert.equal(dictionaries.zh.notScored, '已取消');
  assert.match(dictionaries.zh.healthFormula, /成功.*成功 \+ 失败.*配置.*拒绝.*额度.*取消/);
  assert.match(dictionaries.zh.timelineAria, /错误 \{failure\} 次.*取消 \{other\} 次/);
  assert.equal(dictionaries.zh.healthTimeline, undefined);
});

test('per-model RPM distinguishes idle zero from unavailable or invalid data', () => {
  assert.equal(requestCount(0, t), '0');
  assert.equal(requestCount(7, t), '7');
  assert.equal(requestCount(240, t), '240', 'RPM is not capped at the outcome window size');
  for (const value of [undefined, null, NaN, Infinity, -1, 1.5, '7']) assert.equal(requestCount(value, t), '—');
});

test('model row identity is independent of truncated labels with old Host fallback', () => {
  const labels = { provider: 'p'.repeat(120), model: 'm'.repeat(120) };
  const one = { ...labels, id: 'a'.repeat(64) };
  const two = { ...labels, id: 'b'.repeat(64) };
  assert.notEqual(modelRowKey(one), modelRowKey(two));
  assert.equal(modelRowKey({ ...one }), modelRowKey(one));
  assert.equal(modelRowKey(labels), JSON.stringify([labels.provider, labels.model]));
  assert.equal(modelRowKey({ ...labels, id: '' }), modelRowKey(labels));
});

test('model table retains RPM and health without sample or purpose drilldowns', () => {
  const panel = source.slice(source.indexOf('function ModelHealth('), source.indexOf('function Capacities('));
  assert.match(panel, /\['modelCol', 'healthCol', 'modelRpm', 'meanLatency', 'p50Latency', 'p95', 'lastError'\]/);
  assert.match(panel, /requestCount\(item\.rpm, t\)/);
  assert.doesNotMatch(panel, /sampleKey|sampleText|modelSamples|modelTableNote|onClick|useState|byPurpose|purposes/);
  for (const key of ['rpmTitle', 'modelWindowTitle', 'modelMeanTitle', 'modelP50Title', 'modelP95Title']) assert.ok(panel.includes(`t('${key}'`), key);
  assert.match(panel, /key: modelRowKey\(item\)/);
  assert.match(panel, /'data-health-idle': !coloured/);
  assert.equal(dictionaries.zh.modelTableNote, undefined);
  assert.equal(dictionaries.en.modelTableNote, undefined);
  assert.equal(dictionaries.zh.modelSamples, undefined);
  assert.equal(dictionaries.zh.byPurpose, undefined);
  assert.equal(dictionaries.en.rpm, 'RPM');
  assert.equal(dictionaries.zh.rpm, 'RPM');
  assert.match(dictionaries.zh.rpmTitle, /最近 60 秒.*全部用途、重试和进行中/);
  assert.match(dictionaries.en.rpmTitle, /60 seconds.*all purposes, retries and in-flight/);
  assert.match(t('modelP95Title', { size: 100 }), /last 100.*≥20 successful samples/);
});

test('model latency columns format mean, p50 and p95 without an extra summary', () => {
  const zh = (key, params = {}) => dictionaries.zh[key].replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
  assert.equal(dictionaries.zh.modelRpm, 'RPM');
  assert.equal(dictionaries.en.modelRpm, 'RPM');
  assert.equal(dictionaries.zh.meanLatency, '平均');
  assert.equal(dictionaries.zh.p50Latency, 'p50');
  assert.equal(dictionaries.zh.errorsCol, undefined);
  assert.equal(dictionaries.zh.minuteRequests, undefined);
  assert.equal(dictionaries.zh.typicalLatency, undefined);
  const row = { meanMs: 9600, p50Ms: 4200, p95Ms: 21000 };
  assert.deepEqual(['meanMs', 'p50Ms', 'p95Ms'].map(key => latency(row[key], zh)), ['9.6 秒', '4.2 秒', '21.0 秒']);
  for (const value of [undefined, null, NaN, Infinity, -1, '0']) assert.equal(latency(value, zh), '—');
  assert.equal(latency(0, zh), '0 毫秒');
  assert.match(dictionaries.zh.modelMeanTitle, /最近 \{size\} 次已结束请求.*成功请求.*算术平均.*全部用途.*最后分片.*非首字/);
  assert.match(dictionaries.zh.modelP50Title, /第 50 百分位数/);
  assert.match(t('modelMeanTitle', { size: 100 }), /last 100 finished requests.*all purposes.*not time to first token/);
});

test('health copy names the minute window and preserves distinct chat/model scopes', () => {
  assert.equal(dictionaries.zh.healthMinute, undefined);
  assert.equal(dictionaries.zh.chatWindow, undefined);
  assert.equal(dictionaries.zh.healthNone, undefined);
  assert.match(dictionaries.zh.healthFormula, /最近 60 秒.*总览仅对话/);
  assert.match(dictionaries.zh.modelHealthMinuteTitle, /最近 60 秒.*全部用途/);
  assert.doesNotMatch(source, /healthRating|chatWindow|healthFew|healthIdle/);
});

test('header colour is tiered: a normal box stays plain, then yellow, orange, and a pulsing red', () => {
  // CPU and memory share one ascending scale; RPM has its own; health runs the other way.
  // Spread out of the vm realm so the arrays compare by value.
  assert.deepEqual([...LOAD_TIERS], [50, 70, 85]);
  assert.deepEqual([...RPM_TIERS], [30, 60, 90]);
  assert.deepEqual([...HEALTH_TIERS], [90, 80, 75]);
  assert.equal(ALARM_LEVEL, 3);
  // Everything inside the normal range keeps the plain text colour: level 0.
  for (const value of [0, 24.5, 49.9]) assert.equal(loadLevel(value), 0, String(value));
  for (const value of [90.1, 95, 100]) assert.equal(healthLevel(value), 0, String(value));
  assert.equal(loadLevel(null), 0);
  assert.equal(loadLevel(undefined), 0);
  assert.equal(healthLevel(null), 0);
  // Load climbs 50 → 70 → 85.
  assert.equal(loadLevel(50), 1);
  assert.equal(loadLevel(69.9), 1);
  assert.equal(loadLevel(70), 2);
  assert.equal(loadLevel(84.9), 2);
  assert.equal(loadLevel(85), 3);
  assert.equal(loadLevel(100), 3);
  // RPM counts are compared as reported, never clamped to 100.
  assert.deepEqual([...([0, 29, 30, 59, 60, 89, 90, 240].map((n) => loadLevel(n, RPM_TIERS)))], [0, 0, 1, 1, 2, 2, 3, 3]);
  // Health degrades as the rating falls: ≥90 plain, 89 → 1, 79 → 2, below 75 → 3.
  assert.equal(healthLevel(90), 0);
  assert.equal(healthLevel(89.9), 1);
  assert.equal(healthLevel(80), 1);
  assert.equal(healthLevel(79.9), 2);
  assert.equal(healthLevel(75), 2);
  assert.equal(healthLevel(74.9), 3);
  assert.equal(healthLevel(0), 3);
});

test('configured alert thresholds preserve independent per-cell scales and exact boundaries', () => {
  const configured = { cpu: [20, 40, 60], memory: [60, 80, 95], rpm: [100, 1000, 1_000_000], health: [99, 95, 90] };
  const settings = alertSettings({ settings: { alertThresholds: configured, alertPulse: false } });
  assert.deepEqual(JSON.parse(JSON.stringify(settings.thresholds)), configured);
  assert.equal(settings.pulse, false);
  assert.equal(loadLevel(70, settings.thresholds.cpu), 3);
  assert.equal(loadLevel(70, settings.thresholds.memory), 1, 'memory never reuses CPU settings');
  assert.deepEqual([99, 100, 999, 1000, 999_999, 1_000_000, 2_000_000].map(value => loadLevel(value, settings.thresholds.rpm)), [0, 1, 1, 2, 2, 3, 3]);
  assert.deepEqual([100, 99, 98.9, 95, 94.9, 90, 89.9].map(value => healthLevel(value, settings.thresholds.health)), [0, 0, 1, 1, 2, 2, 3]);
  assert.equal(loadLevel(null, settings.thresholds.cpu), 0);
  assert.equal(healthLevel(null, settings.thresholds.health), 0);
  settings.thresholds.cpu[0] = 1;
  assert.equal(configured.cpu[0], 20, 'normalization never exposes snapshot arrays for mutation');
});

test('old or malformed alert config falls back independently and only explicit false disables pulse', () => {
  const defaults = { cpu: [50, 70, 85], memory: [50, 70, 85], rpm: [30, 60, 90], health: [90, 80, 75] };
  for (const data of [undefined, null, {}, { settings: null }, { settings: { alertThresholds: null } }]) {
    assert.deepEqual(JSON.parse(JSON.stringify(alertSettings(data))), { thresholds: defaults, pulse: true });
  }
  const sparse = new Array(3); sparse[0] = 10; sparse[2] = 30;
  for (const value of [null, {}, '10,20,30', [], [1, 2], [1, 2, 3, 4], [1, 1, 2], [3, 2, 1], [-1, 2, 3], [1, NaN, 3], [1, 2, Infinity], [1, '2', 3], sparse]) {
    const result = alertSettings({ settings: { alertThresholds: { cpu: value, memory: [10, 20, 30] } } });
    assert.deepEqual([...result.thresholds.cpu], defaults.cpu);
    assert.deepEqual([...result.thresholds.memory], [10, 20, 30]);
  }
  for (const key of ['cpu', 'memory']) assert.deepEqual([...alertSettings({ settings: { alertThresholds: { [key]: [10, 20, 101] } } }).thresholds[key]], defaults[key]);
  for (const values of [[101, 90, 80], [90, 80, -1], [75, 80, 90], [90, 80, 80], [90, null, 70]]) {
    assert.deepEqual([...alertSettings({ settings: { alertThresholds: { health: values } } }).thresholds.health], defaults.health);
  }
  assert.deepEqual([...alertSettings({ settings: { alertThresholds: { rpm: [100, 1000, 1_000_001] } } }).thresholds.rpm], defaults.rpm);
  assert.deepEqual([...alertSettings({ settings: { alertThresholds: { cpu: [0, 0.1, 100] } } }).thresholds.cpu], [0, 0.1, 100]);
  assert.deepEqual([...alertSettings({ settings: { alertThresholds: { health: [100, 99.9, 0] } } }).thresholds.health], [100, 99.9, 0]);
  for (const alertPulse of [undefined, null, true, 0, 1, '', 'false', [], {}]) assert.equal(alertSettings({ settings: { alertPulse } }).pulse, true);
  assert.equal(alertSettings({ settings: { alertPulse: false } }).pulse, false);
});

test('pulse config controls animation alone and reduced-motion still overrides an enabled pulse', () => {
  assert.match(dock, /const \{ thresholds, pulse \} = alertSettings\(data\)/);
  assert.match(dock, /className: 'dshr-pill', title: tooltip, 'data-pulse': pulse/);
  assert.doesNotMatch(dock, /pulse\s*\?|pulse\s*&&/);
  assert.equal((dockCss.match(/animation:dshr-alarm/g) || []).length, 1);
  assert.match(dockCss, /\.dshr-pill\[data-pulse=true\] b\[data-level="3"\]\{animation:dshr-alarm/);
  assert.match(dockCss, /\.dshr-pill b\[data-level="3"\]\{color:var\(--dsw-alias-state-error-primary\)\}/);
  assert.match(dockCss, /@media\(prefers-reduced-motion:reduce\)[^\n]*\.dshr-pill\[data-pulse=true\] b\[data-level="3"\]\{animation:none;color:var\(--dsw-alias-state-error-primary\);opacity:1\}/);
});

test('the four figures carry only a level attribute; colouring and the alarm live in CSS', () => {
  assert.match(dock, /'data-level': !stale && level \? String\(level\) : undefined \}, value\)/);
  assert.doesNotMatch(dock, /textColor|style: !stale/);
  // Level 1 yellow, level 2 orange, level 3 red and pulsing; each rule states a token-only
  // fallback first so an unparsed color-mix still shows a colour.
  assert.match(dockCss, /\.dshr-pill b\[data-level="1"\]\{color:var\(--dsw-alias-state-warn-primary\);color:color-mix\(/);
  assert.match(dockCss, /\.dshr-pill b\[data-level="2"\]\{color:var\(--dsw-alias-state-warn-primary\);color:color-mix\(in srgb,var\(--dsw-alias-state-error-primary\) 45%,var\(--dsw-alias-state-warn-primary\)\)\}/);
  assert.match(dockCss, /\.dshr-pill b\[data-level="3"\]\{color:var\(--dsw-alias-state-error-primary\)\}/);
  assert.match(dockCss, /\.dshr-pill\[data-pulse=true\] b\[data-level="3"\]\{animation:dshr-alarm 1\.4s ease-in-out infinite\}/);
  assert.match(dockCss, /@keyframes dshr-alarm\{0%,100%\{color:var\(--dsw-alias-state-error-primary\);opacity:1\}50%\{color:var\(--dsw-alias-state-warn-primary\);opacity:\.6\}\}/);
  // The pulse alternates colour and opacity about once a second: conspicuous, never strobing.
  assert.match(dockCss, /animation:dshr-alarm 1\.[0-9]s ease-in-out infinite/);
  // Every colour comes from a theme token.
  for (const rule of dockCss.split('\n').filter((line) => /data-level|dshr-alarm/.test(line))) {
    assert.doesNotMatch(rule, /#[0-9a-f]{3,8}\b|\brgb\(|\bhsl\(/i, rule);
  }
  // The highest level is reachable from every figure.
  assert.match(dock, /fresh\('cpu'\) \? loadLevel\(cpuValue, thresholds\.cpu\) : 0/);
  assert.match(dock, /fresh\('memory'\) \? loadLevel\(memoryValue, thresholds\.memory\) : 0/);
  assert.match(dock, /recentFresh \? loadLevel\(recent\?\.requests, thresholds\.rpm\) : 0/);
  assert.match(dock, /healthFresh \? healthLevel\(rating.value, thresholds.health\) : 0/);
  assert.match(dock, /const rating = minuteHealth\(healthData\?\.overall\)/);
  assert.match(dock, /const healthFresh = status !== 'stale' && rating.available && valid\(rating.value\)/);
  assert.match(dockCss, /\.dshr-pill \[data-stale=true\]\{color:var\(--dsw-alias-label-secondary\)\}/);
  assert.doesNotMatch(dock, /overall\?\.healthPercent|overall.healthPercent|reliableAfter|staleAfterMs/);

});


test('mean column distinguishes an old Host field omission from no successful latency samples', () => {
  const zh = (key, params = {}) => dictionaries.zh[key].replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
  assert.match(meanLatencyTitle({ p50Ms: 100 }, 100, zh), /Host.*尚未提供.*重载/);
  assert.match(meanLatencyTitle({ meanMs: null, p50Ms: 100 }, 100, zh), /没有.*有效耗时/);
  assert.match(meanLatencyTitle({ meanMs: 0 }, 100, zh), /算术平均/);
  assert.match(meanLatencyTitle({ meanMs: 400 }, 100, t), /Arithmetic mean/);
  assert.equal(latency({ p50Ms: 100 }.meanMs, t), '—', 'never fabricate the mean from p50');
  assert.equal(dictionaries.zh.meanLatency, '平均');
  assert.equal(dictionaries.en.meanLatency, 'Mean');
  assert.equal(dictionaries.zh.p50Latency, 'p50');
  assert.equal(dictionaries.zh.p95, 'p95');
});
