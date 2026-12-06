import { readFile, realpath, statfs } from 'node:fs/promises';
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

// All target-path I/O, including symlink traversal, stays in this killable child.
export async function sampleCapacity(path, expected, fs = { readFile, realpath, statfs }) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 4096 || path.includes('\0') || path.split('/').includes('..')) {
    throw Object.assign(new Error('Invalid capacity target'), { code: 'INVALID_TARGET' });
  }
  const resolved = await fs.realpath(path);
  async function verify() {
    if (!expected) return;
    const text = await fs.readFile('/proc/self/mountinfo', 'utf8');
    // A disappeared target mount must never silently statfs its parent.
    assertMountIdentity(text, path, expected);
    try { assertMountIdentity(text, resolved, expected); }
    catch { throw Object.assign(new Error('Symlink resolves outside the expected mount'), { code: 'CROSS_MOUNT_SYMLINK' }); }
  }
  await verify();
  const capacity = capacityFromStatfs(await fs.statfs(resolved, { bigint: true }));
  if (await fs.realpath(path) !== resolved) throw Object.assign(new Error('Target path changed'), { code: 'TARGET_PATH_CHANGED' });
  await verify();
  return capacity;
}

async function run() {
  let result;
  try {
    const capacity = await sampleCapacity(process.argv[2], JSON.parse(process.argv[3] ?? 'null'));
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
