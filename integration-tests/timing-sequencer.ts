import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { planShards } from '../scripts/shard-plan.js';

// Replaces Vitest's count-based --shard split with one balanced by recorded run time
// (shard-timings.json, refreshed with `node scripts/shard-plan.js update`).
export class TimingShardSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shard, root } = this.ctx.config;
    if (!shard) return files;
    const timings: Record<string, number> = JSON.parse(
      readFileSync(path.join(root, 'shard-timings.json'), 'utf8')
    );
    const relative = (spec: TestSpecification) =>
      path.relative(root, spec.moduleId).split(path.sep).join('/');
    const selected = new Set(
      planShards(files.map(relative), timings, shard.count)[shard.index - 1]
    );
    return files.filter((spec) => selected.has(relative(spec)));
  }
}
