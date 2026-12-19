# Contributing

Report bugs and request features in the [GitHub issue tracker](https://github.com/ecadlabs/taquito/issues). Before you open a pull request, find or open an issue that describes the change. Draft pull requests for early feedback are welcome.

A pull request needs documentation for changed public behaviour and unit tests. Add integration tests when the change affects how Taquito talks to a node.

Report security issues as described in [SECURITY.md](SECURITY.md).

## Lint

Run `npm run lint` for workspaces with a lint script and `npm run lint:tooling`
for the shared Vitest configuration and the browser test runner configuration.
CI runs both commands. Errors fail the checks. Warnings are advisory.

CI also runs `npm run typecheck:tooling`, which typechecks the shared and
package Vitest configurations.

To inspect a file's active rules, use `npx eslint --print-config <file>`.
The root workspace command skips workspaces without a lint script, including
the examples and integration tests. The website is a separate project. The
shared flat config lists the generated files and Rollup configs it ignores.

## Packed package checks

`npm run test:consumers` installs the built packages in a temporary project.
Its browser step needs Playwright's Chromium. Install it from the repository
root before the first run:

```sh
npx playwright install --with-deps chromium # on macOS, omit --with-deps
```

On Linux or WSL, `--with-deps` also installs Chromium's system libraries and
may ask for administrator access.
