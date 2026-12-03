import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_BLOCK = /<code class="language-mermaid">/g;

// Lists the built docs pages that still contain Mermaid source, with the
// number of diagrams on each. The browser test reads the build output instead
// of hard-coding paths, because archived doc versions get pruned over time.
export async function findMermaidPages(distDir) {
  const docsDir = path.join(distDir, 'docs');
  const pages = [];
  for (const entry of await readdir(docsDir, { recursive: true })) {
    if (!entry.endsWith('.html')) continue;
    const html = await readFile(path.join(docsDir, entry), 'utf8');
    const diagrams = html.match(SOURCE_BLOCK)?.length ?? 0;
    if (diagrams === 0) continue;
    const route = entry.split(path.sep).join('/').replace(/(\/index)?\.html$/, '');
    pages.push({ path: `/docs/${route}`, diagrams });
  }
  return pages.sort((a, b) => a.path.localeCompare(b.path));
}
