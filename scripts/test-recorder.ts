// A node --test reporter that counts results for the verification report (used by scripts/verify.ts).
// It writes one JSON object at the end: the counts, how long it took and which tests failed.
import { relative } from 'node:path';

interface Ev { type: string; data: { name?: string; file?: string; nesting?: number; skip?: unknown; todo?: unknown; details?: { type?: string; duration_ms?: number; error?: { failureType?: string } } } }

export default async function* recorder(source: AsyncIterable<Ev>): AsyncGenerator<string> {
  const counts = { total: 0, passed: 0, failed: 0, skipped: 0, todo: 0, cancelled: 0 };
  const failures: { file: string; name: string }[] = [];
  const files = new Set<string>();
  const started = Date.now();
  for await (const ev of source) {
    if (ev.type !== 'test:pass' && ev.type !== 'test:fail') continue;
    const d = ev.data;
    if (d.details?.type === 'suite') continue; // count tests, not the groups around them
    if (d.file) files.add(d.file);
    counts.total++;
    if (d.todo !== undefined && d.todo !== false) counts.todo++;
    else if (d.skip !== undefined && d.skip !== false) counts.skipped++;
    else if (ev.type === 'test:pass') counts.passed++;
    else if (d.details?.error?.failureType === 'cancelledByParent') counts.cancelled++;
    else {
      counts.failed++;
      failures.push({ file: d.file ? relative(process.cwd(), d.file).split('\\').join('/') : '(unknown file)', name: d.name ?? '(unnamed)' });
    }
  }
  yield `${JSON.stringify({ ...counts, durationMs: Date.now() - started, files: files.size, failures })}\n`;
}
