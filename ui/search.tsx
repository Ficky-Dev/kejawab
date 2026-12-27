import React, { useState, useRef, useEffect } from "react";
import { Icon } from "./icons.js";
import { t } from "./lang.js";

type Row = Record<string, any>;
export function matches(value: string, query: string | null) {
  const terms = query?.match(/[\p{L}\p{N}]+/gu);
  return terms
    ? value
        .split(new RegExp("(" + terms.join("|") + ")", "igu"))
        .map((v, i) => (i % 2 ? <mark key={i}>{v}</mark> : v))
    : value;
}
export function Search({ projects }: { projects: Row[] }) {
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null),
    [text, type] = useState(""),
    [query, search] = useState(""),
    [results, set] = useState<Row[]>([]),
    [message, status] = useState(""),
    [index, select] = useState(0);
  function change(value: string) {
    const q = value.trim();
    if (q === query) return;
    search(q);
    select(0);
    set([]);
    status(q ? "Loading" : "");
  }
  function open() {
    dialog.current!.showModal();
    input.current!.focus();
    input.current!.select();
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        !e.isComposing &&
        e.keyCode !== 229 &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        open();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => {
    if (!query) return;
    const ctrl = new AbortController(),
      { signal } = ctrl;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          "/api/search?query=" + encodeURIComponent(query),
          { signal },
        );
        if (!res.ok) throw Error();
        const rows: Row[] = await res.json();
        if (signal.aborted) return;
        set(rows.slice(0, 6));
        status(rows.length ? "" : "No results");
        select(0);
      } catch {
        if (!signal.aborted) status("error");
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);
  const entries = query
    ? [
        ...results.map((r) => ({
          url: r.url || "/a/" + r.slug,
          body: (
            <>
              <strong>{matches(r.title, query)}</strong>
              <small>
                {projects.find((p) => p.slug === r.project)?.name || r.project}{" "}
                / {r.heading_path}
              </small>
              <span>{matches(r.snippet || "", query)}</span>
            </>
          ),
        })),
        {
          url: "/?ask=" + encodeURIComponent(query),
          body: (
            <>
              <Icon name="Ask" />
              {t("Ask this as a question")}
            </>
          ),
        },
        {
          url: "/?q=" + encodeURIComponent(query),
          body: (
            <>
              <Icon name="search" />
              {t("Show all results")}
            </>
          ),
        },
      ]
    : [];
  useEffect(() => {
    document
      .getElementById("option-" + index)
      ?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <>
      <button
        className="search"
        title={t("Search")}
        aria-label={t("Search")}
        onClick={open}
      >
        <Icon name="search" />
        <span>{t("Search")}</span>
        <kbd>{navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <dialog
        className="command"
        ref={dialog}
        aria-label={t("Search")}
        onClose={() => {
          type("");
          change("");
        }}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <div>
          <Icon name="search" />
          <input
            ref={input}
            type="search"
            placeholder={t("Search articles and sections")}
            aria-label={t("Search")}
            aria-controls="options"
            aria-activedescendant={query ? "option-" + index : undefined}
            value={text}
            onChange={(e) => {
              type(e.target.value);
              if (!(e.nativeEvent as InputEvent).isComposing)
                change(e.target.value);
            }}
            onCompositionEnd={(e) => change(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Escape") {
                e.preventDefault();
                dialog.current!.close();
                return;
              }
              if (!entries.length) return;
              if (e.key === "Enter") {
                e.preventDefault();
                location.href = entries[index].url;
              }
              if (["ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                select(
                  (index + entries.length + (e.key === "ArrowDown" ? 1 : -1)) %
                    entries.length,
                );
              }
            }}
          />
          <button
            aria-label={t("Close")}
            onClick={() => dialog.current!.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        <section>
          {(!query || message) && (
            <p role="status">{t(message || "Search articles and sections")}</p>
          )}
          <div id="options" role="listbox" aria-label={t("Search")}>
            {entries.map(({ url, body }, i) => (
              <a
                href={url}
                key={i}
                tabIndex={-1}
                role="option"
                aria-selected={index === i}
                id={"option-" + i}
                onMouseMove={() => select(i)}
              >
                {body}
              </a>
            ))}
          </div>
        </section>
      </dialog>
    </>
  );
}
