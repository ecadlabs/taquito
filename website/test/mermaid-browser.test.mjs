// Browser checks for the Mermaid renderer. Needs a build, a running preview
// and Chromium: see "Mermaid diagrams" in website/README.md.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { findMermaidPages } from './mermaid-pages.mjs';

const baseUrl = process.env.TAQUITO_WEBSITE_URL ?? 'http://localhost:4321';
const distDir = process.env.TAQUITO_WEBSITE_DIST ?? fileURLToPath(new URL('../dist', import.meta.url));
// A `next` page never gets pruned, unlike the archived pages that hold Mermaid fences today.
const pageWithoutMermaid = '/docs/next/quick_start';
const sourceBlock = 'pre > code.language-mermaid';

const pages = await findMermaidPages(distDir);
const noPages = pages.length === 0 && `no page under ${distDir} has a Mermaid fence`;
const [firstPage] = pages;
let browser;

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  });
});

after(async () => {
  await browser?.close();
});

async function openPage(t, options) {
  const page = await browser.newPage(options);
  t.after(() => page.close());
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === new URL(baseUrl).origin) {
      return route.continue();
    }
    return route.abort();
  });
  return page;
}

test('every page with a Mermaid fence renders all of its diagrams', { skip: noPages }, async (t) => {
  for (const { path, diagrams } of pages) {
    await t.test(path, async (t) => {
      const page = await openPage(t);
      const response = await page.goto(baseUrl + path);
      assert.equal(response?.status(), 200);
      await expect(page.locator('.mermaid-diagram svg')).toHaveCount(diagrams);
      await expect(page.locator(sourceBlock)).toHaveCount(0);
      for (const figure of await page.locator('.mermaid-diagram').all()) {
        await expect(figure).toHaveAccessibleName(/\S/);
      }
    });
  }
});

test('a wide diagram scrolls inside its figure on a narrow screen', { skip: noPages }, async (t) => {
  const page = await openPage(t, { viewport: { width: 390, height: 844 } });
  await page.goto(baseUrl + firstPage.path);
  const figures = page.locator('.mermaid-diagram');
  await expect(figures).toHaveCount(firstPage.diagrams);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  const figure = figures.first();
  await figure.focus();
  await expect(figure).toBeFocused();
});

test('Mermaid source remains readable with JavaScript disabled', { skip: noPages }, async (t) => {
  const page = await openPage(t, { javaScriptEnabled: false });
  await page.goto(baseUrl + firstPage.path);
  await expect(page.locator(sourceBlock)).toHaveCount(firstPage.diagrams);
  await expect(page.locator(sourceBlock).first().locator('..')).toHaveAttribute('tabindex', '0');
});

test('an invalid diagram stays as source and the others still render', { skip: noPages }, async (t) => {
  const page = await openPage(t);
  await page.route(baseUrl + firstPage.path, async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const invalid = html.replace('<code class="language-mermaid">', '$&invalid diagram\n');
    assert.notEqual(invalid, html);
    await route.fulfill({ response, body: invalid });
  });
  await page.goto(baseUrl + firstPage.path);

  await expect(page.locator('.mermaid-diagram svg')).toHaveCount(firstPage.diagrams - 1);
  await expect(page.locator(sourceBlock)).toHaveCount(1);
  await expect(page.locator(sourceBlock)).toContainText('invalid diagram');
});

test('documentation without a Mermaid fence skips the renderer', { skip: noPages }, async (t) => {
  const page = await openPage(t);
  const loaderMarker = 'Could not load Mermaid.';
  const hasRenderer = async () => {
    const modules = await page.locator('script[type="module"]').evaluateAll((scripts) =>
      scripts.map((script) => ({ url: script.src, text: script.textContent }))
    );
    const bodies = await Promise.all(modules.map(async ({ url, text }) => {
      if (!url) return text ?? '';
      if (new URL(url).origin !== new URL(baseUrl).origin) return '';
      return (await page.request.get(url)).text();
    }));
    return bodies.some((body) => body.includes(loaderMarker));
  };

  const response = await page.goto(baseUrl + pageWithoutMermaid);
  assert.equal(response?.status(), 200);
  await expect(page.locator(sourceBlock)).toHaveCount(0);
  assert.equal(await hasRenderer(), false);

  await page.goto(baseUrl + firstPage.path);
  assert.equal(await hasRenderer(), true);
});

test('the source skips Prism and hands focus to the rendered diagram', { skip: noPages }, async (t) => {
  const page = await openPage(t);
  const mermaidModulePattern = '**/_astro/mermaid.core.*.js';
  const mermaidRequestGate = Promise.withResolvers();
  await page.route(mermaidModulePattern, async (route) => {
    await mermaidRequestGate.promise;
    await route.continue();
  });

  const requested = page.waitForRequest(mermaidModulePattern);
  try {
    await page.goto(baseUrl + firstPage.path, { waitUntil: 'domcontentloaded' });
    await requested;
    await page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));

    await expect(page.locator(sourceBlock)).toHaveCount(firstPage.diagrams);
    await expect(page.locator(sourceBlock + '.prism-highlighted')).toHaveCount(0);
    await expect(page.locator('.markdown-body pre.language-mermaid')).toHaveCount(0);
    const source = page.locator(sourceBlock).first().locator('..');
    await source.focus();
    await expect(source).toBeFocused();
  } finally {
    mermaidRequestGate.resolve();
  }
  await expect(page.locator('.mermaid-diagram').first()).toBeFocused();
});
