// Resource collection is optional; model observation must survive unsupported or
// restricted Hosts. No non-Linux CPU/memory values are invented here.
import * as os from 'node:os';
import { createCollector } from './collector.js';

export function createResourceSource(options = {}, runtime = {}) {
  const platform = runtime.platform ?? process.platform;
  const hostname = runtime.hostname ?? os.hostname;
  const now = runtime.now ?? Date.now;
  const createLinux = runtime.createLinuxCollector ?? createCollector;
  const collector = platform === 'linux' ? createLinux(options) : null;
  let disposed = false;
  function missing(resources) {
    let name = '';
    try { name = hostname(); } catch { /* Resource failure must not block model metrics. */ }
    return {
      schemaVersion: 1, sampledAt: now(),
      host: { hostname: name, platform, scope: 'system-visible', cpuCount: null, uptimeSeconds: null },
      capabilities: { resources },
      cpu: { percent: null, iowaitPercent: null, stealPercent: null, load: [], cores: [] },
      memory: { totalBytes: null, usedBytes: null, availableBytes: null, cachedBytes: null, swapTotalBytes: null, swapUsedBytes: null },
      disks: { readBytesPerSecond: null, writeBytesPerSecond: null, devices: [] },
      network: { receiveBytesPerSecond: null, transmitBytesPerSecond: null, interfaces: [] },
      processes: null, capacities: [],
      errors: [{ section: 'resources', message: resources === 'unsupported' ? 'UNSUPPORTED_PLATFORM: system resource collection requires Linux' : 'RESOURCE_UNAVAILABLE: resource collection failed' }],
      diagnostics: {},
    };
  }
  return {
    async snapshot(input) {
      if (disposed) throw new Error('Resource source is stopped');
      if (!collector) return missing('unsupported');
      try {
        const value = await collector.snapshot(input);
        if (disposed) throw new Error('Resource source is stopped');
        return { ...value, capabilities: { resources: 'supported' } };
      } catch (error) {
        if (disposed) throw error;
        return missing('unavailable');
      }
    },
    dispose() { disposed = true; return collector?.dispose(); },
  };
}
