import { readFile, statfs } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { assertMountIdentity, safeNumber } from './linux.js';

export function capacityFromStatfs(stat) {
  const fields = ['bsize', 'blocks', 'bfree', 'bavail'];
  if (fields.some(key => typeof stat?.[key] !== 'bigint') || stat.bsize <= 0n || stat.blocks < 0n || stat.bfree < 0n || stat.bfree > stat.blocks) {
    throw new Error('Invalid statfs counters');
  }
  // Negative bavail is possible when a filesystem/quota is overcommitted.
  const available = stat.bavail < 0n ? 0n : stat.bavail;
  if (available > stat.blocks) throw new Error('Invalid statfs available blocks');
  return {
    totalBytes: safeNumber(stat.blocks * stat.bsize),
    usedBytes: safeNumber((stat.blocks - stat.bfree) * stat.bsize),
    availableBytes: safeNumber(available * stat.bsize),
  };
}

async function run() {
  let result;
  try {
    const path = process.argv[2];
    if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) throw new Error('Invalid capacity target');
    const expected = JSON.parse(process.argv[3] ?? 'null');
    // A disappeared Ceph mount must never silently statfs its local parent and
    // present those numbers as Ceph capacity. Check both sides of statfs.
    if (expected) assertMountIdentity(await readFile('/proc/self/mountinfo', 'utf8'), path, expected);
    const capacity = capacityFromStatfs(await statfs(path, { bigint: true }));
    if (expected) assertMountIdentity(await readFile('/proc/self/mountinfo', 'utf8'), path, expected);
    result = { ok: true, ...capacity };
  } catch (error) {
    // Do not forward arbitrary filesystem error text or stack traces over IPC.
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'INVALID_STATFS';
    result = { ok: false, error: code };
  }
  if (!process.connected) return;
  process.send(result, () => {
    if (process.connected) process.disconnect();
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url) && typeof process.send === 'function') {
  // Parent loss must not keep a worker and its IPC handle alive.
  process.once('disconnect', () => process.exit(0));
  void run();
}
