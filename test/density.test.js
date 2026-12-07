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

test('normal detail omits administrative footers and duplicate cadence', () => {
  assert.doesNotMatch(source, /t\('minute'\)/);
  assert.doesNotMatch(source, /className: 'dshr-scope'/);
  assert.doesNotMatch(source, /h\('select'/);
  assert.doesNotMatch(source, /t\('sampler'/);
  assert.doesNotMatch(section('Memory', 'Table'), /Spark/);
  assert.match(section('Network', 'Capacities'), /interfaces\.length > 1 \? h\(Table/);
  assert.equal((source.match(/t\('mountScope'\)/g) || []).length, 0);
  assert.doesNotMatch(section('Capacities', 'Processes'), /t\('every'\)|const sampled|aside/);
  assert.doesNotMatch(section('ModelHealth', 'Capacities'), /healthNote|windowSince|trackingSince/);
});

test('every metric survives the redesign', () => {
  const cpu = section('Cpu', 'Memory');
  for (const metric of ['cpu?.percent', 'cpu?.iowaitPercent', 'cpu?.stealPercent', 'state.cpuHistory']) assert.ok(cpu.includes(metric), metric);
  // CPU is one average-usage curve, like Disk/Network: no per-core list.
  assert.doesNotMatch(cpu, /cpu\?\.cores|core\.percent|dshr-cores?|perCore/);
  assert.doesNotMatch(source, /dshr-cores?\b|\bperCore\b|t\('core'|\bcore: '/);
  const memory = section('Memory', 'Table');
  for (const metric of ['usage', 'memoryAmount', 'availableBytes', 'cachedBytes', 'swapTotalBytes', 'swapUsedBytes']) assert.ok(memory.includes(metric), metric);
  const disk = section('Disk', 'Network');
  for (const metric of ['readBytesPerSecond', 'writeBytesPerSecond', 'readIops', 'writeIops', 'awaitMs', 'utilPercent', 'selectionCaption']) assert.ok(disk.includes(metric), metric);
  const network = section('Network', 'Capacities');
  for (const metric of ['receiveBytesPerSecond', 'transmitBytesPerSecond', 'selectionCaption']) assert.ok(network.includes(metric), metric);
  const processes = section('Processes', 'Overlay');
  for (const metric of ['item.pid', 'item.user', 'item.name', 'item.cpuPercent', 'item.rssBytes', 'processes.total']) assert.ok(processes.includes(metric), metric);
  assert.match(processes, /percent\(item\.cpuPercent, t, false\)/);
  assert.match(processes, /sortHeader\('cpu', 'processCpuColumn'\)/);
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
  assert.match(capacity, /const \{ hasCapacity, fresh, statusKey \} = capacityView\(state, item\)/);
  assert.match(source, /const refreshing = item\.status === 'loading' && hasCapacity/);
  assert.match(capacity, /h\(Bar, \{ value: hasCapacity \? usage : null, label, fresh \}\)/);
  for (const key of ['capacityLoading', 'capacityTimeout', 'capacityError', 'capacityStale', 'item.availableBytes']) assert.ok(source.includes(key), key);
  // Only process cells truncate; model names and error values wrap in full.
  assert.deepEqual([...panel.matchAll(/([^}\n]*)\{[^}]*text-overflow:ellipsis/g)].map((match) => match[1]), ['.dshr-procs td', '.dshr-dialog .dshr-proc-toggle']);
  assert.match(section('ModelHealth', 'Capacities'), /title: `\$\{item\.provider\}\/\$\{item\.model\}`/);
  assert.match(section('Processes', 'Overlay'), /title: item\.name/);
  assert.match(rule('.dshr-cap-name'), /overflow-wrap:anywhere/);
});

test('native dialog, keyboard scroll and theme-only colours remain intact', () => {
  assert.match(rule('.dshr-dialog'), /pointer-events:auto/);
  assert.match(rule('.dshr-dialog::backdrop'), /pointer-events:auto/);
  assert.match(rule('.dshr-col'), /min-height:0;overflow:auto/);
  assert.match(rule('.dshr-pane'), /min-height:0;min-width:0;overflow:auto/);
  assert.match(source, /className: 'dshr-col', tabIndex: 0, role: 'region'/);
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

test('capability warnings remain visible without a guide row', () => {
  assert.match(rule('.dshr-resource-note'), /font-size:11px;line-height:1\.5/);
  assert.match(rule('.dshr-resource-note'), /color:var\(--dsw-alias-label-secondary\)/);
  assert.match(rule('.dshr-resource-note'), /overflow-wrap:anywhere/);
  assert.doesNotMatch(rule('.dshr-resource-note'), /background|border-radius/);
  assert.match(rule('.dshr-body[data-resources=false]'), /grid-template-columns:minmax\(0,1fr\)/);
  const overlay = source.slice(source.indexOf('function Overlay()'));
  assert.match(overlay, /const resources = resourcesAvailable\(data\)/);
  assert.match(overlay, /const capabilityNote = resourceNote\(data, t\)/);
  assert.equal((overlay.match(/className: 'dshr-resource-note'/g) || []).length, 1);
  assert.match(overlay, /!resources && capabilityNote && h\('p', \{ className: 'dshr-resource-note', role: 'status' \}, capabilityNote\)/);
  assert.match(overlay, /'data-resources': resources/);
  assert.match(overlay, /resources && h\(React\.Fragment, null, h\(Cpu/);
  assert.match(overlay, /resources && h\(Splitter, \{ orientation: 'vertical'/);
  assert.match(overlay, /resources && h\('div', \{ className: 'dshr-col dshr-side'/);
  assert.match(overlay, /h\(Network, \{ state \}\)\),\s*h\(ModelHealth, \{ state, locale \}\)/);
  assert.doesNotMatch(overlay, /resources && h\(ModelHealth/);
  assert.match(overlay, /host\?\.hostname \? t\('hostLabel'/);
  assert.doesNotMatch(source, /MetricGuide|dshr-guide/);
});

test('model health fills the bottom of the left column with hairline content, not a card', () => {
  assert.match(source, /'aria-label': t\('overview'\) \},\s*resources && h\(React\.Fragment, null, h\(Cpu, \{ state \}\), h\(Memory, \{ state \}\), h\(Disk, \{ state \}\), h\(Network, \{ state \}\)\),\s*h\(ModelHealth, \{ state, locale \}\)\)/);
  assert.match(rule('.dshr-health'), /flex:1;display:flex;flex-direction:column/);
  assert.match(rule('.dshr-timeline'), /flex:1/);
  assert.match(rule('.dshr-tl'), /flex:1/);
  const health = section('ModelHealth', 'Capacities');
  for (const key of ['healthUnavailable', 'healthFormula', 'lastError', 'perModel']) assert.ok(health.includes(key), key);
  assert.doesNotMatch(health, /brand-primary/);
  // Stacked minute bars are clamped inside the chart and the chart cannot grow without bound.
  assert.match(source, /Math\.min\(y, Math\.max\(1\.5, count \* scale\)\)/);
  assert.match(rule('.dshr-tl'), /max-height:160px/);
});


test('detail removes guide, load average, samples and purpose summary but preserves errors', () => {
  assert.doesNotMatch(source, /MetricGuide|dshr-guide|metricHelp|modelSamples|modelTableNote|dshr-samples-toggle|showPurposes|byPurpose|purposeValue/);
  const overlay = source.slice(source.indexOf('function Overlay()'));
  assert.doesNotMatch(overlay, /t\('every'|time\(data.sampledAt/);
  assert.match(overlay, /notice && h\('p', \{ className: 'dshr-banner'/);
  assert.match(overlay, /state.error && h\('button'/);
  const capacities = section('Capacities', 'Processes');
  assert.match(capacities, /capacityProblem\(item, statusKey, t\)/);
  assert.match(capacities, /!fresh && valid\(item.sampledAt\) && t\('sampled'/);
  const cpu = section('Cpu', 'Memory');
  assert.doesNotMatch(cpu, /loadShort|cpu\?\.load|t\('load'\)/);
  assert.match(cpu, /h\(Spark, \{ state, history: state.cpuHistory, windowMs: CPU_HISTORY_MS, series: \['cpu'\], label: t\('cpu'\), scale: cpuCeiling \}\)/);
  const io = section('IoLead', 'Disk');
  assert.match(io, /h\(Spark, \{ state, series, label \}\)/, 'I/O keeps the one-minute defaults');
  const health = section('ModelHealth', 'Capacities');
  assert.doesNotMatch(health, /sampleKey|sampleModel|sampleId|useState|onClick|byPurpose|healthData.purposes/);
  assert.match(health, /percent\(itemRating.value, t\)/);
});


test('model health goes directly to the seven-column table without a summary block', () => {
  const model = section('ModelHealth', 'Capacities');
  assert.doesNotMatch(source, /modelSummary|dshr-health-metrics|minuteRequests|typicalLatency|errorsCol|modelErrorsTitle/);
  assert.doesNotMatch(model, /h\('dl'|className: 'dshr-kvs'|item.failure/);
  assert.match(model, /\['modelCol', 'healthCol', 'modelRpm', 'meanLatency', 'p50Latency', 'p95', 'lastError'\]/);
  const columns = model.slice(model.indexOf("h('colgroup'"), model.indexOf("h('thead'"));
  assert.match(columns, /h\('col', \{ className: 'dshr-c-model' \}\)/);
  assert.match(columns, /Array.from\(\{ length: 6 \}.*className: 'dshr-c-metric'/);
  for (const key of ['meanMs', 'p50Ms', 'p95Ms']) assert.ok(model.includes(`latency(item.${key}, t)`), key);
  assert.match(model, /failureText\(item.lastFailure\)/);
  assert.match(rule('.dshr-models .dshr-table'), /table-layout:fixed;width:100%;min-width:0/);
  assert.match(rule('.dshr-models td,.dshr-models th'), /white-space:normal/);
});


test('model names stay readable while all six data columns share equal width and alignment', () => {
  assert.match(rule('.dshr-models col.dshr-c-model'), /width:28%/);
  assert.match(rule('.dshr-models col.dshr-c-metric'), /width:12%/);
  assert.match(rule('.dshr-models .dshr-num'), /text-align:center/);
  assert.match(rule('.dshr-models td:last-child,.dshr-models th:last-child'), /padding-inline-end:3px/);
  assert.match(rule('.dshr-model-name,.dshr-model-provider'), /display:block;white-space:normal;overflow-wrap:anywhere/);
  assert.doesNotMatch(rule('.dshr-models td,.dshr-models th'), /hidden|ellipsis/);
  const model = section('ModelHealth', 'Capacities');
  assert.match(model, /className: 'dshr-model-name' \}, item.model/);
  assert.match(model, /className: 'dshr-model-provider' \}, item.provider/);
  assert.match(model, /className: 'dshr-scroll dshr-models', tabIndex: 0, role: 'region'/);
  assert.match(model, /title: meanLatencyTitle\(item, size, t\)/);
});


test('model table fits its panel without a forced horizontal scrollbar or clipped cells', () => {
  assert.match(rule('.dshr-models'), /max-width:100%/);
  const table = rule('.dshr-models .dshr-table');
  assert.match(table, /table-layout:fixed;width:100%;min-width:0/);
  assert.doesNotMatch(table, /min-width:[1-9]\d*px/);
  const cells = rule('.dshr-models td,.dshr-models th');
  assert.match(cells, /padding:3px 3px/);
  assert.match(cells, /white-space:normal;overflow-wrap:anywhere/);
  assert.doesNotMatch(cells, /hidden|ellipsis|nowrap|font-size/);
  assert.match(rule('.dshr-models .dshr-hdot'), /width:4px;height:4px;margin-inline-end:3px/);
  assert.match(rule('.dshr-models .dshr-num'), /text-align:center/);
  assert.equal(28 + 6 * 12, 100, 'column percentages fit the available width');
  assert.doesNotMatch(rule('.dshr-models'), /overflow-x:hidden/);
});


test('minute health empty state is gray across dock headline and model rows', () => {
  const model = section('ModelHealth', 'Capacities');
  assert.match(model, /const rating = minuteHealth\(overall\)/);
  assert.match(model, /const value = rating.value/);
  assert.match(model, /const itemRating = minuteHealth\(item\)/);
  assert.match(model, /'data-health-idle': !coloured/);
  assert.match(rule('.dshr-models [data-health-idle=true]'), /color:var\(--dsw-alias-label-secondary\)/);
  assert.match(model, /'data-tone': fresh && valid\(value\) \? 'known' : 'unknown'/);
  assert.match(model, /h\(Bar, \{ value, label: t\('modelHealth'\), fresh: fresh && valid\(value\)/);
  assert.doesNotMatch(model, /aside:|asideTitle:|const summary|dshr-health-sum/);
  assert.match(model, /className: 'dshr-lead', title: t\('healthFormula'\)/);
  assert.doesNotMatch(model, /overall.healthPercent|item.healthPercent|reliableAfter|healthFew|chatWindow/);
});


test('health heading and gray meter have no adjacent explanatory labels', () => {
  const model = section('ModelHealth', 'Capacities');
  assert.match(model, /return h\(Section, \{ title: t\('modelHealth'\), className: 'dshr-health' \}/);
  const lead = model.slice(model.indexOf("h('div', { className: 'dshr-lead'"), model.indexOf('models.length ?'));
  assert.match(lead, /h\('strong'/);
  assert.match(lead, /h\(Bar/);
  assert.doesNotMatch(lead, /h\('span'|summary|healthNone|healthInsufficient|healthMinute/);
  assert.doesNotMatch(source, /dshr-health-sum|healthMinute:|healthNone:|healthInsufficient:/);
  assert.match(lead, /'data-tone': fresh && valid\(value\) \? 'known' : 'unknown'/);
  assert.match(lead, /fresh: fresh && valid\(value\)/);
});


test('timeline keeps only concise outcome legend with all failures in the error stack', () => {
  const timeline = section('Timeline', 'ModelHealth');
  assert.doesNotMatch(timeline, /healthTimeline|完成请求\/分钟/);
  assert.match(timeline, /timeline.map\(outcomeTotals\)/);
  assert.match(timeline, /totals.some\(counts => counts === null\)/);
  assert.match(timeline, /t\('timelineUnavailable'\)/);
  assert.doesNotMatch(timeline, /\?\? \{ success: 0/);
  assert.match(timeline, /\['err', counts.failure\]/);
  assert.match(timeline, /\['other', counts.cancelled\]/);
  assert.match(timeline, /sum.failure \+ counts.failure/);
  assert.match(timeline, /sum.other \+ counts.cancelled/);
  assert.match(timeline, /legend\('err', 'health.failure'\)/);
  assert.match(timeline, /'aria-label': t\('timelineAria'/);
});
