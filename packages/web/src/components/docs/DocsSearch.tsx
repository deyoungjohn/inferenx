import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { cn } from "../../lib/cn";
import { docsHref, searchDocs } from "../../lib/docs";
import { DocsIcon } from "./DocsIcon";

export function DocsSearch() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const hits = useMemo(() => searchDocs(query), [query]);

  const open = () => {
    setQuery("");
    setActive(0);
    dialog.current?.showModal();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (dialog.current?.open) dialog.current.close();
        else open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (index: number) => {
    const hit = hits[index];
    if (!hit) return;
    dialog.current?.close();
    navigate(`${docsHref(hit.page.slug)}${hit.heading ? `#${hit.heading.id}` : ""}`);
  };

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label="Search the documentation"
        className="ml-auto flex h-[38px] items-center gap-3 rounded-[12px] border border-field bg-surface px-3 text-[14px] text-muted transition-colors hover:border-fg-secondary/50 lg:ml-0 lg:w-[440px] lg:px-4"
      >
        <Search aria-hidden className="h-4 w-4 shrink-0" />
        <span className="hidden flex-1 text-left lg:block">Search...</span>
        <span className="hidden text-[12px] font-semibold lg:block">Ctrl K</span>
      </button>
      <dialog
        ref={dialog}
        aria-label="Search the documentation"
        onClick={(event) => event.target === dialog.current && dialog.current.close()}
        className="mx-auto mt-[12vh] w-[min(640px,calc(100vw-32px))] rounded-[16px] border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/70"
      >
        <div className="flex items-center gap-3 border-b border-line px-5">
          <Search aria-hidden className="h-4 w-4 shrink-0 text-muted" />
          <input
            value={query}
            placeholder="Search..."
            aria-label="Search"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActive((i) => Math.min(Math.max(i + step, 0), Math.max(hits.length - 1, 0)));
              } else if (event.key === "Enter") go(active);
            }}
            className="h-14 w-full bg-transparent text-[16px] text-fg placeholder:text-muted focus:outline-none"
          />
        </div>
        <ul className="max-h-[52vh] overflow-y-auto p-2">
          {hits.map((hit, i) => (
            <li key={hit.page.slug}>
              <button
                type="button"
                onClick={() => go(i)}
                onMouseEnter={() => setActive(i)}
                className={cn("flex w-full items-start gap-3 rounded-[12px] px-3 py-3 text-left", i === active && "bg-surface-3")}
              >
                <DocsIcon name={hit.page.icon} className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-fg">
                    {hit.page.title}
                    {hit.heading && <span className="text-fg-secondary"> › {hit.heading.text}</span>}
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-fg-secondary">{hit.excerpt}</span>
                </span>
              </button>
            </li>
          ))}
          {hits.length === 0 && (
            <li className="px-3 py-8 text-center text-[14px] text-muted">
              {query.trim() ? "Nothing found. Try fewer words." : "Type to search all pages."}
            </li>
          )}
        </ul>
      </dialog>
    </>
  );
}
