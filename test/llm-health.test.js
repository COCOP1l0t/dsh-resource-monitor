import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFinish, createLlmHealth, observeStream } from '../host/llm-health.js';

const fail = (code, status) => ({ kind: 'error', failure: { message: 'x', code, ...(status === undefined ? {} : { status }) } });
async function* stream(chunks, { throwAfter } = {}) {
  for (const chunk of chunks) yield chunk;
  if (throwAfter) throw throwAfter;
}
const drain = async (iterable) => { const out = []; for await (const chunk of iterable) out.push(chunk); return out; };
const finish = (reason) => ({ type: 'finish', reason });
const text = { type: 'text-delta', text: 'hi' };

test('finish reasons split into scored success/failure and unscored config, refusal and cancellation', () => {
  for (const kind of ['stop', 'tool-calls', 'max-tokens']) assert.equal(classifyFinish({ kind }), 'success');
  assert.equal(classifyFinish({ kind: 'aborted', failure: { code: 'ABORTED' } }), 'aborted');
  for (const code of ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE', 'MALFORMED_RESPONSE', 'INVALID_RESPONSE', 'PI_AI_ERROR', 'UNKNOWN', 'SOMETHING_NEW']) {
    assert.equal(classifyFinish(fail(code)), 'failure', code);
  }
  assert.equal(classifyFinish(fail('HTTP_503')), 'failure');
  assert.equal(classifyFinish(fail('HTTP_429')), 'failure');
  assert.equal(classifyFinish(fail('PI_AI_ERROR', 502)), 'failure');
  assert.equal(classifyFinish(fail('HTTP_408')), 'failure');
  assert.equal(classifyFinish(fail('UNKNOWN', 425)), 'failure');
  // A known code is more specific than its status: a 429 balance error is a refusal, not overload.
  assert.equal(classifyFinish(fail('QUOTA', 429)), 'refused');
  assert.equal(classifyFinish(fail('CONTENT_REFUSED', 500)), 'refused');
  assert.equal(classifyFinish(fail('INVALID_REQUEST', 500)), 'config');
  assert.equal(classifyFinish(fail('ABORTED')), 'aborted', 'an abort reported as an error is still a cancellation');
  for (const code of ['AUTH', 'MISSING_CREDENTIAL', 'INVALID_REQUEST', 'CONTEXT_WINDOW_EXCEEDED', 'UNSUPPORTED_OPTION', 'UNKNOWN_MODEL', 'NO_ADAPTER', 'HTTP_404']) {
    assert.equal(classifyFinish(fail(code)), 'config', code);
  }
  for (const code of ['CONTENT_REFUSED', 'QUOTA', 'ACCOUNT_QUOTA']) assert.equal(classifyFinish(fail(code)), 'refused', code);
  assert.equal(classifyFinish(undefined), 'failure');
});

test('observer passes every chunk through unchanged and reports the first finish once', async () => {
  const reasons = [];
  const chunks = [text, finish({ kind: 'stop' }), finish(fail('SERVER'))];
  const out = await drain(observeStream(stream(chunks), reason => reasons.push(reason)));
  assert.deepEqual(out, chunks);
  assert.deepEqual(reasons, [{ kind: 'stop' }]);
});

test('observer treats early consumer exit as cancelled and closes the source', async () => {
  const reasons = [];
  let closed = false;
  async function* source() { try { yield text; yield text; yield finish({ kind: 'stop' }); } finally { closed = true; } }
  for await (const chunk of observeStream(source(), reason => reasons.push(reason))) { if (chunk) break; }
  assert.deepEqual(reasons, [{ kind: 'aborted' }]);
  assert.equal(closed, true, 'return() reaches the provider generator');
});

test('observer forwards throw() to the source and reports a cancellation', async () => {
  const reasons = [];
  const seen = [];
  async function* source() { try { yield text; } catch (error) { seen.push(error.message); yield finish({ kind: 'stop' }); } }
  const iterator = observeStream(source(), reason => reasons.push(reason))[Symbol.asyncIterator]();
  assert.equal(iterator[Symbol.asyncIterator](), iterator, 'the iterator is itself iterable');
  await iterator.next();
  assert.deepEqual(await iterator.throw(new Error('stop')), { done: false, value: finish({ kind: 'stop' }) });
  assert.deepEqual(seen, ['stop']);
  assert.deepEqual(reasons, [{ kind: 'aborted' }]);
});

test('streams cut short by middleware are not blamed on the provider, and errors are rethrown', async () => {
  let reasons = [];
  await drain(observeStream(stream([text]), reason => reasons.push(reason)));
  assert.deepEqual(reasons, [null], 'dsh-llm always ends an adapter stream with finish, so a missing one is not the model');
  reasons = [];
  const error = Object.assign(new Error('socket'), { code: 'TRANSPORT' });
  await assert.rejects(drain(observeStream(stream([text], { throwAfter: error }), reason => reasons.push(reason))), error);
  assert.deepEqual(reasons, [null]);
  const health = createLlmHealth();
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, null);
  assert.equal(health.snapshot().overall.attempts, 0);
});

test('one dispatch is reported once even if its stream is iterated twice', async () => {
  const reasons = [];
  const observed = observeStream({ [Symbol.asyncIterator]: () => stream([finish({ kind: 'stop' })]) }, reason => reasons.push(reason));
  await drain(observed);
  await drain(observed);
  assert.deepEqual(reasons, [{ kind: 'stop' }]);
});

test('a throwing recorder never breaks the model stream', async () => {
  const chunks = [text, finish({ kind: 'stop' })];
  assert.deepEqual(await drain(observeStream(stream(chunks), () => { throw new Error('boom'); })), chunks);
});

test('waterfall listener calls next exactly once and keeps no request data', async () => {
  let clock = 1_000_000;
  const health = createLlmHealth({ now: () => clock });
  let calls = 0;
  const request = { provider: 'p', model: 'm', messages: [{ role: 'user', content: 'secret' }] };
  const out = health.listener(request, () => { calls += 1; clock += 250; return stream([text, finish({ kind: 'stop' })]); });
  clock += 750;
  await drain(out);
  assert.equal(calls, 1);
  const view = health.snapshot({ detail: true });
  assert.doesNotMatch(JSON.stringify(view), /secret|messages/);
  assert.equal(view.overall.success, 1);
  assert.equal(view.overall.p50Ms, 1000, 'latency runs from dispatch to the finish chunk');
  assert.deepEqual(view.models.map(item => [item.provider, item.model, item.purposes]), [['p', 'm', ['chat']]]);
});

test('health is success / (success + provider failures) over the most recent attempts, from the first one', async () => {
  let clock = 10 * 60_000;
  const health = createLlmHealth({ now: () => clock, windowSize: 30 });
  const run = (reason, purpose) => drain(health.listener({ provider: 'aihub', model: 'flash', purpose }, () => stream([finish(reason)])));
  assert.equal(health.snapshot().overall.healthPercent, null, 'nothing to rate before the first request');
  await run({ kind: 'stop' });
  assert.equal(health.snapshot().overall.healthPercent, 100, 'a single finished attempt is already rated');
  for (let i = 0; i < 2; i += 1) await run({ kind: 'stop' });
  await run(fail('RATE_LIMIT', 429));
  await run({ kind: 'tool-calls' });
  await run(fail('AUTH', 401));
  await run(fail('QUOTA'));
  await run({ kind: 'aborted', failure: { code: 'ABORTED' } });
  await run({ kind: 'stop' }, 'session-title');
  let view = health.snapshot({ detail: true });
  assert.deepEqual(
    { success: view.overall.success, failure: view.overall.failure, config: view.overall.config, refused: view.overall.refused, aborted: view.overall.aborted, scored: view.overall.scored, attempts: view.overall.attempts },
    { success: 4, failure: 1, config: 1, refused: 1, aborted: 1, scored: 5, attempts: 8 },
  );
  // Background purposes stay out of the headline but appear per purpose and per model.
  assert.equal(view.models[0].attempts, 9);
  assert.deepEqual(view.models[0].purposes, ['chat', 'session-title']);
  assert.equal(view.overall.healthPercent, 4 / 5 * 100);
  assert.deepEqual(view.overall.lastFailure, { at: clock, kind: 'refused', code: 'QUOTA' });
  assert.equal(view.overall.since, 10 * 60_000);
  assert.deepEqual(view.purposes.map(item => [item.purpose, item.attempts]).sort(), [['chat', 8], ['session-title', 1]]);
  assert.equal(view.timeline.length, 60);
  assert.equal(view.timeline.at(-1).success, 5);
  // A quiet hour does not blank the rating: the window is by count, not by time.
  clock += 2 * 60 * 60_000;
  view = health.snapshot({ detail: true });
  assert.equal(view.overall.healthPercent, 80);
  assert.equal(view.models[0].attempts, 9);
  assert.equal(view.timeline.reduce((sum, bucket) => sum + bucket.success, 0), 0, 'the chart is still the last hour');
  // Thirty newer attempts push every older outcome out of the window.
  for (let i = 0; i < 27; i += 1) await run({ kind: 'stop' });
  await run(fail('SERVER', 503));
  await run(fail('TIMEOUT'));
  await run(fail('TRANSPORT'));
  view = health.snapshot({ detail: true });
  assert.equal(view.overall.attempts, 30);
  assert.equal(view.overall.healthPercent, 90);
  assert.equal(view.overall.config, 0);
  assert.equal(view.overall.since, clock);
  assert.equal(view.models[0].attempts, 30);
  assert.deepEqual(view.models[0].lastFailure, { at: clock, kind: 'failure', code: 'TRANSPORT' });
  health.dispose();
  assert.equal(health.snapshot().overall.attempts, 0);
});

test('only cancelled or unscored attempts leave the rating empty', async () => {
  const health = createLlmHealth();
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, { kind: 'aborted' });
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, fail('AUTH', 401));
  const { overall } = health.snapshot();
  assert.equal(overall.attempts, 2);
  assert.equal(overall.healthPercent, null);
});

test('scope memory stays bounded', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => ++clock, maxModels: 3, windowSize: 10 });
  for (let i = 0; i < 10; i += 1) health.record({ provider: 'p', model: `m${i}`, purpose: 'chat', startedAt: clock }, { kind: 'stop' });
  for (let i = 0; i < 50; i += 1) health.record({ provider: 'p', model: 'm9', purpose: 'chat', startedAt: clock }, { kind: 'stop' });
  const view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(item => item.model).sort(), ['m7', 'm8', 'm9']);
  assert.equal(view.overall.attempts, 10);
  assert.equal(view.models.find(item => item.model === 'm9').attempts, 10);
});

test('the compact snapshot omits per-model detail', () => {
  const health = createLlmHealth();
  const view = health.snapshot();
  assert.equal(view.models, undefined);
  assert.equal(view.timeline, undefined);
  assert.equal(view.windowSize, 100);
});

test('a stream still running at dispose records nothing and keeps flowing', async () => {
  const health = createLlmHealth();
  const iterator = health.listener({ provider: 'p', model: 'm' }, () => stream([text, finish({ kind: 'stop' })]))[Symbol.asyncIterator]();
  await iterator.next();
  health.dispose();
  assert.deepEqual(await iterator.next(), { done: false, value: finish({ kind: 'stop' }) });
  assert.equal(health.snapshot({ detail: true }).overall.attempts, 0);
});

test('the snapshot reports idle time, reliability and sample-gated p95', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const view = () => health.snapshot().overall;
  assert.equal(view().idleMs, null);
  for (let i = 0; i < 19; i += 1) { clock += 1000; health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: clock - 100 - i }, { kind: 'stop' }); }
  assert.equal(view().p95Ms, null, 'p95 of fewer than 20 samples is withheld');
  assert.equal(view().p50Ms, 109);
  clock += 1000;
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: clock - 500 }, { kind: 'stop' });
  assert.equal(view().p95Ms, 118);
  clock += 45 * 60_000;
  assert.equal(view().idleMs, 45 * 60_000);
  const detail = health.snapshot({ detail: true });
  assert.equal(detail.models[0].idleMs, 45 * 60_000, 'per-model rows carry their own idle time');
  assert.equal(detail.purposes[0].idleMs, 45 * 60_000);
  const { reliableAfter, staleAfterMs } = health.snapshot();
  assert.deepEqual({ reliableAfter, staleAfterMs }, { reliableAfter: 10, staleAfterMs: 30 * 60_000 });
});

test('the hourly chart reuses slots after an hour instead of double-counting', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const total = () => health.snapshot({ detail: true }).timeline.reduce((sum, bucket) => sum + bucket.success, 0);
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, { kind: 'stop' });
  clock += 59 * 60_000;
  assert.equal(total(), 1);
  clock += 2 * 60_000;
  assert.equal(total(), 0);
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: clock }, { kind: 'stop' });
  assert.equal(total(), 1);
});

test('purpose scopes are bounded too', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => ++clock, maxPurposes: 2 });
  for (const purpose of ['chat', 'compaction', 'session-title']) health.record({ provider: 'p', model: 'm', purpose, startedAt: clock }, { kind: 'stop' });
  assert.deepEqual(health.snapshot({ detail: true }).purposes.map(item => item.purpose), ['session-title', 'compaction']);
});

test('the one-minute window counts requests sent and the success rate of every purpose', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const run = (reason, purpose = 'chat') => drain(health.listener({ provider: 'p', model: 'm', purpose }, () => stream([finish(reason)])));
  assert.deepEqual(health.snapshot().recent, { windowMs: 60_000, requests: 0, finished: 0, success: 0, failure: 0, config: 0, refused: 0, aborted: 0, scored: 0, healthPercent: null });
  await run({ kind: 'stop' });
  clock += 10_000;
  await run(fail('RATE_LIMIT'));
  await run({ kind: 'stop' }, 'session-title');
  await run(fail('AUTH'), 'compaction');
  let recent = health.snapshot().recent;
  assert.equal(recent.requests, 4, 'every purpose and every outcome is a request sent');
  assert.equal(recent.scored, 3);
  assert.ok(Math.abs(recent.healthPercent - 200 / 3) < 1e-9);
  // A request still streaming is already sent but not yet finished.
  const iterator = health.listener({ provider: 'p', model: 'm' }, () => stream([text, finish({ kind: 'stop' })]))[Symbol.asyncIterator]();
  recent = health.snapshot().recent;
  assert.deepEqual([recent.requests, recent.finished], [5, 4]);
  await iterator.next(); await iterator.next();
  // The first request ages out of the minute; the rest remain.
  clock = 60_000;
  recent = health.snapshot().recent;
  assert.deepEqual([recent.requests, recent.finished, recent.success, recent.failure], [4, 4, 2, 1]);
  clock = 200_000;
  recent = health.snapshot().recent;
  assert.deepEqual([recent.requests, recent.scored, recent.healthPercent], [0, 0, null], 'an idle minute has no rating');
});

test('the one-minute window stays bounded under a request flood', () => {
  const health = createLlmHealth({ now: () => 0, recentCap: 5 });
  for (let i = 0; i < 20; i += 1) health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, { kind: 'stop' });
  assert.equal(health.snapshot().recent.finished, 5);
});

// RPM is a dispatch window shared by all models, independent of their finished-attempt rings.
test('model RPM counts retries and all purposes, separating providers and slash-containing IDs', async () => {
  const health = createLlmHealth({ now: () => 1000 });
  const run = (provider, model, purpose, reason) => drain(health.listener({ provider, model, purpose }, () => stream([finish(reason)])));
  for (let retry = 0; retry < 5; retry += 1) await run('one', 'shared', 'chat', fail('RATE_LIMIT', 429));
  await run('one', 'shared', 'chat', { kind: 'stop' });
  await run('one', 'shared', 'session-title', { kind: 'stop' });
  await run('one', 'shared', 'compaction', fail('AUTH'));
  await run('two', 'shared', 'auto-review', { kind: 'aborted' });
  await run('one/two', 'three', 'chat', { kind: 'stop' });
  await run('one', 'two/three', 'chat', fail('SERVER'));
  await run('one', 'two/three', 'chat', { kind: 'stop' });
  const view = health.snapshot({ detail: true });
  const rows = new Map(view.models.map(row => [JSON.stringify([row.provider, row.model]), row]));
  assert.equal(rows.size, 4, 'slash-containing IDs must not merge otherwise distinct pairs');
  for (const [provider, model, count] of [['one', 'shared', 8], ['two', 'shared', 1], ['one/two', 'three', 1], ['one', 'two/three', 2]]) {
    const row = rows.get(JSON.stringify([provider, model]));
    assert.equal(row.rpm, count);
    assert.equal(row.attempts, count);
  }
  assert.deepEqual(rows.get('["one","shared"]').purposes, ['chat', 'compaction', 'session-title']);
  assert.equal(rows.get('["one","shared"]').scored, 7);
  assert.equal(rows.get('["one","shared"]').healthPercent, 2 / 7 * 100);
  assert.equal(rows.get('["one/two","three"]').lastFailure, null);
  assert.equal(rows.get('["one","two/three"]').lastFailure.code, 'SERVER');
  assert.equal(view.recent.requests, view.models.reduce((sum, row) => sum + row.rpm, 0));
});

test('the first in-flight model is visible at listener entry without fabricated outcomes', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const request = {
    provider: 'p', model: 'm', purpose: 'compaction',
    messages: [{ role: 'user', content: 'private-prompt' }],
    credentials: { apiKey: 'private-key' },
  };
  let calls = 0;
  const source = health.listener(request, () => {
    calls += 1;
    const view = health.snapshot({ detail: true });
    assert.equal(view.recent.requests, 1, 'count before calling downstream middleware');
    assert.match(view.models[0].id, /^[a-f0-9]{64}$/);
    assert.deepEqual(view.models, [{
      id: view.models[0].id, provider: 'p', model: 'm', purposes: ['compaction'], rpm: 1,
      success: 0, failure: 0, config: 0, refused: 0, aborted: 0,
      attempts: 0, scored: 0, healthPercent: null, p50Ms: null, p95Ms: null,
      lastFailure: null, since: null, lastAt: null, idleMs: null,
    }]);
    assert.deepEqual(view.purposes, [], 'purpose outcome scopes still begin at finish');
    assert.equal(view.overall.attempts, 0);
    assert.equal(view.timeline.reduce((sum, bucket) => sum + bucket.success + bucket.failure, 0), 0);
    assert.doesNotMatch(JSON.stringify(view), /private-prompt|private-key|credentials|messages/);
    return stream([finish({ kind: 'stop' })]);
  });
  assert.equal(calls, 1);
  clock = 1000;
  await drain(source);
  const row = health.snapshot({ detail: true }).models[0];
  assert.equal(row.rpm, 1, 'finish does not count as another dispatch');
  assert.equal(row.attempts, 1);
  assert.equal(row.p50Ms, 1000);
  assert.equal(row.idleMs, 0);
});

test('new sends touch model ordering but never reset finished health idle time', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  await drain(health.listener({ provider: 'p', model: 'old' }, () => stream([finish(fail('SERVER'))])));
  clock = 1000;
  await drain(health.listener({ provider: 'p', model: 'new' }, () => stream([finish({ kind: 'stop' })])));
  clock = 2 * 60 * 60_000;
  const before = health.snapshot({ detail: true }).models.find(row => row.model === 'old');
  assert.equal(before.rpm, 0, 'idle model keeps its health outcome but has zero RPM');
  const inFlight = health.listener({ provider: 'p', model: 'old' }, () => stream([finish({ kind: 'stop' })]));
  const [row] = health.snapshot({ detail: true }).models;
  assert.equal(row.model, 'old', 'dispatch activity moves a model to the top');
  assert.equal(row.rpm, 1);
  assert.deepEqual({ ...row, rpm: 0 }, before, 'sending changes no finished-attempt statistics');
  assert.equal(row.idleMs, clock);
  clock += 1000;
  await drain(inFlight);
  const settled = health.snapshot({ detail: true }).models[0];
  assert.equal(settled.attempts, 2);
  assert.equal(settled.healthPercent, 50);
  assert.equal(settled.idleMs, 0);
});

test('finishing after more than a minute records health without refreshing model RPM', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const inFlight = health.listener({ provider: 'p', model: 'slow' }, () => stream([finish({ kind: 'stop' })]));
  clock = 61_000;
  let view = health.snapshot({ detail: true });
  assert.equal(view.models[0].rpm, 0);
  assert.equal(view.models[0].attempts, 0);
  assert.equal(view.models[0].idleMs, null);
  await drain(inFlight);
  view = health.snapshot({ detail: true });
  assert.equal(view.models[0].rpm, 0);
  assert.equal(view.models[0].attempts, 1);
  assert.equal(view.models[0].p50Ms, 61_000);
  assert.equal(view.models[0].healthPercent, 100);
  assert.equal(view.recent.requests, 0);
  assert.equal(view.recent.finished, 1, 'the finish window remains independent of sends');
});

test('model RPM can exceed 100 without changing the capped health and latency windows', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  for (let i = 0; i < 150; i += 1) {
    const source = health.listener({ provider: 'p', model: 'busy' }, () => stream([finish(i < 50 ? fail('SERVER') : { kind: 'stop' })]));
    clock += 10;
    await drain(source);
  }
  const view = health.snapshot({ detail: true });
  assert.equal(view.models[0].rpm, 150);
  assert.equal(view.models[0].attempts, 100);
  assert.equal(view.models[0].scored, 100);
  assert.equal(view.models[0].healthPercent, 100);
  assert.equal(view.models[0].failure, 0);
  assert.equal(view.models[0].lastFailure, null, 'the first 50 failures aged out by outcome count only');
  assert.equal(view.models[0].p50Ms, 10);
  assert.equal(view.models[0].p95Ms, 10);
  assert.equal(view.overall.attempts, 100);
  assert.equal(view.recent.requests, 150);
  assert.equal(view.recent.failure, 50);
});

test('model RPM expires exactly at recentMs, including the default sixty-second boundary', () => {
  for (const recentMs of [60_000, 250]) {
    let clock = 0;
    const health = createLlmHealth({ now: () => clock, ...(recentMs === 60_000 ? {} : { recentMs }) });
    const send = () => health.listener({ provider: 'p', model: 'm' }, () => stream([]));
    send();
    clock = 1;
    send();
    clock = recentMs - 1;
    assert.equal(health.snapshot({ detail: true }).models[0].rpm, 2);
    clock = recentMs;
    let view = health.snapshot({ detail: true });
    assert.equal(view.models[0].rpm, 1, 'the left endpoint is excluded');
    assert.equal(view.recent.requests, 1);
    send();
    assert.equal(health.snapshot({ detail: true }).models[0].rpm, 2, 'the right endpoint is included');
    clock += 1;
    assert.equal(health.snapshot({ detail: true }).models[0].rpm, 1);
    clock += recentMs;
    view = health.snapshot({ detail: true });
    assert.equal(view.models[0].rpm, 0);
    assert.equal(view.models[0].attempts, 0);
    assert.equal(view.models[0].healthPercent, null);
    assert.equal(view.recent.requests, 0);
  }
});

test('a shared recentCap limits sends across all models rather than per model', () => {
  const health = createLlmHealth({ now: () => 0, recentCap: 5 });
  const send = model => health.listener({ provider: 'p', model }, () => stream([]));
  for (let i = 0; i < 20; i += 1) send('first');
  for (let i = 0; i < 3; i += 1) send('second');
  let view = health.snapshot({ detail: true });
  assert.equal(view.recent.requests, 5);
  assert.deepEqual(view.models.map(row => [row.model, row.rpm]), [['first', 2], ['second', 3]]);
  send('third'); send('third');
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.model, row.rpm]), [['first', 0], ['second', 3], ['third', 2]]);
  assert.equal(view.models.reduce((sum, row) => sum + row.rpm, 0), view.recent.requests);
  assert.ok(view.models.every(row => row.attempts === 0));
});

test('model eviction and recreation reuse retained sends without resurrecting evicted outcomes', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock, maxModels: 2, recentCap: 4 });
  const send = model => health.listener({ provider: 'p', model }, () => stream([finish({ kind: 'stop' })]));
  const old = send('old');
  await drain(old);
  clock += 1;
  const slow = send('slow');
  clock += 1;
  send('new'); // Evicts old; its send still belongs to the shared recent window.
  let view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => row.model), ['new', 'slow']);
  assert.equal(view.recent.requests, 3);
  clock += 1;
  send('old'); // Evicts slow, recreating old with an empty outcome ring.
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.model, row.rpm, row.attempts]), [['old', 2, 0], ['new', 1, 0]]);
  clock += 1;
  await drain(slow); // An evicted in-flight scope is recreated on finish, with its original dispatch RPM.
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.model, row.rpm, row.attempts]), [['slow', 1, 1], ['old', 2, 0]]);
  assert.equal(view.recent.requests, 4, 'finishing an evicted scope does not insert another send');
  clock += 1;
  send('old'); // Shared cap drops its oldest send, leaving two, not three.
  view = health.snapshot({ detail: true });
  assert.equal(view.models[0].model, 'old');
  assert.equal(view.models[0].rpm, 2);
  assert.equal(view.models[1].rpm, 1);
  clock = 60_001;
  await drain(old); // Reobserving its finished stream cannot restore the evicted outcome.
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.model, row.rpm, row.attempts]), [['old', 2, 0], ['slow', 0, 1]]);
  assert.equal(view.recent.requests, 3);
});

test('dispatch activity protects a model from idle eviction without making its health fresh', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock, maxModels: 2 });
  const send = model => health.listener({ provider: 'p', model }, () => stream([finish({ kind: 'stop' })]));
  await drain(send('old'));
  clock = 10;
  send('other');
  clock = 20;
  send('old');
  clock = 30;
  send('new');
  const rows = health.snapshot({ detail: true }).models;
  assert.deepEqual(rows.map(row => row.model), ['new', 'old']);
  assert.equal(rows[1].idleMs, 30);
  assert.equal(rows[1].rpm, 2);
  assert.equal(rows[1].attempts, 1);
});

test('the default model scope limit stays at 64 and detail rows stay at 12 under dispatch flood', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const send = model => health.listener({ provider: 'p', model }, () => stream([]));
  health.record({ provider: 'p', model: 'm0', purpose: 'chat', startedAt: 0 }, { kind: 'stop' });
  clock = 1;
  health.record({ provider: 'p', model: 'm1', purpose: 'chat', startedAt: 1 }, { kind: 'stop' });
  for (let i = 2; i <= 64; i += 1) { clock += 1; send(`m${i}`); }
  let view = health.snapshot({ detail: true });
  assert.equal(view.models.length, 12);
  assert.deepEqual(view.models.map(row => row.model), Array.from({ length: 12 }, (_, i) => `m${64 - i}`));
  clock += 1;
  send('m1');
  view = health.snapshot({ detail: true });
  assert.equal(view.models[0].attempts, 1, 'the second-oldest scope is still retained at a 64-scope cap');
  assert.equal(view.models[0].idleMs, clock - 1);
  clock += 1;
  send('m0');
  view = health.snapshot({ detail: true });
  assert.equal(view.models[0].model, 'm0');
  assert.equal(view.models[0].attempts, 0, 'the oldest scope was evicted at dispatch, before any finish');
  assert.equal(view.models[0].rpm, 1);
  assert.equal(view.models.length, 12);
});

test('compact snapshots keep the same payload shape even when dispatch creates a model', () => {
  const health = createLlmHealth({ now: () => 0 });
  health.listener({ provider: 'p', model: 'm' }, () => stream([]));
  const view = health.snapshot();
  assert.deepEqual(Object.keys(view).sort(), ['minAttempts', 'overall', 'primaryPurpose', 'recent', 'reliableAfter', 'staleAfterMs', 'trackingSince', 'windowSize']);
  assert.equal(view.recent.requests, 1);
  assert.doesNotMatch(JSON.stringify(view), /"rpm"|"models"|"purposes"|"timeline"/);
});

test('repeated stream observation and disposal never duplicate or resurrect model RPM', async () => {
  const health = createLlmHealth({ now: () => 0 });
  const replayable = { [Symbol.asyncIterator]: () => stream([text, finish({ kind: 'stop' }), finish(fail('SERVER'))]) };
  const observed = health.listener({ provider: 'p', model: 'm' }, () => replayable);
  assert.equal(health.snapshot({ detail: true }).models[0].rpm, 1);
  await drain(observed);
  await drain(observed);
  let view = health.snapshot({ detail: true });
  assert.equal(view.models[0].rpm, 1);
  assert.equal(view.models[0].attempts, 1);
  assert.equal(view.models[0].failure, 0);
  const pending = health.listener({ provider: 'p', model: 'pending' }, () => replayable);
  assert.equal(health.snapshot().recent.requests, 2);
  health.dispose();
  health.dispose();
  await drain(pending);
  await drain(observed);
  let calls = 0;
  assert.equal(health.listener({ provider: 'p', model: 'after-dispose' }, () => { calls += 1; return replayable; }), replayable);
  assert.equal(calls, 1);
  health.record({ provider: 'p', model: 'ignored', purpose: 'chat' }, { kind: 'stop' });
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models, []);
  assert.deepEqual(view.purposes, []);
  assert.equal(view.overall.attempts, 0);
  assert.equal(view.recent.requests, 0);
  assert.equal(view.recent.finished, 0);
  assert.equal(view.timeline.reduce((sum, bucket) => sum + bucket.success + bucket.failure, 0), 0);
});


test('per-model purpose labels stay bounded on dispatch and finish with LRU refresh', async () => {
  for (const complete of [false, true]) {
    const health = createLlmHealth({ now: () => 0, maxPurposes: 2 });
    const send = async purpose => {
      const observed = health.listener({ provider: 'p', model: 'm', purpose }, () => stream([finish({ kind: 'stop' })]));
      if (complete) await drain(observed);
    };
    for (let i = 0; i < 10_000; i += 1) await send(`purpose-${i}`);
    let view = health.snapshot({ detail: true });
    assert.deepEqual(view.models[0].purposes, ['purpose-9998', 'purpose-9999']);
    assert.ok(JSON.stringify(view.models[0]).length < 1000);
    assert.equal(view.models[0].attempts, complete ? 100 : 0);
    await send('purpose-9998');
    await send('latest');
    view = health.snapshot({ detail: true });
    assert.deepEqual(view.models[0].purposes, ['latest', 'purpose-9998'], 'touching a purpose refreshes its position');
    assert.equal(view.purposes.length, complete ? 2 : 0);
  }
  const direct = createLlmHealth({ now: () => 0, maxPurposes: 2 });
  for (let i = 0; i < 1000; i += 1) direct.record({ provider: 'p', model: 'm', purpose: `p${i}` }, { kind: 'stop' });
  assert.deepEqual(direct.snapshot({ detail: true }).models[0].purposes, ['p998', 'p999']);
});

test('observer accepts synchronous async-iterator results and thenables without changing chunks', async () => {
  const chunks = [text, finish({ kind: 'stop' }), finish(fail('SERVER'))];
  for (const wrap of [result => result, result => ({ then(resolve) { resolve(result); } })]) {
    const reasons = [];
    const source = { [Symbol.asyncIterator]() {
      let i = 0;
      return { next() { return wrap(i < chunks.length ? { value: chunks[i++], done: false } : { done: true }); } };
    } };
    assert.deepEqual(await drain(source), chunks, 'the source itself is legal');
    const observed = observeStream(source, reason => reasons.push(reason));
    const out = await drain(observed);
    out.forEach((chunk, i) => assert.equal(chunk, chunks[i]));
    await drain(observed);
    assert.deepEqual(reasons, [{ kind: 'stop' }]);
  }
});

test('observer settles synchronous next throws once and rethrows the identical error', () => {
  const error = new Error('synchronous middleware failure');
  const reasons = [];
  const receiver = { next(arg) { assert.equal(this, receiver); assert.equal(arg, 7); throw error; } };
  const iterator = observeStream({ [Symbol.asyncIterator]: () => receiver }, reason => reasons.push(reason))[Symbol.asyncIterator]();
  assert.throws(() => iterator.next(7), thrown => thrown === error);
  assert.throws(() => iterator.next(7), thrown => thrown === error);
  assert.deepEqual(reasons, [null]);
});

test('observer preserves synchronous return and throw delegation and ignores recorder errors', async () => {
  const reasons = [];
  const error = new Error('stop');
  const returned = { done: true, value: 'returned' };
  const thrown = { done: true, value: 'thrown' };
  const receiver = {
    next() { return { done: false, value: text }; },
    return(value) { assert.equal(this, receiver); assert.equal(value, 7); return returned; },
    throw(value) { assert.equal(this, receiver); assert.equal(value, error); return thrown; },
  };
  const iterator = observeStream({ [Symbol.asyncIterator]: () => receiver }, reason => { reasons.push(reason); throw new Error('recorder'); })[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value, text);
  assert.equal(iterator.return(7), returned);
  assert.equal(iterator.throw(error), thrown);
  assert.deepEqual(reasons, [{ kind: 'aborted' }]);
});

test('complete long provider/model identities remain isolated with bounded public labels and stable IDs', async () => {
  const prefix = 'same/'.repeat(1000);
  const pairs = [[prefix + 'provider-A', 'm'], [prefix + 'provider-B', 'm'], ['p', prefix + 'model-A'], ['p', prefix + 'model-B']];
  const health = createLlmHealth({ now: () => 0 });
  const sources = pairs.map(([provider, model]) => health.listener({ provider, model }, () => stream([finish({ kind: 'stop' })])));
  let rows = health.snapshot({ detail: true }).models;
  assert.equal(rows.length, 4);
  const ids = rows.map(row => row.id);
  assert.equal(new Set(ids).size, 4);
  assert.ok(rows.every(row => row.rpm === 1 && row.attempts === 0));
  for (const row of rows) {
    assert.match(row.id, /^[a-f0-9]{64}$/);
    assert.ok(row.provider.length <= 120 && row.model.length <= 120);
  }
  assert.doesNotMatch(JSON.stringify(rows), /provider-A|provider-B|model-A|model-B/);
  for (const source of sources) await drain(source);
  await drain(health.listener({ provider: pairs[0][0], model: pairs[0][1] }, () => stream([finish(fail('SERVER'))])));
  rows = health.snapshot({ detail: true }).models;
  assert.equal(rows.length, 4, 'the same full identity reuses its scope');
  const first = rows.find(row => row.id === ids[0]);
  assert.deepEqual([first.rpm, first.attempts, first.healthPercent], [2, 2, 50]);
  assert.ok(rows.filter(row => row !== first).every(row => row.rpm === 1 && row.healthPercent === 100));
  const secondMonitor = createLlmHealth({ now: () => 0 });
  secondMonitor.record({ provider: pairs[0][0], model: pairs[0][1], purpose: 'chat' }, { kind: 'stop' });
  assert.equal(secondMonitor.snapshot({ detail: true }).models[0].id, ids[0], 'direct record and listener use the same stable identity');
});
