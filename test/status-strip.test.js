import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
let definition;
const context = vm.createContext({ window: { __ModuleLoader__: { load(value) { definition = value; } } } });
new vm.Script(source).runInContext(context, { timeout: 1000 });
const { memorySummary, memoryAmount, usageTone, loadColor, textColor, formatCommand, cpuClock, healthTone, healthColor, llmHealthOf, recentOf, healthRating, ago, latency, dictionaries } = definition.factory(() => { throw new Error('No React or DOM in pure tests'); }).internals;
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
  assert.match(dockCss, /@media\(prefers-reduced-motion:reduce\)\{\.dshr-fill,\.dshr-pill b\{transition:none\}\}/);
});

test('header box shows CPU and memory, then model RPM and health, as a two-by-two grid of numbers', () => {
  assert.match(source, /name: 'conversation\.session\.header\.utilities', id: 'resource-monitor-strip', order: -10/);
  assert.match(dock, /cell\('cpu', t\('cpu'\), percent\(cpuValue, t\)[^\n]*\n\s*cell\('memory', t\('memory'\), percent\(memoryValue, t\)[^\n]*\n\s*cell\('rpm', t\('rpm'\), rpm, !recentFresh\),\s*\/\/[^\n]*\n\s*cell\('health', t\('healthShort'\), percent\(overall\?\.healthPercent, t\)/);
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

test('model health notes are terse key-value tokens', () => {
  assert.equal(dictionaries.zh.healthFew, '计分 {count}/{min}');
  assert.equal(dictionaries.zh.healthIdle, '空闲 {duration}');
  assert.equal(dictionaries.zh.healthNote, '窗口 {size} 次/项 · 统计起点 {time}');
  assert.equal(dictionaries.en.healthNote, 'Window {size}/row · since {time}');
  assert.doesNotMatch(source, /cpuWaiting|healthTipFew|healthTipIdle/);
  assert.match(source, /`\$\{t\('statusStale'\)\} · \$\{notice\}`/);
});

test('header numbers carry status colour: load reddens, health greens, RPM and incomplete stay plain', () => {
  // CPU and memory use the load scale; health uses the inverse scale; RPM gets no colour.
  assert.match(dock, /cell\('cpu', t\('cpu'\), percent\(cpuValue, t\), !fresh\('cpu'\), loadColor\(cpuValue\)\)/);
  assert.match(dock, /cell\('memory', t\('memory'\), percent\(memoryValue, t\), !fresh\('memory'\), loadColor\(memoryValue\)\)/);
  assert.match(dock, /cell\('rpm', t\('rpm'\), rpm, !recentFresh\),/);
  assert.match(dock, /healthColored \? healthColor\(overall\.healthPercent\) : undefined/);
  // Health reads the stable 100-attempt chat window (not the last minute, whose colour would
  // flip as attempts slide in and out); coloured once reliable and recent, otherwise plain.
  assert.match(dock, /const overall = healthData\?\.overall;/);
  assert.match(dock, /const healthColored = valid\(overall\?\.healthPercent\) && rating\.reliable && !rating\.idle;/);
  assert.doesNotMatch(source, /HEADER_HEALTH_MIN_SCORED|recent\?\.healthPercent, t\), !/);
  // Header colour flips only on real thresholds: reliability after 10 scored, idle after 30 min.
  const data = (scored, idleMs) => ({ reliableAfter: 10, staleAfterMs: 1_800_000, overall: { scored, idleMs } });
  assert.equal(healthRating(data(9, 0)).reliable, false);
  assert.equal(healthRating(data(10, 0)).reliable, true);
  assert.equal(healthRating(data(10, 1_800_001)).idle, true);
  // Stale values keep the grey rule and never receive an inline colour.
  assert.match(dock, /style: !stale && color \? \{ color: textColor\(color\) \} : undefined/);
  // Colour is blended with the text colour so it reads on light and dark themes.
  assert.equal(textColor('var(--x)'), 'color-mix(in srgb, var(--x) 75%, var(--dsw-alias-label-primary))');
  assert.equal(textColor(undefined), undefined);
  assert.match(dockCss, /@media\(prefers-reduced-motion:reduce\)\{\.dshr-fill,\.dshr-pill b\{transition:none\}\}/);
});
