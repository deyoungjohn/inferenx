import type { MDXModule } from "mdx/types";
import pages from "virtual:docs-index";
import config from "../../../../docs/docs.json";

export type DocsPageInfo = (typeof pages)[number];

export interface DocsTab {
  tab: string;
  icon: string;
  groups: Array<{ group: string; pages: DocsPageInfo[] }>;
}

const bySlug = new Map(pages.map((page) => [page.slug, page]));
const slugOf = (path: string) => (path === "index" ? "" : path);

/** Tabs, groups and order come from docs/docs.json. */
export const DOCS_TABS: DocsTab[] = config.navigation.tabs.map((tab) => ({
  tab: tab.tab,
  icon: tab.icon,
  groups: tab.groups.map((group) => ({
    group: group.group,
    pages: group.pages.map((path) => {
      const page = bySlug.get(slugOf(path));
      if (!page) throw new Error(`docs/docs.json lists ${path}, which does not exist`);
      return page;
    }),
  })),
}));

const loaders = new Map(
  Object.entries(import.meta.glob<MDXModule>("../../../../docs/**/*.mdx")).map(([file, load]) => [
    slugOf(file.replace(/^.*?\/docs\//, "").replace(/\.mdx$/, "")),
    load,
  ]),
);

export function loadDocsPage(slug: string): Promise<MDXModule> | undefined {
  return loaders.get(slug)?.();
}

export function docsHref(slug: string): string {
  return slug ? `/docs/${slug}` : "/docs";
}

export function findDocsPage(slug: string) {
  for (const tab of DOCS_TABS) {
    const flat = tab.groups.flatMap(({ group, pages: list }) => list.map((page) => ({ group, page })));
    const at = flat.findIndex(({ page }) => page.slug === slug);
    if (at >= 0) return { tab, group: flat[at]!.group, page: flat[at]!.page, previous: flat[at - 1]?.page, next: flat[at + 1]?.page };
  }
  return undefined;
}

export interface SearchHit {
  page: DocsPageInfo;
  heading?: DocsPageInfo["headings"][number];
  excerpt: string;
  score: number;
}

/** Every word has to occur on the page. Titles count most, then headings, then the text. */
export function searchDocs(query: string): SearchHit[] {
  // "limits" and "spending" should also find "limit" and "spend".
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).map((word) => (word.length > 4 ? word.replace(/(ing|ed|s)$/, "") : word));
  if (words.length === 0) return [];
  const has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const hits: SearchHit[] = [];
  for (const page of pages) {
    const name = `${page.title} ${page.sidebarTitle ?? ""}`;
    if (!has(`${name} ${page.description} ${page.text}`)) continue;
    const titled = has(name);
    const heading = titled ? undefined : page.headings.find((h) => has(h.text));
    const at = Math.max(0, page.text.toLowerCase().indexOf(words[0]!) - 40);
    hits.push({
      page,
      heading,
      excerpt: titled || has(page.description) ? page.description : `${at > 0 ? "…" : ""}${page.text.slice(at, at + 130)}…`,
      score: (titled ? 4 : 0) + (heading ? 2 : 0) + (has(page.description) ? 1 : 0),
    });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 8);
}
