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
