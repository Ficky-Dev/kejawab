import React, { useEffect, useState } from "react";
import { Icon } from "./icons.js";
import {
  Action,
  Header,
  Welcome,
  Answer,
  Compose,
  brand,
} from "./widget-view.js";
import { t, resolveLanguage } from "./lang.js";
import "./widgets.css";
type Row = Record<string, any>;
type Api = (path: string, body?: unknown) => Promise<any>;

function useCheck(api: Api, path: string, data: Row) {
  const key = JSON.stringify(data);
  const [result, set] = useState<{ key: string; rows?: any[] }>();
  useEffect(() => {
    if (key === "{}") return;
    let current = true;
    const timer = setTimeout(() => {
      api("widgets/" + path, JSON.parse(key)).then(
        (rows) => {
          if (current) set({ key, rows });
        },
        () => {
          if (current) set({ key });
        },
      );
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, path, key]);
  return result?.key === key ? (result.rows ?? null) : undefined;
}
export function useWidgetNotice(api: Api, doc: Row) {
  const { project, slug } = doc;
  const tags = Array.isArray(doc.tags)
    ? doc.tags
    : (doc.tags || "")
        .split(",")
        .map((s: string) => s.trim())
        .filter(Boolean);
  const names = useCheck(api, "notice", {
    project,
    tags,
    slug: slug || undefined,
  });
  if (!project || (!names?.length && names !== null)) return null;
  return (
    <p className="notice" role="status">
      {names === null
        ? t("Could not check widget visibility")
        : t("Will be visible on the internet through:") +
          " " +
          names.join(", ")}
    </p>
  );
}
export function WidgetNotice({ api, doc }: { api: Api; doc: Row }) {
  return useWidgetNotice(api, doc);
}
export function Sources({ api }: { api: Api }) {
  const [rows, set] = useState<Row[]>([]);
  useEffect(() => {
    api("widgets").then(set, () => set([]));
  }, [api]);
  return (
    <label>
      {t("Source")}{" "}
      <select
        value={new URLSearchParams(location.search).get("source") || "all"}
        onChange={(e) => {
          const url = new URL(location.href);
          url.searchParams.set("source", e.target.value);
          location.href = url.href;
        }}
      >
        <option value="all">{t("All")}</option>
        <option value="staff">{t("Staff")}</option>
        {rows.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
    </label>
  );
}
function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, set] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set(true);
          setTimeout(() => set(false), 1500);
        } catch {
          alert(t("error"));
        }
      }}
    >
      {t(copied ? "Copied" : label)}
    </button>
  );
}
function Links({ w }: { w: Row }) {
  const url = location.origin + "/w/" + w.public_id;
  return (
    <>
      <a href={url} target="_blank" rel="noopener noreferrer">
        {t("Open")}
      </a>
      <Copy text={url} label="Copy link" />
    </>
  );
}
function scope({ projects, tags, articles, exclusions }: Row) {
  return { projects, tags, articles, exclusions };
}
function Card({ api, w, edit }: { api: Api; w: Row; edit: () => void }) {
  const preview = useCheck(api, "preview", scope(w));
  return (
    <section className="widget-list">
      <i style={{ background: w.colour }} />
      <div>
        <strong>{w.name}</strong>{" "}
        <span className={"wchip " + (w.enabled ? "won" : "")}>
          {t(w.enabled ? "On" : "Off")}
        </span>
        <small>
          {preview === null ? t("error") : (preview?.length ?? "…")}{" "}
          {t("Articles")} · {w.allowed_origins.length}{" "}
          {t(w.allowed_origins.length === 1 ? "website" : "websites")}
        </small>
      </div>
      <Links w={w} />
      <button onClick={edit}>{t("Edit")}</button>
    </section>
  );
}
const blank = {
  name: "",
  title: "",
  greeting: "",
  colour: "#2563eb",
  language: "auto",
  examples: [],
  allowed_origins: [],
  daily_limit: 500,
  enabled: false,
  projects: [],
  tags: [],
  articles: [],
  exclusions: [],
};
function draft(row: Row) {
  return { ...row, allowed_origins: row.allowed_origins.join("\n") } as Row;
}
function Preview({ w, label, left }: { w: Row; label: string; left: boolean }) {
  const [sample, toggle] = useState(false);
  const id = resolveLanguage(w.language) === "id";
  const turn = {
    question:
      w.examples.find(Boolean) ||
      (id ? "Kapan kantor buka?" : "When is the office open?"),
    status: "answered",
    points: [
      {
        text: id
          ? "Kantor buka Senin sampai Jumat, pukul 09.00–17.00."
          : "The office is open Monday to Friday, from 9 am to 5 pm.",
        citations: [{ title: id ? "Panduan" : "Guide" }],
      },
    ],
  };
  return (
    <div className="wpreview">
      <div className="wflex">
        <strong>{t("Live preview")}</strong>
        <button type="button" onClick={() => toggle(!sample)}>
          {t(sample ? "Welcome" : "Sample answer")}
        </button>
      </div>
      <div inert style={brand(w.colour)}>
        <div className="widget">
          <Header config={w}>
            <Action icon="more" label="More" />
            <Action icon="close" label="Close" />
          </Header>
          <div className="wscroll">
            {sample ? (
              <>
                <Answer language={w.language} turn={turn} />
                <div className="wrow">
                  <Icon name="up" />
                  <Icon name="down" />
                </div>
              </>
            ) : (
              <Welcome config={w} />
            )}
          </div>
          <Compose language={w.language} />
        </div>
        <div className="wlaunch" style={{ marginLeft: left ? 0 : "auto" }}>
          <Icon name="Ask" />
          {label && <span>{label}</span>}
        </div>
      </div>
    </div>
  );
}
function Picker({
  title,
  rows,
  values,
  toggle,
  restricted,
}: {
  title: string;
  rows: Row[];
  values: string[];
  toggle: (slug: string) => void;
  restricted: Set<string>;
}) {
  const [query, search] = useState("");
  const matches = rows.filter(
    (a) =>
      !values.includes(a.slug) &&
      (a.title + " " + a.slug).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div className="wpicker">
      <h2>{title}</h2>
      <div className="wflex">
        {values.map((slug) => {
          const a = rows.find((r) => r.slug === slug);
          return (
            <button
              type="button"
              className={a && restricted.has(a.project) ? "danger" : ""}
              key={slug}
              onClick={() => toggle(slug)}
            >
              {a?.title || slug}
              <Icon name="close" />
            </button>
          );
        })}
      </div>
      <input
        type="search"
        aria-label={title}
        placeholder={t("Search articles")}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="wresults">
        {matches.slice(0, query ? undefined : 3).map((a) => (
          <button key={a.slug} type="button" onClick={() => toggle(a.slug)}>
            <Icon name="plus" />
            {a.title} · {a.projectName}
            {restricted.has(a.project) && (
              <span className="wchip">{t("restricted")}</span>
            )}
          </button>
        ))}
        {query && !matches.length && t("No results")}
      </div>
    </div>
  );
}
const tabs = ["Look", "Articles", "Sharing"];
export function Widgets({
  api,
  rows,
  projects,
  articles,
  tags,
}: {
  api: Api;
  rows: Row[];
  projects: Row[];
  articles: Row[];
  tags: string[];
}) {
  const [saved, select] = useState<Row>(),
    [w, set] = useState<Row>({}),
    [tab, show] = useState(0),
    [label, setLabel] = useState(""),
    [left, position] = useState(false);
  const [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [ack, agree] = useState(false);
  const preview = useCheck(api, "preview", scope(w));
  const dirty = !!saved && JSON.stringify(w) !== JSON.stringify(draft(saved));
  useEffect(() => {
    if (!dirty) return;
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  function edit(row: Row) {
    select(row);
    set(draft(row));
    agree(false);
    fail("");
  }
  if (!saved)
    return (
      <>
        <div className="heading">
          <h1>{t("Widgets")}</h1>
          <button className="primary" onClick={() => edit(blank)}>
            {t("New widget")}
          </button>
        </div>
        {!rows.length && (
          <section className="wempty">
            <Icon name="Ask" />
            <p>
              {t(
                "Share selected articles through a public chat link or website bubble.",
              )}
            </p>
          </section>
        )}
        {rows.map((row) => (
          <Card key={row.id} api={api} w={row} edit={() => edit(row)} />
        ))}
      </>
    );
  const restricted = new Set<string>(
    projects.filter((p) => p.visibility === "restricted").map((p) => p.slug),
  );
  const published = articles.filter((a) => a.status === "published");
  const selected = Object.values(scope(w)).some((values) => values.length);
  const sensitive =
    w.projects.some((p: string) => restricted.has(p)) ||
    preview?.some((a) => a.visibility === "restricted") ||
    published.some(
      (a) => w.articles.includes(a.slug) && restricted.has(a.project),
    );
  const change = (key: string, value: unknown) => set({ ...w, [key]: value });
  function toggle(key: string, value: string) {
    agree(false);
    change(
      key,
      w[key].includes(value)
        ? w[key].filter((v: string) => v !== value)
        : [...w[key], value],
    );
  }
  const allowed_origins = w.allowed_origins
    .split("\n")
    .map((s: string) => s.trim())
    .filter(Boolean);
  const valid = allowed_origins.every((origin: string) =>
    /^https:\/\/[^/?#\s@]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(
      origin,
    ),
  );
  const hint = t(
    "Enter only the site address, for example https://example.org",
  );
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const invalid = e.currentTarget.querySelector<HTMLInputElement>(
      "[role=tabpanel] :invalid",
    );
    if (invalid) {
      show(
        Number(invalid.closest("[role=tabpanel]")?.getAttribute("data-tab")),
      );
      requestAnimationFrame(() => {
        invalid.focus();
        invalid.reportValidity();
      });
      return;
    }
    wait(true);
    fail("");
    try {
      const { name, title, greeting, colour, language, enabled } = w;
      const result = await api(w.id ? `widgets/${w.id}/update` : "widgets", {
        name,
        title,
        greeting,
        colour,
        language,
        enabled,
        examples: w.examples.map((q: string) => q.trim()).filter(Boolean),
        allowed_origins,
        ...scope(w),
        daily_limit: Number(w.daily_limit),
        acknowledged_public: ack,
      });
      edit(result);
      if (!w.id) {
        show(2);
        requestAnimationFrame(() =>
          document
            .getElementById("widget-links")
            ?.scrollIntoView({ block: "center" }),
        );
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : t("error"));
    } finally {
      wait(false);
    }
  }
  const attr = (s: string) =>
    s
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const code = `<script src="${location.origin}/widget.js" data-widget="${attr(w.public_id || "")}" data-colour="${attr(w.colour)}" data-language="${attr(w.language)}" data-position="${left ? "left" : "right"}"${label ? ` data-label="${attr(label)}"` : ""} async></script>`;
  const panel = (i: number) => ({
    role: "tabpanel",
    id: "panel" + i,
    "aria-labelledby": "tab" + i,
    "data-tab": i,
    hidden: tab !== i,
  });
  return (
    <>
      <a href="/?page=widgets">
        <Icon name="back" /> {t("Back to widgets")}
      </a>
      <h1>{saved.name || t("New widget")}</h1>
      <form className="widget-edit" noValidate onSubmit={save}>
        <fieldset disabled={busy}>
          <div role="tablist" className="wflex">
            {tabs.map((name, i) => (
              <button
                type="button"
                role="tab"
                id={"tab" + i}
                aria-controls={"panel" + i}
                aria-selected={tab === i}
                tabIndex={tab === i ? 0 : -1}
                key={name}
                onClick={() => show(i)}
                onKeyDown={(e) => {
                  const n = (
                    {
                      ArrowRight: (i + 1) % 3,
                      ArrowLeft: (i + 2) % 3,
                      Home: 0,
                      End: 2,
                    } as Record<string, number>
                  )[e.key];
                  if (n !== undefined) {
                    e.preventDefault();
                    show(n);
                    document.getElementById("tab" + n)?.focus();
                  }
                }}
              >
                {t(name)}
              </button>
            ))}
          </div>
          <div {...panel(0)}>
            <label>
              {t("Internal name")}
              <input
                required
                pattern=".*\S.*"
                maxLength={120}
                value={w.name}
                onChange={(e) => change("name", e.target.value)}
              />
            </label>
            <label>
              {t("Title")}
              <input
                required
                pattern=".*\S.*"
                maxLength={160}
                value={w.title}
                onChange={(e) => change("title", e.target.value)}
              />
            </label>
            <label>
              {t("Greeting")}
              <textarea
                maxLength={2000}
                value={w.greeting}
                onChange={(e) => change("greeting", e.target.value)}
              />
            </label>
            <div className="wflex">
              <div>
                {t("Colour")}
                <div className="wflex">
                  <input
                    aria-label={t("Colour")}
                    type="color"
                    value={
                      /^#[\da-f]{6}$/i.test(w.colour) ? w.colour : "#2563eb"
                    }
                    onChange={(e) => change("colour", e.target.value)}
                  />
                  <input
                    aria-label="Hex"
                    required
                    pattern="#[a-fA-F0-9]{6}"
                    maxLength={7}
                    value={w.colour}
                    onChange={(e) => change("colour", e.target.value)}
                  />
                </div>
              </div>
              <label>
                {t("Language")}
                <select
                  value={w.language}
                  onChange={(e) => change("language", e.target.value)}
                >
                  <option value="auto">{t("Automatic")}</option>
                  <option value="en">English</option>
                  <option value="id">Bahasa Indonesia</option>
                </select>
              </label>
            </div>
            <div className="wexamples">
              <h2>{t("Example questions")}</h2>
              {[0, 1, 2, 3].map((i) => {
                const text = t("Example question") + " " + (i + 1);
                return (
                  <input
                    key={i}
                    aria-label={text}
                    placeholder={text}
                    maxLength={1000}
                    value={w.examples[i] || ""}
                    onChange={(e) => {
                      const q = Array.from(
                        { length: 4 },
                        (_, j) => w.examples[j] || "",
                      );
                      q[i] = e.target.value;
                      change("examples", q);
                    }}
                  />
                );
              })}
            </div>
          </div>
          <div {...panel(1)}>
            <p>
              {t(
                "Tags include only public projects unless you also select the project. Exclusions always win. New matching articles join automatically.",
              )}
            </p>
            <div>
              <h2>{t("Projects")}</h2>
              {projects.map((p) => {
                const checked = w.projects.includes(p.slug);
                return (
                  <label
                    className={
                      "wproject " +
                      (checked && restricted.has(p.slug) ? "danger" : "")
                    }
                    key={p.slug}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle("projects", p.slug)}
                    />
                    {p.name}
                    <span className="wchip">{t(p.visibility)}</span>
                  </label>
                );
              })}
            </div>
            <div>
              <h2>{t("Tags")}</h2>
              <div className="wflex">
                {[...new Set([...tags, ...w.tags])].map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={w.tags.includes(tag)}
                    onClick={() => toggle("tags", tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
            {["articles", "exclusions"].map((key) => (
              <Picker
                key={key}
                title={t(
                  key === "articles"
                    ? "Add single articles"
                    : "Exclude articles",
                )}
                rows={published.map((a) => ({
                  ...a,
                  projectName:
                    projects.find((p) => p.slug === a.project)?.name ||
                    a.project,
                }))}
                restricted={restricted}
                values={w[key]}
                toggle={(slug) => toggle(key, slug)}
              />
            ))}
            <div role="status">
              {preview ? (
                <>
                  <strong>
                    {preview.length === 1
                      ? t("This widget can answer from 1 article")
                      : t("This widget can answer from N articles").replace(
                          "N",
                          String(preview.length),
                        )}
                  </strong>
                  <div className="wresults">
                    {preview.map((a) => (
                      <div
                        key={a.slug}
                        className={
                          a.visibility === "restricted" ? "danger" : ""
                        }
                      >
                        {a.title} ·{" "}
                        {projects.find((p) => p.slug === a.project)?.name ||
                          a.project}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                t(
                  preview === null
                    ? "Could not check widget visibility"
                    : "Loading",
                )
              )}
            </div>
          </div>
          <div {...panel(2)}>
            <div id="widget-links">
              {w.id ? (
                <>
                  <div className="wflex">
                    <Links w={w} />
                  </div>
                  <p>
                    {location.origin}/w/{w.public_id}
                  </p>
                  <div className="wflex">
                    <strong>{t("Embed code")}</strong>
                    <Copy text={code} />
                  </div>
                  <code>{code}</code>
                </>
              ) : (
                t("The link appears after saving.")
              )}
            </div>
            <div>
              <div className="wflex">
                <label>
                  {t("Position")}
                  <select
                    value={left ? "left" : "right"}
                    onChange={(e) => position(e.target.value === "left")}
                  >
                    <option value="right">{t("Right")}</option>
                    <option value="left">{t("Left")}</option>
                  </select>
                </label>
                <label>
                  {t("Button label")}
                  <input
                    maxLength={40}
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </label>
              </div>
              <small>
                {t(
                  "Position and label only change the code and preview. They are not saved.",
                )}
              </small>
            </div>
            <label>
              <input
                type="checkbox"
                aria-label={t("Enabled")}
                checked={w.enabled}
                onChange={(e) => change("enabled", e.target.checked)}
              />
              {t("Enabled")} · {t(w.enabled ? "On" : "Off")}
            </label>
            <p className="notice">
              {t(
                "Anyone on the internet can read the selected articles in full, including pictures.",
              )}
            </p>
            {sensitive && (
              <strong className="danger">
                {t("Restricted content will become public.")}
              </strong>
            )}
            {w.enabled && selected && (
              <label>
                <input
                  type="checkbox"
                  required
                  checked={ack}
                  onChange={(e) => agree(e.target.checked)}
                />
                {t("I agree to make these articles public")}
              </label>
            )}
            <label>
              {t("Allowed websites (one per line)")}
              <textarea
                value={w.allowed_origins}
                ref={(el) => {
                  el?.setCustomValidity(valid ? "" : hint);
                }}
                onChange={(e) => change("allowed_origins", e.target.value)}
              />
              <small>{hint}</small>
              {!allowed_origins.length && (
                <strong>{t("Add a website to activate the bubble.")}</strong>
              )}
            </label>
            <label>
              {t("Daily limit")}
              <input
                type="number"
                required
                min={1}
                value={w.daily_limit}
                onChange={(e) => change("daily_limit", e.target.value)}
              />
            </label>
          </div>
        </fieldset>
        <Preview w={w} label={label} left={left} />
        <div className="wsave wflex">
          {error && <span role="alert">{error}</span>}
          {dirty && <small>{t("Unsaved changes")}</small>}
          <button
            className="primary"
            disabled={busy || !!(w.enabled && selected && !preview)}
          >
            {t("Save")}
          </button>
          {w.id && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (!confirm(t("Delete this widget and all visitor chats?")))
                  return;
                try {
                  await api(`widgets/${w.id}/delete`, {});
                  select(undefined);
                  setTimeout(() => (location.href = "/?page=widgets"), 0);
                } catch {
                  fail(t("error"));
                }
              }}
            >
              {t("Delete")}
            </button>
          )}
        </div>
      </form>
    </>
  );
}
