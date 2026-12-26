#!/usr/bin/env node

const { execFileSync } = require('child_process');

const conventionalSubject = /^[a-z]+(\([^()]+\))?!?: \S/;
const gitRevertSubject = /^Revert "/;

function nonConventional(subjects) {
  return subjects.filter(
    (subject) => !conventionalSubject.test(subject) && !gitRevertSubject.test(subject)
  );
}

module.exports = { nonConventional };

if (require.main === module) {
  const baseSha = process.env.BASE_SHA;
  const headSha = process.env.HEAD_SHA;

  if (!baseSha || !headSha) {
    console.error('BASE_SHA and HEAD_SHA are required');
    process.exit(1);
  }

  const subjects = execFileSync(
    'git',
    ['log', '--no-merges', '--format=%s', `${baseSha}..${headSha}`],
    {
      encoding: 'utf8',
    }
  )
    .split('\n')
    .filter(Boolean);
  const invalid = nonConventional(subjects);

  if (invalid.length > 0) {
    console.error('Commit subjects must follow https://www.conventionalcommits.org/:');
    for (const subject of invalid) {
      console.error(`  ${subject}`);
    }
    process.exit(1);
  }

  console.log(`${subjects.length} commit subject(s) follow Conventional Commits.`);
}
