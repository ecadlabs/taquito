import { visit } from 'unist-util-visit';

// Finds Mermaid fences at build time. The source <pre> becomes focusable so
// keyboard users can scroll it, and `hasMermaid` in the page frontmatter lets
// the layout load the renderer only on pages that need it.
export function rehypeMermaid() {
  return (tree, file) => {
    let hasMermaid = false;
    visit(tree, 'element', (node) => {
      if (node.tagName !== 'pre') return;
      const [code] = node.children;
      if (
        code?.type !== 'element' ||
        code.tagName !== 'code' ||
        !Array.isArray(code.properties?.className) ||
        !code.properties.className.includes('language-mermaid')
      ) {
        return;
      }

      node.properties.tabIndex = 0;
      hasMermaid = true;
    });

    // Astro provides file.data.astro.frontmatter; other unified pipelines may not.
    const frontmatter = file.data?.astro?.frontmatter;
    if (frontmatter) frontmatter.hasMermaid = hasMermaid;
  };
}
