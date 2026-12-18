import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import gfm from "remark-gfm";
import {
  ArrowUpRight,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Search,
  X,
  Menu,
} from "lucide-react";
import "./docs.css";

const sources = import.meta.glob<{ default: string }>(
  [
    "../docs/*.md",
    "!../docs/*-ru.md",
    "!../docs/competitor-workflows.md",
    "../README.md",
  ],
  { query: "?raw" },
);

function topic(id: string, label: string, file = id) {
  const key = file === "README" ? "../README.md" : `../docs/${file}.md`;
  return { id, label, file, read: sources[key] };
}
type Topic = ReturnType<typeof topic>;

const groups = [
  {
    label: "Getting started",
    pages: [
      topic("start", "Field guide", "handbook"),
      topic("partnerships", "Sponsorship marketplace"),
      topic("privacy", "Privacy notice"),
      topic("oauth", "Google, Twitch and Kick setup"),
      topic("donors", "Donations and audio", "donations"),
      topic("review", "Verification guide"),
      topic("settlement", "When a tip settles"),
    ],
  },
  {
    label: "AI and MCP",
    pages: [
      topic("mcp", "Connect an assistant"),
      topic("mcp-links", "Channel status & links"),
      topic("mcp-visuals", "Masks & themes"),
      topic("mcp-desk", "Plan the queue"),
      topic("mcp-catalog", "Component catalog"),
    ],
  },
  {
    label: "Building shows",
    pages: [
      topic("rules", "Branch rules", "expressions"),
      topic("sdk", "TypeScript SDK"),
      topic("api", "HTTP API"),
    ],
  },
  {
    label: "Hosting",
    pages: [
      topic("setup", "Installation", "README"),
      topic("payments", "Fiber payments"),
      topic("operations", "Server operations"),
    ],
  },
  {
    label: "Research",
    pages: [
      topic("pilot", "Sponsorship pilot plan"),
      topic("competitors", "Service comparison"),
      topic("sponsorship-research", "Sponsorship platforms"),
      topic("workflows", "Donation flow and OBS"),
      topic("fiber", "Fiber routing and fees", "fiber-reference"),
    ],
  },
].map((group) => ({
  ...group,
  pages: group.pages.filter((item) => item.read),
}));
const pages = groups.flatMap((group) => group.pages);
const path = (id: string, anchor = "") =>
  `#docs/${id}${anchor ? `/${encodeURIComponent(anchor)}` : ""}`;
const slug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s+/gu, "-");
function decode(s = "") {
  try {
    return decodeURIComponent(s);
  } catch {
    return "";
  }
}
function sectionHash() {
  return typeof location !== "undefined"
    ? decode(location.hash.split("/")[2])
    : "";
}
function resolve(page: Topic, href: string) {
  if (href === "/privacy#operator" || href === "/privacy") return href;
  if (/^#docs(?:\/|$)/.test(href)) return href;
  if (href.startsWith("#")) return path(page.id, decode(href.slice(1)));
  const [file, anchor] = href.split("#");
  if (
    file === "http://127.0.0.1:4320/" &&
    anchor &&
    (page.id !== "setup" || /^docs(?:\/|$)/.test(anchor))
  )
    return `#${anchor}`;
  if (/^https?:\/\//.test(href)) return href;
  const name = file.split("/").at(-1);
  const target = pages.find((p) => name === `${p.file}.md`);
  return target ? path(target.id, decode(anchor)) : null;
}

type Section = {
  level: number;
  title: string;
  id: string;
  body: string;
  page: Topic;
};
function sections(page: Topic, source: string) {
  const result: Section[] = [];
  let code = false;
  for (const line of source.split("\n")) {
    if (line.startsWith("```")) {
      code = !code;
      continue;
    }
    const heading = !code && line.match(/^(#{1,3}) (.+)/);
    if (heading) {
      const title = heading[2].trim();
      result.push({
        level: heading[1].length,
        title,
        id: slug(title),
        body: "",
        page,
      });
      continue;
    }
    const last = result.at(-1);
    if (last)
      last.body +=
        " " +
        line
          .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
          .replace(/[*|`]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
  }
  return result;
}
function search(index: Section[], input: string) {
  const needle = input.toLowerCase().trim();
  const words = needle.split(/\s+/u);
  const results = [];
  for (const section of index) {
    const title = section.title.toLowerCase();
    const text = section.body.toLowerCase();
    if (!words.every((w) => title.includes(w) || text.includes(w))) continue;
    const rank =
      (title.includes(needle) ? 20 : 0) +
      (text.includes(needle) ? 4 : 0) +
      words.filter((w) => title.includes(w)).length;
    const at = Math.max(
      0,
      text.indexOf(needle),
      text.includes(needle) ? 0 : text.indexOf(words[0]),
    );
    const start = Math.max(0, at - 25);
    const excerpt =
      (start ? "…" : "") +
      section.body.slice(start, start + 130).trim() +
      (section.body.length > start + 130 ? "…" : "");
    results.push({ section, rank, excerpt });
  }
  return results.sort((a, b) => b.rank - a.rank).slice(0, 12);
}

function SearchBox({ dismiss }: { dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, update] = useState("");
  const [entries, load] = useState<Section[]>();
  const [failed, warn] = useState(false);
  useEffect(() => {
    let stale = false;
    const box = ref.current;
    if (!box) return;
    box.showModal();
    box.querySelector("input")?.focus();
    Promise.allSettled(
      pages.map(async (page) => sections(page, (await page.read()).default)),
    ).then((all) => {
      if (stale) return;
      warn(all.some((d) => d.status === "rejected"));
      load(all.flatMap((d) => (d.status === "fulfilled" ? d.value : [])));
    });
    return () => {
      stale = true;
      box.close();
    };
  }, []);
  const hits = useMemo(
    () => (query.trim() && entries ? search(entries, query) : []),
    [entries, query],
  );
  return (
    <dialog
      ref={ref}
      aria-label="Search documentation"
      className="fd-searchbox"
      onCancel={dismiss}
      onKeyDown={(e) => {
        if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
        const list = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>("input,a"),
        );
        const selected = list.indexOf(e.target as HTMLElement);
        if (selected < 0 || !list[1]) return;
        if (e.key === "Enter") {
          if (!selected) {
            e.preventDefault();
            list[1].click();
          }
          return;
        }
        e.preventDefault();
        list[
          Math.max(
            0,
            Math.min(
              list.length - 1,
              selected + (e.key === "ArrowDown" ? 1 : -1),
            ),
          )
        ].focus();
      }}
    >
      <div className="fd-query">
        <Search size={19} />
        <input
          aria-label="Search all guides"
          type="search"
          value={query}
          onChange={(e) => update(e.target.value)}
          placeholder="Search guides, settings, API routes…"
          maxLength={100}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label="Close search"
          onClick={dismiss}
        >
          <X size={18} />
        </button>
      </div>
      <div className="fd-hits">
        {failed && (
          <p role="alert">Some guides could not load. Check your connection.</p>
        )}
        {!query.trim() ? (
          <>
            <p>Popular topics</p>
            {[
              ["partnerships", "try-a-free-booking", "Book a sponsor spot"],
              ["start", "obs-outputs", "Connect OBS"],
              ["donors", "", "Set up donations"],
              ["start", "send-a-request", "Request a song or video"],
              ["start", "sponsor-checklist", "Sponsor a show"],
              ["mcp", "connect-a-client", "Set up your AI assistant"],
            ].map(([id, anchor, label]) => (
              <a key={anchor} href={path(id, anchor)} onClick={dismiss}>
                {label}
              </a>
            ))}
          </>
        ) : (
          <>
            <p role="status">
              {!entries
                ? "Searching…"
                : hits.length
                  ? `${hits.length} matching ${hits.length === 1 ? "section" : "sections"}`
                  : "No results. Try a shorter search."}
            </p>
            {hits.map(({ section: s, excerpt }) => (
              <a
                key={s.page.id + s.id}
                href={path(s.page.id, s.id)}
                onClick={dismiss}
              >
                <small>{s.page.label}</small>
                <strong>{s.title}</strong>
                <span>{excerpt}</span>
              </a>
            ))}
          </>
        )}
      </div>
    </dialog>
  );
}

function Snippet({ children }: { children: ReactNode }) {
  const node = useRef<HTMLPreElement>(null);
  const [status, set] = useState("Copy");
  useEffect(() => {
    if (status === "Copy") return;
    const id = setTimeout(() => set("Copy"), 2400);
    return () => clearTimeout(id);
  }, [status]);
  async function copy() {
    const target = node.current;
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target.textContent ?? "");
      set("Copied");
    } catch {
      const range = document.createRange();
      range.selectNodeContents(target);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      set("Copy selection manually");
    }
  }
  return (
    <div className="fd-snippet">
      <button type="button" onClick={copy} aria-live="polite">
        {status === "Copied" ? <Check size={14} /> : <Copy size={14} />}
        {status}
      </button>
      <pre ref={node}>{children}</pre>
    </div>
  );
}

function renderers(page: Topic): Components {
  return {
    h1: ({ children }) => (
      <h1 tabIndex={-1} id={slug(String(children))}>
        {children}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 tabIndex={-1} id={slug(String(children))}>
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 tabIndex={-1} id={slug(String(children))}>
        {children}
      </h3>
    ),
    a: ({ children, href = "" }) => {
      const url = resolve(page, href);
      if (!url)
        return (
          <span>
            {children} <code>{href.replace(/^\.\.\//, "")}</code>
          </span>
        );
      return url.startsWith("#") ? (
        <a href={url}>{children}</a>
      ) : (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {children}
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      );
    },
    table: ({ children }) => (
      <div className="fd-table">
        <table>{children}</table>
      </div>
    ),
    pre: ({ children }) => <Snippet>{children}</Snippet>,
  };
}
function Navigation({ page }: { page: Topic }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const list = nav.current;
    const link = list?.querySelector<HTMLAnchorElement>(
      `a[href="${path(page.id)}"]`,
    );
    if (!list || !link || !list.clientHeight) return;
    if (
      link.offsetTop < list.scrollTop ||
      link.offsetTop + link.offsetHeight > list.scrollTop + list.clientHeight
    ) {
      list.scrollTop =
        link.offsetTop - (list.clientHeight - link.offsetHeight) / 2;
    }
  }, [page.id]);
  return (
    <nav ref={nav} className="fd-chapters" aria-label="All guides">
      {groups.map((group) => (
        <section key={group.label}>
          <h2>{group.label}</h2>
          {group.pages.map((item) => (
            <a
              href={path(item.id)}
              key={item.id}
              aria-current={page.id === item.id ? "page" : undefined}
            >
              {item.label}
            </a>
          ))}
        </section>
      ))}
    </nav>
  );
}

function Outline({ items }: { items: Section[] }) {
  const [active, set] = useState("");
  useEffect(() => {
    const headings = items.map((s) => document.getElementById(s.id));
    const track = () => {
      const atEnd =
        window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 4;
      const current = atEnd
        ? headings.at(-1)
        : headings.findLast((e) => e && e.getBoundingClientRect().top <= 146);
      set(current?.id || "");
    };
    track();
    window.addEventListener("scroll", track, { passive: true });
    return () => window.removeEventListener("scroll", track);
  }, [items]);
  return (
    <nav aria-label="On this page" className="fd-toc">
      <h2>On this page</h2>
      {items.map((s) => (
        <a
          key={s.id}
          data-level={s.level}
          aria-current={active === s.id ? "location" : undefined}
          href={path(s.page.id, s.id)}
        >
          {s.title}
        </a>
      ))}
    </nav>
  );
}

function Article({ page }: { page: Topic }) {
  const [source, show] = useState("");
  const [error, setError] = useState(false);
  const headings = useMemo(
    () => sections(page, source).slice(1),
    [page, source],
  );
  const components = useMemo(() => renderers(page), [page]);
  const next = pages[pages.indexOf(page) + 1];
  useEffect(() => {
    let stale = false;
    page.read().then(
      (raw) => {
        if (!stale) show(raw.default);
      },
      () => {
        if (!stale) setError(true);
      },
    );
    return () => {
      stale = true;
    };
  }, [page]);
  useEffect(() => {
    if (!source) return;
    let frame = 0;
    function go() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const target = document.getElementById(sectionHash());
        if (target?.matches(".fd-content article :is(h1,h2,h3)")) {
          target.scrollIntoView({ block: "start" });
          target.focus({ preventScroll: true });
        } else window.scrollTo(0, 0);
      });
    }
    function sameLink(e: MouseEvent) {
      const link = (e.target as Element).closest("a");
      if (link && link.hash === location.hash) go();
    }
    go();
    window.addEventListener("hashchange", go);
    document.addEventListener("click", sameLink);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", go);
      document.removeEventListener("click", sameLink);
    };
  }, [source]);
  if (!source)
    return (
      <div className="fd-loading" role="status">
        {error ? (
          <>
            <p>Couldn’t open this guide.</p>
            <button
              className="btn"
              type="button"
              onClick={() => location.reload()}
            >
              Reload
            </button>
          </>
        ) : (
          "Opening guide…"
        )}
      </div>
    );
  return (
    <>
      <main className="fd-content">
        <article>
          <Markdown skipHtml remarkPlugins={[gfm]} components={components}>
            {source}
          </Markdown>
        </article>
        <footer>
          <button
            type="button"
            onClick={() => {
              location.hash = path(page.id);
              window.scrollTo(0, 0);
            }}
          >
            <ArrowUp size={15} />
            Back to top
          </button>
          {next && (
            <a href={path(next.id)}>
              {next.label} <ArrowUpRight size={16} />
            </a>
          )}
        </footer>
      </main>
      <Outline items={headings} />
    </>
  );
}

export function Docs({ topic }: { topic?: string }) {
  const page = pages.find((p) => p.id === topic) ?? pages[0];
  useEffect(() => {
    if (topic && topic !== page.id && location.hash.startsWith("#docs/"))
      history.replaceState(history.state, "", path(page.id));
  }, [page.id, topic]);
  const [searchOpen, toggle] = useState(false);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !(e.target as HTMLElement)?.closest(
          "input, textarea, [contenteditable]",
        )
      ) {
        e.preventDefault();
        toggle(true);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div className="fd-docs">
      <header className="fd-bar">
        <div className="fd-max">
          <a className="fd-logo" href="#home" aria-label="Fanfold home">
            <img src="/fanfold.png" alt="" width="34" height="34" />
            Fanfold
          </a>
          <span className="fd-caption">Docs</span>
          <button
            type="button"
            className="fd-search"
            onClick={() => toggle(true)}
            aria-label="Search guides"
            aria-keyshortcuts="/"
          >
            <Search size={17} />
            <span>Search guides</span>
            <kbd>/</kbd>
          </button>
          <a href="#account" className="fd-page-link">
            Creator account
          </a>
          <a className="btn primary" href="#studio">
            Studio <ArrowUpRight size={15} />
          </a>
        </div>
      </header>
      <div className="fd-layout fd-max">
        <Navigation page={page} />
        <div className="fd-mobile">
          <label>
            <Menu size={17} />
            <span>{page.label}</span>
            <ChevronDown size={14} />
            <select
              aria-label="Choose a guide"
              value={page.id}
              onChange={(e) => {
                location.hash = path(e.target.value);
              }}
            >
              {groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <a href="#account">Creator account</a>
        </div>
        <Article key={page.id} page={page} />
      </div>
      {searchOpen && <SearchBox dismiss={() => toggle(false)} />}
    </div>
  );
}
