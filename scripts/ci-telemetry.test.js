const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const script = path.join(__dirname, 'ci-telemetry.js');

const record = (stage, elapsed) =>
  JSON.stringify({
    job: 'unit (24)',
    stage,
    status: 'pass',
    exit_code: 0,
    elapsed_seconds: elapsed,
    started_at: '2026-12-18T10:00:00.000Z',
    completed_at: '2026-12-18T10:01:00.000Z',
  });

test('ci-telemetry summary: skips malformed lines and reports where they are', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ci-telemetry-'));
  try {
    writeFileSync(
      path.join(dir, 'unit-24.jsonl'),
      [
        record('build', 61.5),
        // A job killed mid-write leaves a truncated line.
        '{"job":"unit (24)","stage":"test","status":"pa',
        record('lint', 12),
        // Valid JSON, but not a stage record.
        '{"job":"unit (24)","stage":"docs"}',
        '',
      ].join('\n')
    );

    const result = spawnSync(process.execPath, [script, 'summary', '--dir', dir], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: '' },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\| unit \(24\) \| build \| pass \| 61\.5 \|/);
    assert.match(result.stdout, /\| unit \(24\) \| lint \| pass \| 12\.0 \|/);
    assert.match(result.stdout, /across 2 stage\(s\)/);
    assert.match(
      result.stdout,
      /Skipped 2 malformed telemetry line\(s\): unit-24\.jsonl:2, unit-24\.jsonl:4/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
