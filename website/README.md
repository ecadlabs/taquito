# Taquito Website & Documentation

This directory contains the source code and content for the [Taquito website](https://taquito.io), built with [Astro](https://astro.build/).

## License

**This directory is NOT covered by the Apache License, Version 2.0.**

All content in this directory and its subdirectories (including documentation, written content, tutorials, guides, images, graphics, logos, design assets, and website source code) is the exclusive property of **ECAD Labs Inc.** All rights reserved.

See [LICENSE](LICENSE) in this directory for the full proprietary license terms.

## Running Locally

After building the root Taquito packages (`npm ci && npm run build` from the repository root), run the website locally with:

```bash
cd website
npm ci
npm run dev
```

## Mermaid diagrams

A fenced `mermaid` code block in a docs page is drawn as a diagram in the browser. Mermaid loads only on pages that have such a block, and the source stays visible if it cannot render. Give each diagram a title and a short description with `accTitle` and `accDescr`, so screen readers can name it.

`npm run test:mermaid` checks the build step in Node.

`npm run test:mermaid:browser` checks rendering in Chromium. It needs `@playwright/test` from the repository root (`npm ci` there, then `npx playwright install chromium`), a build, and a running preview:

```bash
cd website
npm run build
npm run preview &
npm run test:mermaid:browser
```

The browser test finds the pages to check in `dist/`, so it does not depend on which archived versions still exist. Set `TAQUITO_WEBSITE_URL` if the preview runs on another port.

## Contact

For permissions or licensing inquiries, contact [info@ecadlabs.com](mailto:info@ecadlabs.com).
