# Taquito Core package

`@taquito/core` This package contains classes and interfaces used across Taquito packages to avoid circular dependencies.

## Module formats

The package `exports` map selects one of these files:

- `require('@taquito/core')` loads the CommonJS bundle `dist/taquito-core.cjs`.
- `import` in Node.js loads `dist/taquito-core.mjs`, which re-exports that CommonJS bundle. Both routes return the same classes, so `instanceof` checks on errors work across them.
- Browser bundlers use the `browser` condition and load the ESM bundle `dist/taquito-core.es6.js`. Bundlers that use the `module` condition load `dist/taquito-core.bundler.mjs`, which re-exports that ESM bundle.

Use named imports such as `import { TaquitoError } from '@taquito/core'`. The browser ESM bundle has no default export.

The package does not ship a UMD file or the `taquitoCore` browser global. Import it through a bundler. For script tags, use the standalone bundles described in [Client-Side Environments](https://taquito.io/docs/package_bundle).

Imports outside the package root are limited to `package.json`, `README.md` and files under `dist`.
