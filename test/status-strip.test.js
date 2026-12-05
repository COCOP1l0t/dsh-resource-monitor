import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
let definition;
const context = vm.createContext({ window: { __ModuleLoader__: { load(value) { definition = value; } } } });
new vm.Script(source).runInContext(context, { timeout: 1000 });
const { memorySummary, memoryAmount, usageTone, loadColor, loadLevel, healthLevel, LOAD_TIERS, RPM_TIERS, HEALTH_TIERS, ALARM_LEVEL, formatCommand, cpuClock, healthTone, healthColor, llmHealthOf, recentOf, healthRating, requestCount, modelRowKey, ago, latency, dictionaries } = definition.factory(() => { throw new Error('No React or DOM in pure tests'); }).internals;
const t = (key, params = {}) => dictionaries.en[key].replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
const dockCss = source.match(/const DOCK_CSS = `([\s\S]*?)`;/)[1];
const dock = source.slice(source.indexOf('function Dock()'), source.indexOf('function Cpu('));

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
  assert.match(dockCss, /@media\(prefers-reduced-motion:reduce\)\{\.dshr-fill,\.dshr-pill b\{transition:none\}\.dshr-pill b\[data-level="3"\]\{animation:none;[^}]*\}\}/);
});

test('header box shows CPU and memory, then model RPM and health, as a two-by-two grid of numbers', () => {
  assert.match(source, /name: 'conversation\.session\.header\.utilities', id: 'resource-monitor-strip', order: -10/);
  assert.match(dock, /cell\('cpu', t\('cpu'\), percent\(cpuValue, t\), !fresh\('cpu'\), fresh\('cpu'\) \? loadLevel\(cpuValue\) : 0\),\s*cell\('memory', t\('memory'\), percent\(memoryValue, t\), !fresh\('memory'\), fresh\('memory'\) \? loadLevel\(memoryValue\) : 0\),\s*cell\('rpm', t\('rpm'\), rpm, !recentFresh, recentFresh \? loadLevel\(recent\?\.requests, RPM_TIERS\) : 0\),\s*\/\/[^\n]*\n\s*cell\('health', t\('healthShort'\), percent\(overall\?\.healthPercent, t\)/);
  // No bars: label | value | label | value, two compact rows.
  assert.doesNotMatch(source, /dshr-mini|dshr-pm-pct/);
  assert.match(dockCss, /\.dshr-pill\{display:grid;grid-template-columns:auto 6ch auto 6ch;[^}]*row-gap:3px;padding:2px 10px;line-height:11px/);
  assert.match(dockCss, /\.dshr-pm-value\{text-align:end\}/);
  assert.match(dockCss, /\.dshr-pill \.dshr-dot\{grid-column:5;grid-row:1 \/ 3;/);
  assert.doesNotMatch(dock, /dshr-pm-total|network|receive|transmit|readBytes|writeBytes|disks|cores|cpuAverage/);
  // Exact memory sizes and one-minute counts are available on hover, not printed in the box.
  assert.match(dock, /`\$\{t\('memory'\)\} \$\{memoryAmount\(data\?\.memory, t\)\}`/);
  assert.match(dock, /t\('recentTooltip', \{ requests: recent\?\.requests \?\? 0, health: percent\(overall\.healthPercent, t\), count: overall\.attempts \?\? 0 \}\)/);
  assert.equal(dictionaries.zh.rpm, 'RPM');
  assert.equal(dictionaries.zh.healthShort, '健康度');
  // A live box shows no status dot; only abnormal states add one.
  assert.match(dock, /status !== 'live' && h\('span', \{ className: 'dshr-dot'/);
  assert.match(dockCss, /min-height:24px/);
  assert.doesNotMatch(dockCss, /position:fixed|position:absolute|dshr-pm-total/);
});

test('one-minute figures tolerate older Hosts; only stale data dims, a missing rating stays plain', () => {
  assert.equal(recentOf(null), null);
  assert.equal(recentOf({ overall: {} }), null);
  assert.deepEqual({ ...recentOf({ overall: {}, recent: { requests: 3 } }) }, { requests: 3 });
  // Without a rating in the last minute the health value is "—" in the plain text colour;
  // only out-of-date data turns grey.
  assert.match(dock, /cell\('health', t\('healthShort'\), percent\(overall\?\.healthPercent, t\), !healthFresh,/);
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

test('model health is coloured only once it has enough samples and recent activity', () => {
  const data = { reliableAfter: 10, staleAfterMs: 30 * 60_000 };
  assert.deepEqual({ ...healthRating({ ...data, overall: { scored: 2, idleMs: 0 } }) }, { scored: 2, reliableAfter: 10, reliable: false, idle: false });
  assert.equal(healthRating({ ...data, overall: { scored: 10, idleMs: 0 } }).reliable, true);
  assert.equal(healthRating({ ...data, overall: { scored: 40, idleMs: 31 * 60_000 } }).idle, true);
  assert.equal(healthRating(data, { scored: 12 }).reliable, true, 'per-model rows use their own sample count');
  // Older hosts without the fields fall back to the same defaults.
  assert.equal(healthRating({ overall: { scored: 9 } }).reliable, false);
  assert.equal(healthRating(null).reliable, false);
  assert.equal(healthRating(data, { scored: 50, idleMs: 2 * 60 * 60_000 }).idle, true, 'per-model rows go grey when idle too');
  assert.equal(ago(45 * 60_000, t), '45 min');
  assert.equal(ago(2 * 60 * 60_000, t), '2 h');
  assert.equal(ago(125 * 60_000, t), '2 h 5 min');
  assert.equal(ago(26 * 60 * 60_000, t), '1 d 2 h');
  assert.equal(ago(10_000, t), '1 min');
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

test('model table uses RPM and explains both windows without hiding the sample size', () => {
  const panel = source.slice(source.indexOf('function ModelHealth('), source.indexOf('function Capacities('));
  assert.match(panel, /\['modelCol', 'healthCol', 'rpm', 'errorsCol', 'p95', 'lastError'\]/);
  assert.match(panel, /requestCount\(item\.rpm, t\)/);
  assert.doesNotMatch(panel, /item\.attempts \?\? 0\),|attemptsTitle/);
  assert.match(panel, /h\('caption', \{ className: 'dshr-model-note' \}, t\('modelTableNote', \{ size \}\)\)/);
  assert.match(panel, /const sampleText = \(item\) => t\('modelSamples', \{\s*size, count: requestCount\(item\.attempts, t\), scored: requestCount\(item\.scored, t\)/);
  assert.match(panel, /type: 'button', className: 'dshr-samples-toggle', title: sampleText\(item\)/);
  assert.match(panel, /'aria-label': t\('modelSamplesAction'/);
  assert.match(panel, /'aria-expanded': sampleKey === key, 'aria-controls': sampleId/);
  assert.match(panel, /onClick: \(\) => setSampleKey\(current => current === key \? null : key\)/);
  assert.match(panel, /id: sampleId, className: 'dshr-model-note', hidden: !sampleModel/);
  assert.ok(panel.indexOf('React.useState') < panel.indexOf('if (!healthData)'), 'hooks run before the no-data branch');
  assert.match(source, /\.dshr-dialog \.dshr-samples-toggle:focus-visible\{outline:2px solid var\(--dsw-alias-label-primary\)/);
  for (const key of ['rpmTitle', 'modelWindowTitle', 'modelErrorsTitle', 'modelP95Title']) assert.ok(panel.includes(`t('${key}'`), key);
  assert.match(panel, /key: modelRowKey\(item\)/);
  assert.match(panel, /models.find\(item => modelRowKey\(item\) === sampleKey\)/);
  assert.equal(dictionaries.en.rpm, 'RPM');
  assert.equal(dictionaries.zh.rpm, 'RPM');
  assert.match(dictionaries.zh.rpmTitle, /最近 60 秒.*全部用途、重试和进行中/);
  assert.match(dictionaries.en.rpmTitle, /60 seconds.*all purposes, retries and in-flight/);
  assert.match(dictionaries.zh.modelTableNote, /RPM：最近 60 秒.*其余统计.*\{size\}/);
  assert.match(dictionaries.en.modelTableNote, /RPM: last 60 s.*other stats.*\{size\}/);
  assert.match(dictionaries.zh.healthNone, /已结束.*对话/);
  const params = { size: 100, count: 38, scored: 35 };
  assert.match(t('modelSamples', params), /samples: 38, scored: 35/);
  const zhSamples = dictionaries.zh.modelSamples.replace(/\{(\w+)\}/g, (_, key) => params[key]);
  assert.match(zhSamples, /当前样本 38 次，可计分 35 次/);
  assert.match(t('modelP95Title', { size: 100 }), /last 100.*≥20 successful samples/);
});

test('model health notes are terse key-value tokens', () => {
  assert.equal(dictionaries.zh.healthFew, '计分 {count}/{min}');
  assert.equal(dictionaries.zh.healthIdle, '空闲 {duration}');
  assert.equal(dictionaries.zh.healthNote, '结果窗口 {size} 次/项 · 统计起点 {time}');
  assert.equal(dictionaries.en.healthNote, 'Outcome window {size}/row · since {time}');
  assert.doesNotMatch(source, /cpuWaiting|healthTipFew|healthTipIdle/);
  assert.match(source, /`\$\{t\('statusStale'\)\} · \$\{notice\}`/);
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

test('the four figures carry only a level attribute; colouring and the alarm live in CSS', () => {
  assert.match(dock, /'data-level': !stale && level \? String\(level\) : undefined \}, value\)/);
  assert.doesNotMatch(dock, /textColor|style: !stale/);
  // Level 1 yellow, level 2 orange, level 3 red and pulsing; each rule states a token-only
  // fallback first so an unparsed color-mix still shows a colour.
  assert.match(dockCss, /\.dshr-pill b\[data-level="1"\]\{color:var\(--dsw-alias-state-warn-primary\);color:color-mix\(/);
  assert.match(dockCss, /\.dshr-pill b\[data-level="2"\]\{color:var\(--dsw-alias-state-warn-primary\);color:color-mix\(in srgb,var\(--dsw-alias-state-error-primary\) 45%,var\(--dsw-alias-state-warn-primary\)\)\}/);
  assert.match(dockCss, /\.dshr-pill b\[data-level="3"\]\{color:var\(--dsw-alias-state-error-primary\);animation:dshr-alarm 1\.4s ease-in-out infinite\}/);
  assert.match(dockCss, /@keyframes dshr-alarm\{0%,100%\{color:var\(--dsw-alias-state-error-primary\);opacity:1\}50%\{color:var\(--dsw-alias-state-warn-primary\);opacity:\.6\}\}/);
  // The pulse alternates colour and opacity about once a second: conspicuous, never strobing.
  assert.match(dockCss, /animation:dshr-alarm 1\.[0-9]s ease-in-out infinite/);
  // Every colour comes from a theme token.
  for (const rule of dockCss.split('\n').filter((line) => /data-level|dshr-alarm/.test(line))) {
    assert.doesNotMatch(rule, /#[0-9a-f]{3,8}\b|\brgb\(|\bhsl\(/i, rule);
  }
  // The highest level is reachable from every figure.
  assert.match(dock, /fresh\('cpu'\) \? loadLevel\(cpuValue\) : 0/);
  assert.match(dock, /recentFresh \? loadLevel\(recent\?\.requests, RPM_TIERS\) : 0/);
  assert.match(dock, /healthColored \? healthLevel\(overall\.healthPercent\) : 0/);
  // Health reads the stable 100-attempt chat window, never the one-minute ratio.
  assert.match(dock, /const overall = healthData\?\.overall;/);
  assert.match(dock, /const healthColored = valid\(overall\?\.healthPercent\) && rating\.reliable && !rating\.idle;/);
  // Stale values keep the grey rule and never receive a level.
  assert.match(dockCss, /\.dshr-pill \[data-stale=true\]\{color:var\(--dsw-alias-label-secondary\)\}/);
  // Reliability still gates the health colour: 10 scored, idle after 30 minutes.
  const data = (scored, idleMs) => ({ reliableAfter: 10, staleAfterMs: 1_800_000, overall: { scored, idleMs } });
  assert.equal(healthRating(data(9, 0)).reliable, false);
  assert.equal(healthRating(data(10, 0)).reliable, true);
  assert.equal(healthRating(data(10, 1_800_001)).idle, true);
});
