import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Reporter, TestModule, Vitest } from 'vitest/node';
import { fileDurationReport } from '../scripts/shard-plan.js';

// Writes each test file's run time, beforeAll/afterAll hooks included, to
// test-reports/file-durations.json. Import time is not included. `node scripts/shard-plan.js update` reads it to refresh
// shard-timings.json. Vitest's JSON report times a file from its first test to its last, so it
// leaves the hooks out.
export class FileDurationReporter implements Reporter {
  private root = '';

  onInit(vitest: Vitest) {
    this.root = vitest.config.root;
  }

  onTestRunEnd(testModules: ReadonlyArray<TestModule>) {
    const output = path.join(this.root, 'test-reports', 'file-durations.json');
    mkdirSync(path.dirname(output), { recursive: true });
    writeFileSync(output, `${JSON.stringify(fileDurationReport(testModules), null, 2)}\n`);
  }
}
