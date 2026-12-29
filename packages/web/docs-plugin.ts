import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import mdx from "@mdx-js/rollup";
import GithubSlugger from "github-slugger";
import rehypeSlug from "rehype-slug";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import { createHighlighter } from "shiki";
import type { Plugin, PluginOption } from "vite";

/**
 * Builds the documentation in `docs/` into the app. All of it happens at build time, so the pages need
 * no script but our own, and the strict Content-Security-Policy stays as it is.
 */
const DOCS = resolve(import.meta.dirname, "../../docs");
const INDEX = "virtual:docs-index";

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  name?: string;
  properties?: Record<string, unknown>;
  attributes?: Array<{ type: string; name: string; value: string }>;
  data?: { meta?: string };
  children?: HastNode[];
}

const highlighter = await createHighlighter({
  themes: ["vesper"],
  langs: ["rust", "typescript", "bash", "json", "javascript", "python", "yaml", "text"],
});

/** Turns every fenced block into <CodeFrame title code html>, colored now and not in the browser. */
function rehypeCodeFrames() {
  const visit = (node: HastNode): void => {
    node.children?.forEach((child, i) => {
      const code = child.tagName === "pre" ? child.children?.[0] : undefined;
      if (code?.tagName !== "code") return visit(child);
      const text = (code.children ?? []).map((c) => c.value ?? "").join("").replace(/\n$/, "");
      const name = String((code.properties?.className as string[] | undefined)?.[0] ?? "language-text").slice(9);
      const html = highlighter.codeToHtml(text, {
        lang: { js: "javascript", ts: "typescript" }[name] ?? name,
        theme: "vesper",
        colorReplacements: { "#101010": "transparent" },
      });
      const attribute = (key: string, value: string) => ({ type: "mdxJsxAttribute", name: key, value });
      node.children![i] = {
        type: "mdxJsxFlowElement",
        name: "CodeFrame",
        attributes: [attribute("title", code.data?.meta ?? "Code"), attribute("code", text), attribute("html", html)],
        children: [],
      };
    });
  };
  return visit;
}

export interface DocsPageInfo {
  slug: string;
  title: string;
  sidebarTitle?: string;
  description: string;
  icon: string;
  headings: Array<{ depth: number; text: string; id: string }>;
  /** Plain words for the search. */
  text: string;
  /** The page as Markdown, for the copy button. */
  markdown: string;
  /** Where that Markdown is served. */
  markdownPath: string;
}

function readPages(): DocsPageInfo[] {
  return (readdirSync(DOCS, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".mdx"))
    .map((file) => {
      const [, head, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(join(DOCS, file), "utf8"))!;
      const meta = Object.fromEntries(
        head!.split("\n").map((line) => {
          const at = line.indexOf(":");
          return [line.slice(0, at), line.slice(at + 1).trim().replace(/^"(.*)"$/, "$1")];
        }),
      );
      const prose = body!.replace(/```[\s\S]*?```/g, "");
      const slugger = new GithubSlugger();
      const plain = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "");
      return {
        slug: file.replaceAll("\\", "/").replace(/\.mdx$/, "").replace(/^index$/, ""),
        title: meta.title!,
        ...(meta.sidebarTitle ? { sidebarTitle: meta.sidebarTitle } : {}),
        description: meta.description!,
        icon: meta.icon!,
        headings: [...prose.matchAll(/^(#{2,3}) (.+)$/gm)].map(([, marks, text]) => ({
          depth: marks!.length,
          text: plain(text!),
          id: slugger.slug(plain(text!)),
        })),
        text: plain(
          body!
            .replace(/<[^>]*title="([^"]*)"[^>]*>/g, " $1 ")
            .replace(/<\/?[A-Z][^>]*>/g, " ")
            .replace(/```\w*|[|#]|:?---+:?/g, " "),
        ).replace(/\s+/g, " "),
        // Not index.md: Vercel would serve that for /docs, in place of the app.
        markdownPath: `docs/${file.replaceAll("\\", "/").replace(/\.mdx$/, "").replace(/^index$/, "introduction")}.md`,
        markdown: `# ${meta.title}\n\n${meta.description}\n\n${body!.trim()}\n`,
      };
    });
}

function docsIndex(): Plugin {
  return {
    name: "inferenx-docs-index",
    resolveId: (id) => (id === INDEX ? `\0${INDEX}` : undefined),
    load: (id) => (id === `\0${INDEX}` ? `export default ${JSON.stringify(readPages())}` : undefined),
    /** Agents read plain text better: /docs/quickstart.md, and /docs/llms.txt with a list of all pages. Search engines get a sitemap. */
    generateBundle() {
      const pages = readPages();
      for (const page of pages) {
        this.emitFile({ type: "asset", fileName: page.markdownPath, source: page.markdown });
      }
      const list = pages.map((p) => `- [${p.title}](/${p.markdownPath}): ${p.description}`).join("\n");
      this.emitFile({ type: "asset", fileName: "docs/llms.txt", source: `# Inferenx documentation\n\n${list}\n` });
      const paths = ["", "explorer", "app/start", "app/playground", "app/models", ...pages.map((p) => `docs/${p.slug}`.replace(/\/$/, ""))];
      const urls = paths.map((path) => `  <url><loc>https://inferenx.incepture.dev/${path}</loc></url>`).join("\n");
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
      });
    },
  };
}

export function docs(): PluginOption[] {
  return [
    docsIndex(),
    { enforce: "pre", ...mdx({ remarkPlugins: [remarkFrontmatter, remarkGfm], rehypePlugins: [rehypeSlug, rehypeCodeFrames] }) },
  ];
}
