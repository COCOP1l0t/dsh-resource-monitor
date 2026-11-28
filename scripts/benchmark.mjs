// Small read-only benchmark. No load generation, writes to monitored filesystems, or du.
import { setTimeout as delay } from 'node:timers/promises';
import { createCollector } from '../host/collector.js';

const collector = createCollector();
const rows = [];
try {
  for (const detail of [false, true]) {
    const startCpu = process.cpuUsage();
    const started = performance.now();
    const times = [];
    let last;
    for (let i = 0; i < 6; i++) {
      const t = performance.now();
      last = await collector.snapshot({ detail });
      times.push(performance.now() - t);
      if (i < 5) await delay(2050);
    }
    const elapsed = performance.now() - started;
    const cpu = process.cpuUsage(startCpu);
    const cpuMs = (cpu.user + cpu.system) / 1000;
    rows.push({ mode: detail ? 'detail' : 'strip', samples: times.length,
      wallMedianMs: times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)],
      wallMaxMs: Math.max(...times), processCpuMs: cpuMs, elapsedMs: elapsed,
      cpuPercentOfOneCore: cpuMs / elapsed * 100,
      aggregateMs: last.diagnostics.sampleDurationMs, processMs: last.diagnostics.processDurationMs ?? null,
      processCount: last.processes?.total ?? null, errors: last.errors,
      capacities: last.capacities.map(c => ({path: c.path, status: c.status, totalBytes:c.totalBytes, usedBytes:c.usedBytes, availableBytes:c.availableBytes})),
    });
  }
} finally { await collector.dispose(); }
console.log(JSON.stringify({ measurement: 'Node collector process only; capacity child CPU is not included', rows, memory: process.memoryUsage() }, null, 2));
