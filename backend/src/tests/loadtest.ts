import { performance } from 'perf_hooks';
import { connectDB } from '../config/db.js';
import { createApp } from '../app.js';

/**
 * Progressive Local Load & Concurrency Benchmark Script
 * Exercises read-heavy catalog/pincode endpoints against real Express + MongoDB
 * and reports p50/p95/p99 latencies and RPS without fabricating capacity numbers.
 */
async function runStage(baseUrl: string, concurrency: number, totalRequests: number, path: string) {
  const latencies: number[] = [];
  let errors = 0;
  let completed = 0;

  const worker = async () => {
    while (true) {
      const idx = completed++;
      if (idx >= totalRequests) break;
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}${path}`);
        if (!res.ok) errors++;
        await res.arrayBuffer();
      } catch {
        errors++;
      }
      latencies.push(performance.now() - t0);
    }
  };

  const tStart = performance.now();
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = (performance.now() - tStart) / 1000;

  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] || 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  const p99 = latencies[Math.floor(latencies.length * 0.99)] || 0;

  return {
    path,
    concurrency,
    totalRequests,
    errors,
    rps: Math.round(totalRequests / elapsedSec),
    p50Ms: Number(p50.toFixed(2)),
    p95Ms: Number(p95.toFixed(2)),
    p99Ms: Number(p99.toFixed(2)),
  };
}

async function main() {
  await connectDB();
  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 5055;
  const baseUrl = `http://127.0.0.1:${port}`;

  console.log(`Running KiranaSetu progressive load test against ${baseUrl}...`);
  const results = [];
  for (const [conc, total] of [
    [10, 100],
    [25, 250],
    [50, 500],
  ]) {
    results.push(await runStage(baseUrl, conc, total, '/api/products?mode=b2c&pincode=462001&limit=20'));
  }
  results.push(await runStage(baseUrl, 50, 500, '/health'));

  console.table(results);
  server.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
