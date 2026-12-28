import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { localPicture } from "../src/core/pictures.js";
import { Render, highlight, plain } from "./shared.js";
import { readEvents } from "./events.js";
import { t, widgetLanguage } from "./lang.js";
import "./style.css";
import "@fontsource-variable/instrument-sans";
import {
  Action,
  Header,
  Welcome,
  Answer,
  Compose,
  brand,
} from "./widget-view.js";
import { Icon } from "./icons.js";

type Row = Record<string, any>;
const id = location.pathname.split("/")[2],
  home = `/w/${id}`,
  base = `/api${home}`;
const embedded = window !== parent;
function closePanel() {
  parent.postMessage({ type: "ck-widget:close" }, "*");
}
if (embedded)
  addEventListener("keydown", (e) => {
    if (
      e.key === "Escape" &&
      !document.querySelector("dialog[open], :popover-open")
    )
      closePanel();
  });
const dark = matchMedia("(prefers-color-scheme: dark)");
function theme() {
  document.documentElement.dataset.theme = dark.matches ? "dark" : "light";
}
theme();
dark.addEventListener("change", theme);
function visitor() {
  const key = `visitor:${id}`;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  try {
    const saved = localStorage.getItem(key);
    if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved;
    localStorage.setItem(key, token);
  } catch {
    /* Third-party storage may be unavailable. */
  }
  return token;
}
const token = visitor();
const limits: Record<string, string> = {
  visitor_busy: "Please wait for your previous answer.",
  visitor_limit: "Too many questions. Please try again later.",
  ip_limit: "This network has sent too many questions. Try again later.",
  widget_busy: "Chat busy",
  daily_limit: "Today’s limit has been reached. Try again tomorrow.",
};
async function request(path: string, data?: unknown, signal?: AbortSignal) {
  const response = await fetch(base + path, {
    credentials: "omit",
    signal,
    method: data ? "POST" : "GET",
    headers: { "X-Widget-Visitor": token, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const code = (await response.json().catch(() => null))?.error;
    throw Error(
      response.status === 429
        ? (limits[code] ?? "Chat busy")
        : response.status === 404
          ? "This chat is not available"
          : "error",
    );
  }
  return response;
}
const api = async (path: string, data?: unknown) =>
  (await request(path, data)).json();
function picture(url: string) {
  return (
    url.startsWith(base + "/images/") &&
    !!localPicture("/api" + url.slice(base.length))
  );
}

// Only entries opened by this live chat are modals; reloads are standalone.
const session = performance.timeOrigin;
function navigate(url: string, quote?: string) {
  if (url === home) history.replaceState(null, "", home);
  else
    history.pushState(
      {
        session,
        depth:
          location.pathname === home
            ? 1
            : history.state?.session === session && history.state.depth
              ? history.state.depth + 1
              : 0,
        quote,
      },
      "",
      url,
    );
  dispatchEvent(new PopStateEvent("popstate"));
}
function ArticleLink({
  path,
  quote,
  children,
}: {
  path: string;
  quote?: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={home + path}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        navigate(home + path, quote);
      }}
    >
      {children}
    </a>
  );
}
function Reader({ entry, depth }: { entry: number; depth: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const close = () => history.go(-depth);
  return (
    <dialog
      ref={ref}
      className="wreader"
      aria-labelledby="wtitle"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <Article key={entry} depth={depth} close={close} />
    </dialog>
  );
}
function Article({ depth = 0, close }: { depth?: number; close?: () => void }) {
  const [doc, set] = useState<Row>(),
    article = useRef<HTMLElement>(null);
  useEffect(() => {
    let current = true;
    api("/articles/" + location.pathname.split("/")[4]).then(
      (d) => {
        if (current) set(d);
      },
      () => {
        if (current) set({ error: true });
      },
    );
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    if (!article.current || !doc) return;
    let anchor = location.hash.slice(1);
    try {
      anchor = decodeURIComponent(anchor);
    } catch {
      /* malformed fragment */
    }
    const heading = anchor
      ? article.current.querySelector<HTMLElement>(`#${CSS.escape(anchor)}`)
      : null;
    const target = history.state?.quote
      ? highlight(article.current, heading, history.state.quote)
      : heading;
    target?.scrollIntoView({ block: "center" });
  }, [doc]);
  const title =
    doc && !doc.error
      ? plain(doc.title) || doc.title
      : t(doc ? "error" : "Loading");
  return (
    <>
      {close && (
        <div className="wrow">
          {depth > 1 && (
            <Action
              icon="back"
              label={t("Previous article")}
              onClick={() => history.back()}
            />
          )}
          <h1 id="wtitle">{title}</h1>
          <Action icon="close" label={t("Close")} onClick={close} />
        </div>
      )}
      <div className="wscroll">
        {!doc || doc.error ? (
          <p role="status">{title}</p>
        ) : (
          <>
            {!close && <h1>{title}</h1>}
            <article ref={article}>
              <Render
                body={doc.body_md}
                widget={{
                  picture,
                  link: (href, children) => {
                    const match = /^\/a\/([^/?#]+)(#.*)?$/.exec(href);
                    if (match && doc.linkable.includes(match[1]))
                      return <ArticleLink path={href}>{children}</ArticleLink>;
                    if (/^https?:\/\//i.test(href))
                      return (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {children}
                        </a>
                      );
                    return <>{children}</>;
                  },
                }}
              />
            </article>
          </>
        )}
      </div>
    </>
  );
}
function Source({ c }: { c: Row }) {
  return (
    <>
      {c.pictures?.map(
        (p: Row) =>
          picture(p.src) && (
            <figure key={p.src}>
              <img src={p.src} alt={p.alt || p.caption || c.title} />
              <figcaption>{p.caption}</figcaption>
            </figure>
          ),
      )}
      <ArticleLink
        path={`/a/${c.slug}${c.anchor ? "#" + c.anchor : ""}`}
        quote={c.quote}
      >
        {t("Read article")}
      </ArticleLink>
    </>
  );
}
function Vote({ turn }: { turn: Row }) {
  const [vote, set] = useState(turn.feedback);
  return (
    <>
      {["up", "down"].map((v) => (
        <button
          key={v}
          aria-label={t(v)}
          title={t(v)}
          aria-pressed={vote === v}
          onClick={async () => {
            try {
              await api("/feedback/" + turn.id, { feedback: v });
              set(v);
            } catch {
              alert(t("error"));
            }
          }}
        >
          <Icon name={v} />
        </button>
      ))}
      {vote && <small role="status">{t("Thanks for your feedback")}</small>}
    </>
  );
}
function Chat({ config }: { config: Row }) {
  const [entry, route] = useState(0),
    [turns, set] = useState<Row[]>([]),
    [rows, list] = useState<Row[]>([]);
  const [draft, type] = useState(""),
    [pending, wait] = useState(""),
    [points, setPoints] = useState<string[]>([]),
    [step, show] = useState("");
  const ctrl = useRef<AbortController | null>(null),
    dialog = useRef<HTMLDialogElement>(null),
    latest = useRef<HTMLDivElement>(null);
  const [panel, resize] = useState({ wide: false, expanded: false });
  useEffect(() => {
    if (!embedded) return;
    function sync(e: MessageEvent) {
      if (e.source === parent && e.data?.type === "ck-widget:size")
        resize(e.data);
    }
    addEventListener("message", sync);
    parent.postMessage({ type: "ck-widget:ready" }, "*");
    return () => removeEventListener("message", sync);
  }, []);
  const depth = history.state?.session === session ? history.state.depth : 0;
  const reading = !depth && location.pathname.startsWith(home + "/a/");
  const conversation = turns.find((r) => r.conversation)?.conversation;
  useEffect(() => {
    const pop = () => route((n) => n + 1);
    addEventListener("popstate", pop);
    return () => removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    const row = latest.current;
    if (!row || document.querySelector(".wreader[open]")) return;
    const question = row.firstElementChild;
    const target =
      question && question.clientHeight > row.parentElement!.clientHeight / 2
        ? question.nextElementSibling
        : row;
    target?.scrollIntoView({ block: "start" });
  }, [turns, pending]);
  React.useLayoutEffect(() => {
    const input = document.querySelector("textarea");
    if (input) {
      input.style.height = "auto";
      input.style.height = input.scrollHeight + "px";
    }
  }, [draft, reading]);
  async function ask(question: string, retry = false) {
    if (!question || ctrl.current) return;
    const controller = (ctrl.current = new AbortController());
    const previous = retry ? turns.slice(0, -1) : turns;
    set(previous);
    wait(question);
    show(t("Loading"));
    if (!retry) type("");
    try {
      const result = await readEvents(
        await request("/chat", { question, conversation }, controller.signal),
        show,
        (index, text) =>
          setPoints((old) => {
            const next = old.slice();
            next[index] = text;
            return next;
          }),
      );
      controller.signal.throwIfAborted();
      set([...previous, { question, ...result }]);
    } catch (e) {
      if (controller.signal.aborted) type(question);
      else
        set([
          ...previous,
          {
            question,
            status: "error",
            message:
              e instanceof Error &&
              [...Object.values(limits), "This chat is not available"].includes(
                e.message,
              )
                ? e.message
                : "error",
          },
        ]);
    } finally {
      ctrl.current = null;
      setPoints([]);
      wait("");
    }
  }
  async function historyAction(path = "", remove = false) {
    try {
      const result = await api(
        "/chat" + path + (remove ? "/delete" : ""),
        remove ? {} : undefined,
      );
      if (remove) {
        list(rows.filter((r) => "/" + r.conversation !== path));
        if ("/" + conversation === path) set([]);
      } else if (path) {
        set(result);
        type("");
        dialog.current?.close();
      } else {
        list(result);
        dialog.current?.showModal();
      }
    } catch {
      alert(t("error"));
    }
  }
  return (
    <div className="widget" style={brand(config.colour)}>
      <Header
        config={config}
        back={
          reading && (
            <Action
              icon="back"
              label={t("Back to chat")}
              onClick={() => navigate(home)}
            />
          )
        }
      >
        {!reading && (
          <>
            <Action
              icon="more"
              label={t("More")}
              popoverTarget="wmenu"
              disabled={!!pending}
            />
            <div
              popover="auto"
              id="wmenu"
              onClick={(e) => e.currentTarget.hidePopover()}
            >
              <button
                onClick={() => {
                  set([]);
                  type("");
                }}
              >
                <Icon name="plus" />
                {t("New chat")}
              </button>
              <button onClick={() => historyAction()}>
                <Icon name="Activity" />
                {t("Chat history")}
              </button>
            </div>
          </>
        )}
        {embedded && panel.wide && (
          <Action
            icon={panel.expanded ? "shrink" : "expand"}
            label={t(panel.expanded ? "Shrink" : "Expand")}
            onClick={() =>
              parent.postMessage({ type: "ck-widget:expand" }, "*")
            }
          />
        )}
        {embedded && (
          <Action icon="close" label={t("Close")} onClick={closePanel} />
        )}
      </Header>
      <dialog ref={dialog} aria-label={t("Chat history")}>
        <Action
          style={{ float: "right" }}
          icon="close"
          label={t("Close")}
          onClick={() => dialog.current?.close()}
        />
        <h2>{t("Chat history")}</h2>
        {!rows.length && t("No chats yet")}
        {rows.map((r) => (
          <div className="wrow" key={r.conversation}>
            <button onClick={() => historyAction("/" + r.conversation)}>
              {r.question}
              {r.created_at && (
                <small>
                  {new Date(r.created_at).toLocaleDateString(
                    document.documentElement.lang,
                  )}
                </small>
              )}
            </button>
            <Action
              icon="remove"
              label={t("Delete")}
              onClick={() =>
                confirm(t("Delete this chat?")) &&
                historyAction("/" + r.conversation, true)
              }
            />
          </div>
        ))}
      </dialog>
      {!!depth && <Reader entry={entry} depth={depth} />}
      {reading && <Article key={entry} />}
      <div className="wscroll" hidden={reading}>
        {!turns.length && !pending && <Welcome config={config} ask={ask} />}
        {turns.map((r, i) => (
          <div
            key={r.id ?? "error" + i}
            ref={i === turns.length - 1 ? latest : null}
          >
            <Answer
              turn={r}
              language={config.language}
              source={(c) => <Source c={c} />}
            />
            {r.id && (
              <div className="wrow">
                <Vote turn={r} />
              </div>
            )}
            {r.status === "error" && i === turns.length - 1 && !pending && (
              <button onClick={() => ask(r.question, true)}>
                {t("Retry")}
              </button>
            )}
          </div>
        ))}
        {pending && (
          <div ref={latest}>
            <div className="wquestion">{pending}</div>
            <div aria-live="polite" aria-atomic="false">
              {points.map((text, i) => (
                <p key={i}>
                  <span>{text}</span>
                </p>
              ))}
            </div>
            <p className="wstep" role="status">
              <i />
              <i />
              <i />
              {step}
            </p>
          </div>
        )}
      </div>
      {!reading && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(draft.trim());
          }}
        >
          <Compose
            language={config.language}
            pending={pending}
            stop={() => ctrl.current?.abort()}
            value={draft}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </form>
      )}
    </div>
  );
}
const root = createRoot(document.getElementById("root")!);
api("").then(
  (config) => {
    widgetLanguage(config.language);
    document.title = config.title;
    root.render(<Chat config={config} />);
  },
  () => root.render(<p role="alert">{t("This chat is not available")}</p>),
);
