import { mergeConfig } from 'vitest/config';
import shared from '../vitest.shared';
import { FileDurationReporter } from './file-duration-reporter';
import { TimingShardSequencer } from './timing-sequencer';

export default mergeConfig(shared, {
  test: {
    name: 'integration-tests',
    setupFiles: ['./vitest.setup.ts'],
    testTimeout: 1_200_000,
    hookTimeout: 1_200_000,
    // Fail fast to surface first-order instability instead of masking it with retries.
    retry: 0,
    fileParallelism: false,
    // --shard splits by recorded run time instead of file count (see timing-sequencer.ts).
    sequence: { sequencer: TimingShardSequencer },
    include: ['__tests__/**/*.spec.ts'],
    exclude: [
      '__tests__/ledger/ledger-signer.spec.ts',
      '__tests__/ledger/ledger-signer-failing-tests.spec.ts',
    ],
    reporters: process.env.CI
      ? ['default', 'github-actions', 'html', new FileDurationReporter()]
      : ['default'],
    outputFile: { html: './test-reports/index.html' },
  },
});
