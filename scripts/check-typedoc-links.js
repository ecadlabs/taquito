#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const typedocRoot = path.join(repoRoot, 'website', 'dist', 'typedoc');
const typedocLink = /https:\/\/taquito\.io\/typedoc(?:\/([^)\s#*]*))?/g;

function typedocPages(markdown) {
  return [...markdown.matchAll(typedocLink)].map(([, page]) => page || 'index.html');
}

module.exports = { typedocPages };

if (require.main === module) {
  if (!fs.existsSync(typedocRoot)) {
    console.error('website/dist/typedoc is missing. Run `npm run build-docs` first.');
    process.exit(1);
  }

  const readmes = [
    'README.md',
    ...fs
      .readdirSync(path.join(repoRoot, 'packages'))
      .map((dir) => path.join('packages', dir, 'README.md'))
      .filter((file) => fs.existsSync(path.join(repoRoot, file))),
  ];
  const missing = readmes.flatMap((file) =>
    typedocPages(fs.readFileSync(path.join(repoRoot, file), 'utf8'))
      .filter((page) => !fs.existsSync(path.join(typedocRoot, page)))
      .map((page) => `${file}: https://taquito.io/typedoc/${page}`)
  );

  if (missing.length > 0) {
    console.error(
      'These TypeDoc links point to pages that `npm run build-docs` does not generate:'
    );
    for (const link of missing) {
      console.error(`  ${link}`);
    }
    process.exit(1);
  }

  console.log('README TypeDoc links resolve.');
}
