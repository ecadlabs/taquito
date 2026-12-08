const test = require('node:test');
const assert = require('node:assert/strict');

const { nonConventional } = require('./check-commit-messages.js');

test('accepts Conventional Commit subjects and git revert subjects', () => {
  assert.deepEqual(
    nonConventional([
      'fix(signer): reject an edsk whose public half does not match its seed',
      'feat!: drop the UMD bundle',
      'chore(deps-dev): bump vitest',
      'docs: list the tooling commands',
      'Revert "fix(rpc): retry 429"',
    ]),
    []
  );
});

test('reports subjects without a lowercase type, a colon and a space', () => {
  const subjects = [
    'Retry GET 429 responses without reading the unused body',
    'Fix: capitalised type',
    'fix:missing space',
    'docs,test(taquito): two types',
    'fixup! fix(rpc): retry 429',
  ];
  assert.deepEqual(nonConventional(subjects), subjects);
});
