const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const imagePattern = /tezos\/tezos@sha256:[0-9a-f]{64}/g;

const imagesIn = (file) =>
  fs.readFileSync(path.join(repoRoot, file), 'utf8').match(imagePattern) ?? [];

test('the tz5 CI job and guide pull the Octez image pinned in sandbox.ts', () => {
  const [pinned, ...extra] = imagesIn('integration-tests/tz5/sandbox.ts');
  assert.ok(pinned, 'integration-tests/tz5/sandbox.ts must pin an image digest');
  assert.deepEqual(extra, []);

  for (const file of ['.github/workflows/main.yml', 'integration-tests/tz5/README.md']) {
    const images = imagesIn(file);
    assert.ok(images.length > 0, `${file} must pull the pinned image`);
    for (const image of images) {
      assert.equal(image, pinned, `${file} must use the image pinned in sandbox.ts`);
    }
  }
});
