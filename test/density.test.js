import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Static layout contracts only: no React/DOM emulation or fake visual verification.
const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
const panel = source.match(/const PANEL_CSS = `([\s\S]*?)`;/)?.[1];
const section = (name, next) => source.slice(source.indexOf(`function ${name}(`), source.indexOf(`function ${next}(`));
const rule = (selector) => {
  // Match whole rules only: the selector must start a line.
  const start = panel.indexOf(`\n${selector}{`);
  assert.notEqual(start, -1, `Missing ${selector}`);
  return panel.slice(start + 1, panel.indexOf('}', start) + 1);
};

test('one centred surface: no nested cards, hairline sections, readable type', () => {
  assert.match(rule('.dshr-dialog'), /width:min\(1100px,calc\(100vw - 32px\)\)/);
  assert.match(rule('.dshr-dialog'), /margin:auto/);
  assert.match(rule('.dshr-dialog'), /font-size:12px/);
  assert.doesNotMatch(panel, /\.dshr-card|\.dshr-hero|\.dshr-footer/);
  assert.match(rule('.dshr-sec'), /border-bottom:1px solid var\(--dsw-alias-border-l1\)/);
  assert.doesNotMatch(rule('.dshr-sec'), /background|border-radius/);
  // Nothing smaller than 11px anywhere in the panel.
  for (const match of panel.matchAll(/font-size:(\d+)px/g)) assert.ok(Number(match[1]) >= 11, match[0]);
  assert.match(rule('.dshr-body'), /grid-template-columns:minmax\(0,var\(--dshr-split-x,58%\)\) 8px minmax\(0,1fr\)/);
  assert.match(panel, /@media\(max-width:900px\)\{\.dshr-dialog\{height:auto\}\.dshr-body\{display:block;overflow:auto\}/);
});

test('brand colour is not used for data; series are distinguished by stroke style', () => {
  assert.doesNotMatch(panel, /brand-primary/);
  assert.match(rule('.dshr-spark'), /color:var\(--dsw-alias-state-success-primary\)/);
  assert.match(rule('.dshr-spark-line.dshr-s2'), /stroke-dasharray/);
  assert.match(rule('.dshr-sw.dshr-s2'), /dashed/);
  // Warning text is mixed toward the text colour for contrast instead of raw amber.
  assert.match(rule('.dshr-flag'), /color-mix\(in srgb,var\(--dsw-alias-state-warn-primary\) 55%,var\(--dsw-alias-label-primary\)\)/);
});

test('redundant chrome removed: one cadence each, no per-card info toggles or diagnostics footer', () => {
  assert.doesNotMatch(source, /t\('minute'\)/);
  assert.doesNotMatch(source, /className: 'dshr-scope'/);
  assert.doesNotMatch(source, /h\('select'/);
  assert.doesNotMatch(source, /t\('sampler'/);
  assert.doesNotMatch(section('Memory', 'Table'), /Spark/);
  assert.match(section('Network', 'Capacities'), /interfaces\.length > 1 \? h\(Table/);
  assert.equal((source.match(/t\('mountScope'\)/g) || []).length, 1);
});

test('every metric survives the redesign', () => {
  const cpu = section('Cpu', 'Memory');
  for (const metric of ['cpu?.percent', 'cpu?.load', 'cpu?.iowaitPercent', 'cpu?.stealPercent', 'cpu?.cores', 'core.percent']) assert.ok(cpu.includes(metric), metric);
  const memory = section('Memory', 'Table');
  for (const metric of ['usage', 'memoryAmount', 'availableBytes', 'cachedBytes', 'swapTotalBytes', 'swapUsedBytes']) assert.ok(memory.includes(metric), metric);
  const disk = section('Disk', 'Network');
  for (const metric of ['readBytesPerSecond', 'writeBytesPerSecond', 'readIops', 'writeIops', 'awaitMs', 'utilPercent', 'diskScope']) assert.ok(disk.includes(metric), metric);
  const network = section('Network', 'Capacities');
  for (const metric of ['receiveBytesPerSecond', 'transmitBytesPerSecond', 'networkScope']) assert.ok(network.includes(metric), metric);
  const processes = section('Processes', 'Overlay');
  for (const metric of ['item.pid', 'item.user', 'item.name', 'item.cpuPercent', 'item.rssBytes', 'processes.total']) assert.ok(processes.includes(metric), metric);
  assert.match(processes, /percent\(item\.cpuPercent, t, false\)/);
  assert.match(processes, /sortHeader\('cpu', 'cpu'\)/);
  assert.match(processes, /sortHeader\('memory', 'rss'\)/);
  assert.match(source, /const POLL_MS = 2000/);
});

test('capacity keeps last complete values during refresh and shows full paths without truncation', () => {
  const capacity = section('Capacities', 'Processes');
  // Storage sits at the top of the side column so it is visible without scrolling.
  assert.match(source, /className: 'dshr-pane', tabIndex: 0, role: 'region', 'aria-label': t\('capacities'\) \}, h\(Capacities[\s\S]*?h\(Splitter, \{ orientation: 'horizontal'[\s\S]*?h\(Processes,/);
  // Fixed areas: no line of text can squeeze the disk name into a vertical column.
  assert.match(rule('.dshr-cap'), /grid-template-areas:"name pct" "bar bar" "values values"/);
  assert.match(rule('.dshr-cap-values'), /grid-area:values;min-width:0/);
  assert.doesNotMatch(rule('.dshr-cap-values'), /nowrap/);
  // A routine refresh of a disk with values is silent; "calculating" only before the first result.
  assert.match(capacity, /const refreshing = item\.status === 'loading' && hasCapacity/);
  assert.match(capacity, /const fresh = \(item\.status === 'ok' \|\| refreshing\) && !old/);
  assert.match(capacity, /const hasCapacity = valid\(item\.totalBytes\)/);
  assert.match(capacity, /h\(Bar, \{ value: hasCapacity \? usage : null, label, fresh \}\)/);
  for (const key of ['capacityLoading', 'capacityTimeout', 'capacityError', 'capacityStale', 'item.availableBytes']) assert.ok(capacity.includes(key), key);
  // Only process and model cells may truncate (full text kept in title); storage paths always wrap.
  assert.deepEqual([...panel.matchAll(/([^}\n]*)\{[^}]*text-overflow:ellipsis/g)].map((match) => match[1]), ['.dshr-procs td', '.dshr-dialog .dshr-proc-toggle', '.dshr-models td,.dshr-models th']);
  assert.match(section('ModelHealth', 'Capacities'), /title: \[`\$\{item\.provider\}\/\$\{item\.model\}`/);
  assert.match(section('Processes', 'Overlay'), /title: item\.name/);
  assert.match(rule('.dshr-cap-name'), /overflow-wrap:anywhere/);
});

test('native dialog, keyboard scroll and theme-only colours remain intact', () => {
  assert.match(rule('.dshr-dialog'), /pointer-events:auto/);
  assert.match(rule('.dshr-dialog::backdrop'), /pointer-events:auto/);
  assert.match(rule('.dshr-col'), /min-height:0;overflow:auto/);
  assert.match(rule('.dshr-pane'), /min-height:0;min-width:0;overflow:auto/);
  assert.match(source, /className: 'dshr-col', tabIndex: 0, role: 'region'/);
  assert.match(source, /className: 'dshr-cores', tabIndex: 0, role: 'region'/);
  assert.match(source, /className: 'dshr-scroll', tabIndex: 0, role: 'region'/);
  assert.match(source, /dialog\.showModal\(\)/);
  assert.doesNotMatch(panel, /#[\da-f]{3,8}\b|rgba?\(|hsla?\(/i);
});

test('panes are resizable with accessible pointer and keyboard splitters', () => {
  const splitter = section('Splitter', 'Overlay');
  assert.match(splitter, /role: 'separator', tabIndex: 0/);
  assert.match(splitter, /'aria-orientation': orientation/);
  assert.match(splitter, /'aria-valuenow': Math\.round\(value\)/);
  assert.match(splitter, /setPointerCapture/);
  assert.match(splitter, /onDoubleClick: \(\) => onChange\(fallback\)/);
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter']) assert.ok(splitter.includes(key), key);
  assert.match(source, /h\(Splitter, \{ orientation: 'vertical', value: splitX, onChange: resizeX, min: 30, max: 75/);
  assert.match(source, /h\(Splitter, \{ orientation: 'horizontal', value: splitY, onChange: resizeY, min: 12, max: 80/);
  // Sizes survive closing and reopening the panel without touching browser storage.
  assert.match(source, /const layout = \{ \.\.\.LAYOUT_DEFAULT \}/);
  assert.match(rule('.dshr-split-x'), /cursor:col-resize/);
  assert.match(rule('.dshr-split-y'), /cursor:row-resize/);
  assert.match(rule('.dshr-split'), /touch-action:none/);
  assert.match(panel, /\.dshr-split\{display:none\}/);
});

test('process rows expand in place to show command, directory, parent and runtime facts', () => {
  const processes = section('Processes', 'ProcessDetail');
  assert.match(processes, /onClick: \(\) => store\.setExpanded\(item\.pid\)/);
  assert.match(processes, /'aria-expanded': open/);
  assert.match(processes, /open && h\(ProcessDetail/);
  const detail = section('ProcessDetail', 'Splitter');
  for (const key of ['detailCommand', 'detailCwd', 'detailParent', 'detailStarted', 'detailState', 'detailThreads', 'detailCpuTime', 'detailMemory', 'detailExited', 'detailDenied', 'copy']) assert.ok(detail.includes(`'${key}'`), key);
  // Command is shown verbatim (no masking) and can be copied.
  assert.match(detail, /const command = formatCommand\(detail\.command\)/);
  assert.match(detail, /navigator\.clipboard\.writeText\(command\)/);
  assert.doesNotMatch(detail, /mask|redact|\*\*\*/i);
  assert.match(rule('.dshr-proc-command code'), /white-space:pre-wrap;overflow-wrap:anywhere/);
});

test('model health fills the bottom of the left column with hairline content, not a card', () => {
  assert.match(source, /'aria-label': t\('overview'\) \}, h\(Cpu, \{ state \}\), h\(Memory, \{ state \}\), h\(Disk, \{ state \}\), h\(Network, \{ state \}\), h\(ModelHealth, \{ state, locale \}\)\)/);
  assert.match(rule('.dshr-health'), /flex:1;display:flex;flex-direction:column/);
  assert.match(rule('.dshr-timeline'), /flex:1/);
  assert.match(rule('.dshr-tl'), /flex:1/);
  const health = section('ModelHealth', 'Capacities');
  for (const key of ['healthInsufficient', 'healthNone', 'healthUnavailable', 'healthNote', 'healthFormula', 'lastError', 'byPurpose', 'perModel']) assert.ok(health.includes(key), key);
  assert.doesNotMatch(health, /brand-primary/);
  // Stacked minute bars are clamped inside the chart and the chart cannot grow without bound.
  assert.match(source, /Math\.min\(y, Math\.max\(1\.5, count \* scale\)\)/);
  assert.match(rule('.dshr-tl'), /max-height:160px/);
});
