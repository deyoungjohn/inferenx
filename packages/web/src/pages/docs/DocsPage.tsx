import { AlignLeft, Check, ChevronDown, ChevronRight, Clipboard, FileText, Github, Menu, MessageSquare, X } from "lucide-react";
import type { MDXModule } from "mdx/types";
import { useEffect, useState, type UIEvent } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { InferenxLogo } from "../../components/brand/InferenxLogo";
import { DocsIcon } from "../../components/docs/DocsIcon";
import { DocsSearch } from "../../components/docs/DocsSearch";
import { mdxComponents } from "../../components/docs/mdx";
import { cn } from "../../lib/cn";
import { DOCS_TABS, type DocsPageInfo, docsHref, findDocsPage, loadDocsPage } from "../../lib/docs";

const REPO = "https://github.com/deyoungjohn/inferenx";

function DocsNav({ slug, onNavigate }: { slug: string; onNavigate?: () => void }) {
  const tab = findDocsPage(slug)?.tab ?? DOCS_TABS[0]!;
  const anchor = "flex items-center gap-4 px-4 py-[7px] text-[14px] font-medium text-fg-secondary transition-colors hover:text-fg";
  const box = "flex h-[26px] w-[26px] items-center justify-center rounded-[7px] border border-line";
  return (
    <nav aria-label="Documentation pages" className="pb-16 pt-6">
      <Link to="/" className={anchor}>
        <span className={box}><DocsIcon name="globe" className="h-3.5 w-3.5" /></span>Website
      </Link>
      <a href={REPO} target="_blank" rel="noreferrer" className={anchor}>
        <span className={box}><DocsIcon name="github" className="h-3.5 w-3.5" /></span>GitHub
      </a>
      <Link to="/app/start" className={anchor}>
        <span className={box}><DocsIcon name="rocket" className="h-3.5 w-3.5" /></span>Set up your first agent
      </Link>
      {tab.groups.map(({ group, pages }) => (
        <div key={group} className="mt-7">
          <p className="mb-2 px-4 text-[14px] font-semibold text-fg">{group}</p>
          <ul>
            {pages.map((page) => (
              <li key={page.slug}>
                <Link
                  to={docsHref(page.slug)}
                  onClick={onNavigate}
                  aria-current={page.slug === slug ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-3 rounded-[12px] px-4 py-2 text-[14px] leading-5 transition-colors",
                    page.slug === slug ? "bg-surface-3 text-fg" : "text-fg-secondary hover:bg-surface-2 hover:text-fg",
                  )}
                >
                  <DocsIcon name={page.icon} className="h-4 w-4 shrink-0" />
                  {page.sidebarTitle ?? page.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function CopyPage({ page }: { page: DocsPageInfo }) {
  const [copied, setCopied] = useState(false);
  const file = `${window.location.origin}/${page.markdownPath}`;
  const question = encodeURIComponent(`Read ${file} and help me with it.`);
  const item = "flex items-center gap-3 rounded-[10px] px-3 py-2 text-[13.5px] text-fg-secondary hover:bg-surface-3 hover:text-fg";
  return (
    <div className="relative flex h-[34px] shrink-0 max-sm:w-full rounded-[12px] border border-line text-[14px] font-medium text-fg">
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(page.markdown).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          });
        }}
        className="flex items-center gap-2 max-sm:flex-1 max-sm:justify-center rounded-l-[11px] px-3 transition-colors hover:bg-surface-2"
      >
        {copied ? <Check className="h-4 w-4 text-success" /> : <Clipboard className="h-4 w-4" />}
        <span aria-live="polite">{copied ? "Copied" : "Copy page"}</span>
      </button>
      <details
        className="border-l border-line"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }}
      >
        <summary
          aria-label="More ways to use this page"
          className="flex h-full cursor-pointer list-none items-center rounded-r-[11px] px-2 text-muted transition-colors hover:bg-surface-2 hover:text-fg [&::-webkit-details-marker]:hidden"
        >
          <ChevronDown className="h-4 w-4" />
        </summary>
        <div className="absolute right-0 top-10 z-20 w-56 rounded-[14px] border border-line bg-surface p-1.5 shadow-2xl">
          <a href={file} target="_blank" rel="noreferrer" className={item}><FileText className="h-4 w-4" />View as Markdown</a>
          <a href={`https://claude.ai/new?q=${question}`} target="_blank" rel="noreferrer" className={item}>
            <MessageSquare className="h-4 w-4" />Ask Claude about it
          </a>
          <a href={`https://chatgpt.com/?q=${question}`} target="_blank" rel="noreferrer" className={item}>
            <MessageSquare className="h-4 w-4" />Ask ChatGPT about it
          </a>
        </div>
      </details>
    </div>
  );
}

/** Marks the heading that is being read. */
function useActiveHeading(page: DocsPageInfo | undefined, ready: boolean): string | undefined {
  const [active, setActive] = useState<string>();
  useEffect(() => {
    if (!page || !ready) return;
    const update = () => {
      const passed = page.headings.filter(({ id }) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < 160);
      const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      setActive((atEnd ? page.headings.at(-1) : (passed.at(-1) ?? page.headings[0]))?.id);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [page, ready]);
  return active;
}

const hideTimers = new WeakMap<Element, number>();

/** Shows the scroll bar of an area while it is being scrolled, and shortly after. */
function showScrollbar({ currentTarget: area }: UIEvent<HTMLElement>): void {
  area.dataset.scrolling = "";
  window.clearTimeout(hideTimers.get(area));
  hideTimers.set(area, window.setTimeout(() => delete area.dataset.scrolling, 900));
}

export function DocsPage() {
  const slug = (useParams()["*"] ?? "").replace(/\/+$/, "").replace(/^index$/, "");
  const { hash } = useLocation();
  const found = findDocsPage(slug);
  const page = found?.page;
  const [loaded, setLoaded] = useState<{ slug: string; Content: MDXModule["default"] }>();
  const [failed, setFailed] = useState(false);
  const [menu, setMenu] = useState(false);
  const Content = loaded?.slug === slug ? loaded.Content : undefined;
  const active = useActiveHeading(page, Boolean(Content));

  useEffect(() => {
    let stopped = false;
    setFailed(false);
    loadDocsPage(slug)?.then(
      (module) => !stopped && setLoaded({ slug, Content: module.default }),
      () => !stopped && setFailed(true),
    );
    return () => {
      stopped = true;
    };
  }, [slug]);

  useEffect(() => {
    const before = document.title;
    document.title = `${page?.title ?? "Page not found"} - Inferenx`;
    return () => {
      document.title = before;
    };
  }, [page]);

  useEffect(() => {
    if (!Content) return;
    const target = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [Content, hash]);

  const pageLink = "flex items-center gap-2 text-fg-secondary transition-colors hover:text-fg";
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="sticky top-0 z-30 border-b border-line-subtle bg-bg/90 backdrop-blur">
        <div className="mx-auto max-w-[1440px] px-5 lg:px-12">
          <div className="flex h-16 items-center justify-between gap-3 border-b border-line-subtle">
            <Link to="/" className="flex items-center gap-2.5 lg:w-[340px]">
              <InferenxLogo size={28} />
              <span className="text-[17px] font-semibold">Inferenx</span>
            </Link>
            <DocsSearch />
            <div className="flex items-center justify-end gap-3 lg:w-[340px]">
              <a href={REPO} target="_blank" rel="noreferrer" className="hidden h-9 items-center gap-2 whitespace-nowrap rounded-[12px] border border-line px-3.5 text-[14px] font-medium text-fg transition-colors hover:border-muted hover:bg-surface-2 sm:flex">
                <Github className="h-4 w-4" />GitHub
              </a>
              <Link to="/app/start" className="hidden h-9 items-center gap-1 whitespace-nowrap rounded-[12px] bg-white pl-3.5 pr-2.5 text-[14px] font-medium text-[#111113] transition-opacity hover:opacity-90 sm:flex">
                Set up an agent<ChevronRight className="h-4 w-4" />
              </Link>
              <button
                type="button"
                onClick={() => setMenu((v) => !v)}
                aria-expanded={menu}
                aria-label={menu ? "Close menu" : "Open menu"}
                className="flex h-[38px] w-[38px] items-center justify-center rounded-[12px] bg-surface-3 lg:hidden"
              >
                {menu ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <nav aria-label="Sections" className="flex h-12 gap-6 overflow-x-auto">
            {DOCS_TABS.map((tab) => (
              <Link
                key={tab.tab}
                to={docsHref(tab.groups[0]!.pages[0]!.slug)}
                className={cn(
                  "flex items-center gap-2 whitespace-nowrap border-b-[1.5px] text-[14px] font-medium transition-colors",
                  tab === (found?.tab ?? DOCS_TABS[0]) ? "border-fg text-fg" : "border-transparent text-fg-secondary hover:text-fg",
                )}
              >
                <DocsIcon name={tab.icon} className="h-4 w-4" />{tab.tab}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      {menu && (
        <div className="fixed inset-x-0 bottom-0 top-[113px] z-20 overflow-y-auto bg-bg px-1 lg:hidden">
          <DocsNav slug={slug} onNavigate={() => setMenu(false)} />
        </div>
      )}

      <div className="mx-auto flex max-w-[1440px]">
        <aside onScroll={showScrollbar} className="sticky top-[113px] hidden h-[calc(100dvh-113px)] w-[304px] scrollbar-on-scroll shrink-0 overflow-y-auto pl-8 pr-4 lg:block">
          <DocsNav slug={slug} />
        </aside>
        <main className="min-w-0 flex-1 px-5 pb-24 pt-10 lg:pl-[59px] lg:pr-[42px]">
          <div className="mx-auto max-w-[688px]">
            {found && page ? (
              <>
                <p className="text-[14px] font-semibold text-fg">{found.group}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                  <h1 className="text-[30px] font-semibold leading-[1.15] tracking-[-0.9px] sm:text-[36px]">{page.title}</h1>
                  <CopyPage page={page} />
                </div>
                <p className="mt-2 text-[18px] leading-7 text-fg-secondary">{page.description}</p>
                <article className="docs-prose mt-10">
                  {Content ? (
                    <Content components={mdxComponents} />
                  ) : failed ? (
                    <p role="alert">This page did not load. Check your connection and reload.</p>
                  ) : (
                    <p>Loading…</p>
                  )}
                </article>
                <nav aria-label="Previous and next page" className="mt-16 flex justify-between gap-4 border-t border-line-subtle pt-6 text-[14px] font-medium">
                  {found.previous ? (
                    <Link to={docsHref(found.previous.slug)} className={pageLink}>
                      <ChevronRight aria-hidden className="h-4 w-4 rotate-180" />{found.previous.sidebarTitle ?? found.previous.title}
                    </Link>
                  ) : <span />}
                  {found.next && (
                    <Link to={docsHref(found.next.slug)} className={pageLink}>
                      {found.next.sidebarTitle ?? found.next.title}<ChevronRight aria-hidden className="h-4 w-4" />
                    </Link>
                  )}
                </nav>
              </>
            ) : (
              <>
                <h1 className="text-[36px] font-semibold tracking-[-0.9px]">Page not found</h1>
                <p className="mt-3 text-[18px] leading-7 text-fg-secondary">
                  There is no page here. Use the search, or go to the{" "}
                  <Link to="/docs" className="text-fg underline underline-offset-4">introduction</Link>.
                </p>
              </>
            )}
          </div>
        </main>
        <aside onScroll={showScrollbar} className="sticky top-[113px] hidden h-[calc(100dvh-113px)] w-[296px] scrollbar-on-scroll shrink-0 overflow-y-auto pb-10 pr-8 pt-10 xl:block">
          {page && page.headings.length > 0 && (
            <nav aria-label="On this page" className="text-[14px]">
              <p className="flex items-center gap-2 font-medium text-fg-secondary">
                <AlignLeft aria-hidden className="h-3.5 w-3.5" />On this page
              </p>
              <ul className="mt-2">
                {page.headings.map((h) => (
                  <li key={h.id}>
                    <a
                      href={`#${h.id}`}
                      className={cn("block py-1.5 leading-5 transition-colors", h.depth === 3 && "pl-4", h.id === active ? "font-medium text-fg" : "text-muted hover:text-fg")}
                    >
                      {h.text}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </aside>
      </div>
    </div>
  );
}
