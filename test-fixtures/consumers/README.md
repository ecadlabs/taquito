# Installed package consumers

These checks install built Taquito tarballs outside the workspace. They cover
public big-map methods, core and HTTP-utils compatibility, and Beacon wallet
imports and declarations before the module migration in
[#3345](https://github.com/ecadlabs/taquito/issues/3345). They do not remove UMD builds.

Run on Linux, WSL or macOS. From the repository root:

```sh
npm ci
npm run build
npx playwright install --with-deps chromium # on macOS, omit --with-deps
npm run test:consumers
```

Build all packages, because the big-map fixtures also use the SDK, RPC and encoder
packages, and rebuild after source or manifest changes. On Linux or WSL,
`--with-deps` installs Chromium and its system libraries and may request
administrator access.

The install can access the registry for transitive dependencies. It is not an
offline test. The consumer lockfile written to `TAQUITO_PACKAGE_REPORT_DIR`
records temporary tarball paths and is an audit record, not a standalone install
recipe.

## Later migration steps

The native ESM default-export identity and exact browser `module` routes record
current packaging. Agree default-export behavior and supported subpaths before
changing exports maps. These tests do not define every namespace export or bundle
filename as a permanent API, and they do not test direct `dist` or `package.json`
imports.

The Beacon wallet Node conditions currently use its existing UMD/CJS files. When
those outputs are removed, update the Node targets together with the require
targets. Browser imports retain the existing ESM routes.

Next, pilot dedicated CJS, Node-valid ESM and explicit exports for core and
HTTP-utils, then remove their UMD output. Extend the agreed pattern to other
packages and remove obsolete CDN and Webpack tooling separately.

Browser globals, other browser engines, older TypeScript versions and the minimum
Node 22.0.0 runtime are outside this increment. No funded network operation is
needed for these package checks.
