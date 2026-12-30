import React, { useState, useEffect, useRef } from "react";
import {
  articleIssues,
  type ArticleIssue,
} from "../src/core/article-checks.js";
import { pictureIssues } from "../src/core/pictures.js";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Reports } from "./reports.js";
import { Activity } from "./activity.js";
import { Widgets, WidgetNotice, Sources, useWidgetNotice } from "./widgets.js";
import { Statistics } from "./statistics.js";
import { Chat, Questions, date, day, Progress, readEvents } from "./chat.js";
import { Diff, History, Recent, comparison, versionPage } from "./changes.js";
import "@fontsource-variable/instrument-sans";
import { Menu } from "./menu.js";
import { Sidebar, Switch, Brand, SourceLink } from "./sidebar.js";
import { Icon } from "./icons.js";
import { Render, tree, highlight } from "./shared.js";
import { lang, t } from "./lang.js";
import "./style.css";
import { brokenImages } from "./paste.js";
type Row = Record<string, any>;
const params = new URLSearchParams(location.search),
  page = params.get("page"),
  slug = location.pathname.split("/")[2],
  query = params.get("q"),
  project = params.get("project"),
  tag = params.get("tag");
document.documentElement.lang = lang;
const favicon = document.createElement("link"),
  css = getComputedStyle(document.documentElement);
favicon.rel = "icon";
favicon.href =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="${css.getPropertyValue("--logo")}"/><path stroke="${css.getPropertyValue("--white")}" stroke-width="2" d="M6 7h12M6 17h8"/><path stroke="${css.getPropertyValue("--citron")}" stroke-width="3" d="M5 12h14"/></svg>`,
  );
document.head.append(favicon);
async function api(path: string, data?: unknown) {
  const r = await fetch(
    "/api/" + path,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: {
            "Content-Type":
              data instanceof File
                ? "application/octet-stream"
                : "application/json",
          },
          body: data instanceof File ? data : JSON.stringify(data),
        },
  );
  const x = await r.json().catch(() => null);
  if (!r.ok)
    throw Object.assign(Error(t(x?.error || x?.message || r.statusText)), {
      status: r.status,
    });
  return x;
}
const post = (action: string, x: Row) => api("web/" + action, x);
const projectNames = new Map<string, string>();
const meta = (d: Row, article = false) => (
  <small className="meta">
    {article && d.version > 1 && (
      <a className="changeLink" href={comparison(d.version)}>
        {t("What changed")}
      </a>
    )}
    {query && d.project && (
      <span>
        {t("Project")}: {projectNames.get(d.project) || d.project}
      </span>
    )}
    {d.owner && (
      <span>
        <Icon name="person" /> {d.owner}
      </span>
    )}
    {d.effective_date && (
      <span>
        <Icon name="date" /> {day(d.effective_date)}
      </span>
    )}
    {d.tags?.map((x: string) => (
      <span key={x} className="chip">
        {x}
      </span>
    ))}
  </small>
);
function matches(value: string) {
  const terms = query?.match(/[\p{L}\p{N}]+/gu);
  return terms
    ? value
        .split(new RegExp("(" + terms.join("|") + ")", "igu"))
        .map((v, i) => (i % 2 ? <mark key={i}>{v}</mark> : v))
    : value;
}
function Form({
  fields,
  submit,
  action,
}: {
  fields: Record<string, string | string[]>;
  submit: string;
  action: (x: Row) => Promise<unknown>;
}) {
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          await action(Object.fromEntries(new FormData(f)));
          f.reset();
        } catch (err) {
          alert(err);
        }
      }}
    >
      {Object.entries(fields).map(([k, v]) => (
        <label key={k}>
          {t(
            k === "currentPassword"
              ? "Current password"
              : k === "newPassword"
                ? "New password"
                : k[0].toUpperCase() + k.slice(1),
          )}
          {typeof v === "string" ? (
            <input
              required
              name={k}
              type={v}
              minLength={v === "password" ? 8 : 1}
            />
          ) : (
            <select name={k}>
              {v.map((o) => (
                <option key={o} value={o}>
                  {t(o)}
                </option>
              ))}
            </select>
          )}
        </label>
      ))}
      <button className="primary">{t(submit)}</button>
    </form>
  );
}
function Admin({ projects, admin }: { projects: Row[]; admin: Row }) {
  const [key, set] = useState("");
  const run = async (op: string, x: Row) => {
    const result = await post(op, x);
    if (result.key) set(result.key);
    else location.reload();
  };
  return (
    <>
      <h1>{t("Users & projects")}</h1>
      <details className="create">
        <summary>{t("New user")}</summary>
        <Form
          fields={{
            name: "text",
            email: "email",
            role: ["viewer", "editor", "admin"],
            password: "password",
          }}
          submit="Create"
          action={async (x) =>
            run("password", { id: await post("user", x), password: x.password })
          }
        />
      </details>
      <div className="user columns">
        {["Name", "Email", "Role", "Status"].map((x) => (
          <span key={x}>{t(x)}</span>
        ))}
      </div>
      {admin.users.map((u: Row) => (
        <details key={u.id}>
          <summary className="user">
            <strong>{u.name}</strong> <span>{u.email}</span>{" "}
            <span>{t(u.role)}</span>
            <span className="chip">{t(u.active ? "Active" : "Inactive")}</span>
          </summary>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              try {
                await api(`users/${u.id}/update`, {
                  role: data.get("role"),
                  active: data.has("active"),
                });
                location.reload();
              } catch (err) {
                alert(err);
              }
            }}
          >
            <select aria-label={t("Role")} name="role" defaultValue={u.role}>
              {["admin", "editor", "viewer"].map((r) => (
                <option key={r} value={r}>
                  {t(r)}
                </option>
              ))}
            </select>
            <label>
              <input
                name="active"
                type="checkbox"
                defaultChecked={!!u.active}
              />
              {t("Active")}
            </label>
            <button>{t("Save")}</button>
          </form>
          <Form
            fields={{ password: "password" }}
            submit="Reset"
            action={(x) => run("password", { id: u.id, ...x })}
          />
          <h3>{t("API keys")}</h3>
          <Form
            fields={{ name: "text" }}
            submit="Create"
            action={(x) => run("key", { id: u.id, ...x })}
          />
          {admin.keys
            .filter((k: Row) => k.user_id === u.id && !k.revoked_at)
            .map((k: Row) => (
              <p key={k.id}>
                {k.name} {k.prefix}{" "}
                <button onClick={() => run("revoke", k)}> {t("Revoke")}</button>
              </p>
            ))}
          <h3>{t("Members")}</h3>
          {projects.map((p) => {
            const yes = admin.members.some(
              (m: Row) => m.user_id === u.id && m.project_id === p.id,
            );
            return (
              <p key={p.id}>
                {p.name}{" "}
                <button
                  onClick={() =>
                    run(yes ? "remove" : "member", { id: u.id, slug: p.slug })
                  }
                >
                  {t(yes ? "Remove" : "Add")}
                </button>
              </p>
            );
          })}
        </details>
      ))}
      {key && (
        <dialog open>
          <code>{key}</code>
          <button onClick={() => location.reload()}>OK</button>
        </dialog>
      )}
      <h2>{t("Projects")}</h2>
      <details className="create">
        <summary>{t("New project")}</summary>
        <Form
          fields={{
            name: "text",
            slug: "text",
            visibility: ["public", "restricted"],
          }}
          submit="Create"
          action={(x) => run("project", x)}
        />
      </details>
      {projects.map((p) => (
        <div key={p.id} className="heading hit">
          <strong>{p.name}</strong>
          <span className="chip">{t(p.visibility || "")}</span>
        </div>
      ))}
    </>
  );
}
const articleIssueLimit = 5;
const issueText = (key: string, value: string) =>
  t(key).replace("{n}", () =>
    key.startsWith("{n}") && value === "The introduction" ? t(value) : value,
  );
const extraArticleIssues = (count: number) =>
  issueText(
    count === 1
      ? "{n} more writing suggestion"
      : "{n} more writing suggestions",
    String(count),
  );
function WritingSuggestions({ issues }: { issues: ArticleIssue[] }) {
  if (!issues.length) return null;
  return (
    <>
      <h3>{t("Writing suggestions")}</h3>
      <ul className="finish-reminders">
        {issues.slice(0, articleIssueLimit).map(({ key, value }, i) => (
          <li className="finish-reminder" key={i}>
            {issueText(key, value)}
          </li>
        ))}
        {issues.length > articleIssueLimit && (
          <li className="finish-reminder">
            {extraArticleIssues(issues.length - articleIssueLimit)}
          </li>
        )}
      </ul>
    </>
  );
}
function Editor({ doc, projects }: { doc?: Row; projects: Row[] }) {
  const [d, set] = useState<Row>(
      doc
        ? { ...doc, tags: doc.tags.join(", ") }
        : { project: projects[0]?.slug, tags: "" },
    ),
    [expanded, expand] = useState(false),
    [empty, setEmpty] = useState(!doc),
    [conflict, setConflict] = useState(false),
    dialog = useRef<HTMLDialogElement>(null),
    finish = useRef<HTMLButtonElement>(null),
    fillingDetails = useRef(false),
    [issues, setIssues] = useState<ReturnType<typeof pictureIssues>>([]),
    [writing, setWriting] = useState<ArticleIssue[]>([]),
    pdf = useRef<HTMLInputElement>(null),
    image = useRef<HTMLInputElement>(null),
    [raw, toggle] = useState(false),
    [warning, warn] = useState(""),
    [importError, setImportError] = useState(""),
    [saveError, setSaveError] = useState(""),
    [saving, setSaving] = useState(false),
    [uploads, setUploads] = useState(0),
    [imageError, setImageError] = useState(false),
    [invalid, setInvalid] = useState<"title" | "content">(),
    [current, show] = useState<Row>(),
    [ready, start] = useState(false);
  const dirty = useRef(false),
    root = useRef<HTMLDivElement>(null),
    get = useRef<() => string>(() => ""),
    body = useRef<string>(doc?.body_md || ""),
    proj = useRef(d.project);
  const [review, setReview] = useState<Row>(),
    [stage, setStage] = useState(""),
    controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(
    () => () => {
      if (review) URL.revokeObjectURL(review.url);
    },
    [review],
  );
  async function importPDF(file: File) {
    window.scrollTo(0, 0);
    if (file.size > 10485760)
      return setImportError(t("Choose a PDF up to 10 MB."));
    if (
      (d.title ||
        d.effective_date ||
        (raw ? body.current : get.current()).trim()) &&
      !confirm(t("Replace the title, effective date and body?"))
    )
      return;
    const ctrl = new AbortController();
    controller.current = ctrl;
    setImportError("");
    setStage(t("converting"));
    try {
      const res = await fetch("/api/import/" + d.project, {
        method: "POST",
        body: file,
        signal: ctrl.signal,
      });
      if (res.status === 503)
        return setImportError(t("PDF import is not configured."));
      if (res.status === 429)
        return setImportError(t("Import busy. Try again shortly."));
      if (!res.ok) throw Error();
      const data = await readEvents(res, setStage);
      ctrl.signal.throwIfAborted();
      if (data.error) throw Error();
      const url = URL.createObjectURL(
        file.slice(0, file.size, "application/pdf"),
      );
      body.current = data.body_md;
      setEmpty(!body.current.trim());
      get.current = () => body.current;
      start(false);
      toggle(false);
      set((prev) => ({
        ...prev,
        title: data.title,
        effective_date: data.effective_date || "",
      }));
      setInvalid(undefined);
      setSaveError("");
      warn("");
      setReview({ url, checked: data.checked, issues: data.issues });
      dirty.current = true;
    } catch {
      if (!ctrl.signal.aborted)
        setImportError(t("PDF import failed. Check the file and try again."));
    } finally {
      controller.current = null;
      setStage("");
    }
  }
  async function upload(file: File) {
    warn("");
    try {
      return (await api("uploads/" + proj.current, file)).url;
    } catch (e) {
      warn(t("Could not upload the image. Try again."));
      throw e;
    }
  }
  useEffect(() => {
    function leave(e: BeforeUnloadEvent) {
      if (dirty.current) e.preventDefault();
    }
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  useEffect(() => {
    if (raw) return;
    let destroy = () => {},
      dead = false;
    start(false);
    import("./rich.js")
      .then(async ({ rich }) => {
        if (dead) return;
        const editor = await rich(
          root.current!,
          body.current,
          upload,
          () => {
            dirty.current = true;
            if (!dead && !doc) setEmpty(!get.current().trim());
            if (!dead)
              setInvalid((prev) =>
                prev === "content" && !brokenImages(get.current(), doc?.body_md)
                  ? undefined
                  : prev,
              );
          },
          (delta) => {
            if (!dead) setUploads((n) => n + delta);
          },
        );
        destroy = () => void editor.destroy();
        if (dead) return destroy();
        const original = body.current,
          initial = editor.getMarkdown();
        root.current!.dataset.normalized = String(initial !== original);
        if (tree(initial) !== tree(original)) {
          warn(t("Use Markdown to preserve formatting"));
          toggle(true);
          return;
        }
        get.current = () => {
          const md = editor.getMarkdown();
          return md === initial ? original : md;
        };
        start(true);
      })
      .catch((e) => {
        if (dead) return;
        warn(String(e));
        toggle(true);
      });
    return () => {
      dead = true;
      destroy();
    };
  }, [raw, review]);
  useEffect(() => {
    const content = root.current?.querySelector<HTMLElement>(".ProseMirror");
    if (invalid === "content") {
      content?.setAttribute("aria-invalid", "true");
      content?.setAttribute("aria-describedby", "save-error");
    } else {
      content?.removeAttribute("aria-invalid");
      content?.removeAttribute("aria-describedby");
    }
  }, [invalid, ready]);
  function focusBody() {
    document
      .querySelector<HTMLElement>(".writing .ProseMirror, #article-content")
      ?.focus();
  }
  // Moves the caret too: the editor scrolls back to it after gaining focus.
  function showInEditor(find: () => Element | null | undefined) {
    focusBody();
    requestAnimationFrame(() => {
      const target = find();
      const block = target?.closest(".ProseMirror > *");
      if (!target || !block) return;
      if (target === block) getSelection()?.collapse(block, 0);
      else {
        const range = document.createRange();
        range.setStartBefore(block);
        getSelection()?.collapse(range.startContainer, range.startOffset);
      }
      target.scrollIntoView({ block: "center" });
    });
  }
  async function save(publish?: boolean) {
    const data = {
      slug:
        d.slug ||
        d.title
          ?.toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, ""),
      project: d.project,
      title: d.title,
      tags:
        doc && d.tags === doc.tags.join(", ")
          ? doc.tags
          : d.tags
              .split(",")
              .map((s: string) => s.trim())
              .filter(Boolean),
      owner: d.owner || undefined,
      effective_date: d.effective_date || undefined,
      body_md: raw ? body.current : get.current(),
    };
    setConflict(false);
    setSaveError("");
    if (!data.title?.trim()) {
      setInvalid("title");
      document.getElementById("article-title")?.focus();
      return;
    }
    const broken = brokenImages(data.body_md, doc?.body_md);
    setImageError(broken);
    if (!data.body_md.trim() || broken) {
      setInvalid("content");
      focusBody();
      return;
    }
    setInvalid(undefined);
    if (publish === undefined) {
      setIssues(pictureIssues(data.body_md));
      setWriting(articleIssues(data.body_md));
      dialog.current?.showModal();
      // Not the note field: that would open the phone keyboard over the buttons.
      document.getElementById("finish-title")?.focus();
      return;
    }
    setSaving(true);
    try {
      if (
        doc &&
        !d.note &&
        data.title === doc.title &&
        data.body_md === doc.body_md &&
        data.tags === doc.tags &&
        data.owner == doc.owner &&
        data.effective_date == doc.effective_date
      ) {
        dirty.current = false;
        location.href = "/a/" + doc.slug;
        return;
      }
      const note = d.note || "",
        p = doc
          ? await post("edit", { doc: data, note, id: d.version })
          : await api("proposals", { ...data, note });
      if (publish) await post("publish", p);
      dirty.current = false;
      location.href = publish ? "/a/" + data.slug : "/?page=review";
    } catch (e: any) {
      setSaving(false);
      setSaveError(
        t(
          e.status === 409
            ? doc
              ? "This article has changed. Compare your edits with the current version below."
              : "An article already uses this address. Try a different title."
            : e.status === 400
              ? "Check the title, tags and article content, then try again."
              : "Could not save the article. Try again.",
        ),
      );
      if (e.status === 409 && doc) {
        setConflict(true);
        dialog.current?.close();
        window.scrollTo(0, 0);
        show(await api("articles/" + data.slug).catch(() => undefined));
      }
    }
  }
  const error =
    invalid === "title"
      ? t("Enter a title.")
      : invalid === "content"
        ? imageError
          ? t(
              "Some pasted images are missing. Replace them with a screenshot or delete the message.",
            )
          : t("Write some content for the article.")
        : conflict
          ? saveError
          : "";
  const alert = error && (
    <div role="alert" id="save-error">
      {error}
    </div>
  );
  const busy = !!uploads || !!stage || saving || (!ready && !raw);
  const widgetNotice = useWidgetNotice(api, d);
  const project = projects.find((p) => p.slug === d.project);
  const access = t(
    project?.visibility === "public"
      ? "Everyone who can sign in can read it."
      : "Only members of this project and admins can read it.",
  );
  const missingDate = !d.effective_date;
  const missingOwner = !d.owner?.trim();
  const details = [
    d.effective_date && day(d.effective_date),
    d.owner,
    ...d.tags
      .split(",")
      .map((tag: string) => tag.trim())
      .filter(Boolean)
      .map((tag: string) => "#" + tag),
  ].filter(Boolean);
  const summary = [
    project?.name || d.project,
    details.join(" · ") || t("Add details"),
  ].join(" · ");
  const field = (key: string, label: string, hint?: string) => (
    <div>
      <label htmlFor={key}>{label}</label>
      <input
        id={key}
        type={key === "effective_date" ? "date" : "text"}
        aria-describedby={hint ? key + "-hint" : undefined}
        value={d[key] || ""}
        onChange={(e) => set({ ...d, [key]: e.target.value })}
      />
      {hint && <small id={key + "-hint"}>{hint}</small>}
    </div>
  );
  return (
    <div
      className="article-editor"
      onChange={(e) => {
        if ((e.target as HTMLInputElement).type !== "file")
          dirty.current = true;
      }}
    >
      <div className="editor-bar">
        <h1>{t(doc ? "Edit article" : "New article")}</h1>
        {!!uploads && <small role="status">{t("Uploading images…")}</small>}
        <Menu>
          <button
            role="menuitem"
            disabled={busy}
            onClick={() => image.current?.click()}
          >
            {t("Add image")}
          </button>
          {!doc && (
            <button
              role="menuitem"
              disabled={busy || !d.project}
              aria-describedby="pdf-hint"
              onClick={() => pdf.current?.click()}
            >
              {t("Import PDF")}
            </button>
          )}
          <button
            role="menuitem"
            disabled={busy}
            onClick={() => {
              if (!raw) body.current = get.current();
              start(false);
              toggle(!raw);
            }}
          >
            {t(raw ? "Back to normal editor" : "Edit as Markdown")}
          </button>
        </Menu>
        <button
          className="primary"
          ref={finish}
          disabled={busy}
          onClick={() => save()}
        >
          {t("Finish")}
        </button>
      </div>
      {conflict && alert}
      {!doc && (
        <section>
          {stage ? (
            <div className="tools">
              <Progress step={stage} />
              <button onClick={() => controller.current?.abort()}>
                {t("Stop")}
              </button>
            </div>
          ) : (
            <>
              {review && (
                <div className="notice pdf-review">
                  <p>
                    {t(
                      "AI draft. Someone familiar with the process must compare it with the original.",
                    )}{" "}
                    <a
                      href={review.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t("Open original")}
                    </a>
                  </p>
                  {!review.checked ? (
                    <p role="alert">
                      {t(
                        "Automatic check did not complete. Check every step manually.",
                      )}
                    </p>
                  ) : !review.issues.length ? (
                    <p>
                      {t(
                        "No differences found. Manual review is still required.",
                      )}
                    </p>
                  ) : (
                    <details open>
                      <summary>
                        {t("Possible mistakes")} ({review.issues.length})
                      </summary>
                      <ol>
                        {review.issues.map((issue: Row, i: number) => (
                          <li key={i}>
                            {t("Page")} {issue.page}:{" "}
                            {issue.draft && <q>{issue.draft}</q>}{" "}
                            {issue.problem}
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </div>
              )}
              <input
                hidden
                ref={pdf}
                aria-label={t("Import PDF")}
                type="file"
                accept="application/pdf,.pdf"
                disabled={busy || !d.project}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void importPDF(file);
                }}
              />
            </>
          )}
          {importError && <p role="alert">{importError}</p>}
        </section>
      )}

      <div inert={!!stage} className="article-fields">
        <div>
          <textarea
            rows={1}
            aria-label={t("Title")}
            placeholder={t("Title")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                focusBody();
              }
            }}
            id="article-title"
            required
            aria-invalid={invalid === "title"}
            aria-describedby={invalid === "title" ? "save-error" : undefined}
            value={d.title || ""}
            onChange={(e) => {
              if (invalid === "title") setInvalid(undefined);
              set({ ...d, title: e.target.value.replace(/[\r\n]+/g, " ") });
            }}
          />
          {invalid === "title" && alert}
        </div>
        <button
          className="metadata"
          aria-label={`${t("Details")}: ${summary}`}
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <span>{summary}</span>
        </button>
        {widgetNotice}
        <div hidden={!expanded} className="properties">
          <div>
            <label htmlFor="article-project">{t("Project")}</label>
            <select
              id="article-project"
              aria-describedby="project-hint"
              disabled={!!uploads || !!doc}
              value={d.project}
              onChange={(e) => {
                proj.current = e.target.value;
                set({ ...d, project: e.target.value });
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
            <small id="project-hint">
              {doc ? t("The project can't be changed.") : access}
            </small>
          </div>
          {field("effective_date", t("Effective date"))}
          {field(
            "owner",
            t("Owner"),
            t("Team or person responsible for this article"),
          )}
          {field(
            "tags",
            t("Tags"),
            t("Separate with commas, e.g. sampling, costing"),
          )}
        </div>
        <div>
          <span hidden id="content-label">
            {t("Content")}
          </span>
          <div
            className="writing"
            onInput={() => {
              if (invalid === "content" && !imageError) setInvalid(undefined);
            }}
          >
            <input
              hidden
              ref={image}
              aria-label={t("Add image")}
              disabled={busy}
              type="file"
              accept="image/*"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                e.target.value = "";
                if (!raw) {
                  // Same path as a pasted screenshot: inserts at the cursor.
                  const clipboardData = new DataTransfer();
                  clipboardData.items.add(file);
                  root.current?.querySelector(".ProseMirror")?.dispatchEvent(
                    new ClipboardEvent("paste", {
                      clipboardData,
                      cancelable: true,
                    }),
                  );
                  return;
                }
                setUploads((n) => n + 1);
                const url = await upload(file).catch(() => null);
                setUploads((n) => n - 1);
                if (!url) return;
                body.current += "\n\n![Image](" + url + ")\n";
                setEmpty(false);
                set((prev) => ({ ...prev }));
                dirty.current = true;
              }}
            />

            {warning && <p role="alert">{warning}</p>}
            {raw ? (
              <textarea
                id="article-content"
                aria-label={t("Content")}
                required
                aria-invalid={invalid === "content"}
                aria-describedby={
                  invalid === "content" ? "save-error" : undefined
                }
                value={body.current}
                onChange={(e) => {
                  body.current = e.target.value;
                  setEmpty(!body.current.trim());
                  if (
                    invalid === "content" &&
                    !brokenImages(body.current, doc?.body_md)
                  )
                    setInvalid(undefined);
                  set({ ...d });
                }}
              />
            ) : (
              <div key={review?.url} className="rich" ref={root} />
            )}
            {!doc && (
              <div className="starter" hidden={!!d.title || !empty || !!stage}>
                <button
                  disabled={busy || !d.project}
                  aria-describedby="pdf-hint"
                  onClick={() => pdf.current?.click()}
                >
                  {t("Start from a PDF")}
                </button>
                <small id="pdf-hint">
                  {t(
                    "AI turns it into a draft for you to check. The whole PDF is sent to the company's AI service (max 10 MB).",
                  )}
                </small>
              </div>
            )}
          </div>
          {invalid === "content" && alert}
        </div>
        <dialog
          ref={dialog}
          className="finish"
          aria-labelledby="finish-title"
          onCancel={(e) => {
            if (saving) e.preventDefault();
          }}
          onClose={() => {
            if (!fillingDetails.current) finish.current?.focus();
            fillingDetails.current = false;
          }}
        >
          {widgetNotice}
          <div className="finish-heading">
            <h2 id="finish-title" tabIndex={-1}>
              {t("Finish article")}
            </h2>
            <button
              type="button"
              aria-label={t("Close")}
              title={t("Close")}
              disabled={saving}
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" />
            </button>
          </div>
          <p>
            <strong>{project?.name || d.project}</strong> · {access}
          </p>
          {(issues.length > 0 ||
            writing.length > 0 ||
            missingDate ||
            missingOwner) && (
            <div className="finish-reminders">
              {issues.map(({ key, value, src }, i) => (
                <p className="finish-reminder" key={`picture-${i}`}>
                  <span>{t(key).replace("{n}", () => value)}</span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      fillingDetails.current = true;
                      dialog.current?.close();
                      showInEditor(() =>
                        src
                          ? root.current?.querySelector(`img[src="${src}"]`)
                          : null,
                      );
                    }}
                  >
                    {t(src ? "Show picture" : "Back to editor")}
                  </button>
                </p>
              ))}
              {writing
                .slice(0, articleIssueLimit)
                .map(({ key, value, heading }, i) => (
                  <p className="finish-reminder" key={`writing-${i}`}>
                    <span>{issueText(key, value)}</span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        fillingDetails.current = true;
                        dialog.current?.close();
                        showInEditor(() => {
                          if (raw || !heading) return null;
                          const target = root.current?.querySelectorAll(
                            ".ProseMirror > :is(h1, h2, h3, h4, h5, h6)",
                          )[heading.index];
                          return target?.textContent === heading.text
                            ? target
                            : null;
                        });
                      }}
                    >
                      {t("Back to editor")}
                    </button>
                  </p>
                ))}
              {writing.length > articleIssueLimit && (
                <p className="finish-reminder">
                  {extraArticleIssues(writing.length - articleIssueLimit)}
                </p>
              )}
              {(missingDate || missingOwner) && (
                <p className="finish-reminder">
                  <span>
                    {t(
                      missingDate && missingOwner
                        ? "Owner and effective date are empty."
                        : missingOwner
                          ? "Owner is empty."
                          : "Effective date is empty.",
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      fillingDetails.current = true;
                      dialog.current?.close();
                      flushSync(() => expand(true));
                      document
                        .getElementById(
                          missingDate ? "effective_date" : "owner",
                        )
                        ?.focus();
                    }}
                  >
                    {t("Fill in")}
                  </button>
                </p>
              )}
            </div>
          )}
          {field(
            "note",
            t("Note for reviewer (optional)"),
            t("What did you add or change?"),
          )}
          {!conflict && saveError && <p role="alert">{saveError}</p>}
          <div className="actions">
            {[true, false].map((publish) => {
              const hint = publish ? "publish-hint" : "review-hint";
              return (
                <div key={hint}>
                  <button
                    className={publish ? "primary" : ""}
                    aria-label={t(publish ? "Publish now" : "Send for review")}
                    aria-describedby={hint}
                    disabled={busy}
                    onClick={() => save(publish)}
                  >
                    {t(publish ? "Publish now" : "Send for review")}
                    <small id={hint}>
                      {t(
                        publish
                          ? "Readers with access can see it and ask about it right away."
                          : doc
                            ? "The current version stays live until someone approves your changes."
                            : "Not visible to staff until someone approves it.",
                      )}
                    </small>
                  </button>
                </div>
              );
            })}
          </div>
        </dialog>
        {current && (
          <>
            <h2>
              {t("Current version")} {current.version}
            </h2>
            <pre>{current.body_md}</pre>
          </>
        )}
      </div>
    </div>
  );
}
function historyReplace(hash: string) {
  window.history.replaceState(null, "", location.pathname);
  location.hash = hash;
}
function Article({
  d,
  history,
  role,
}: {
  d: Row;
  history: Row[];
  role: string;
}) {
  useEffect(() => {
    const article = document.querySelector("article")!;
    const headings = Array.from(article.querySelectorAll<HTMLElement>("[id]"));
    const links = document.querySelectorAll<HTMLAnchorElement>(".toc a");
    function track() {
      const current =
        headings.filter((h) => h.getBoundingClientRect().top <= 120).pop() ||
        headings[0];
      links.forEach((a) => {
        if (decodeURIComponent(a.hash.slice(1)) === current?.id)
          a.setAttribute("aria-current", "location");
        else a.removeAttribute("aria-current");
      });
    }
    track();
    window.addEventListener("scroll", track, { passive: true });
    const target =
      Array.from(article.querySelectorAll<HTMLElement>("[id]")).find(
        (el) => el.id === decodeURIComponent(location.hash.slice(1)),
      ) ?? null;
    const citation = JSON.parse(sessionStorage.getItem("citation") || "null");
    sessionStorage.removeItem("citation");
    const match =
      citation?.href === location.href
        ? highlight(article, target, citation.quote)
        : null;
    if (target) historyReplace(location.hash);
    requestAnimationFrame(() =>
      (match || target)?.scrollIntoView({ block: match ? "center" : "start" }),
    );
    return () => window.removeEventListener("scroll", track);
  }, []);
  const tocSections = (d.sections as Row[])
    .filter((s) => s.anchor)
    .map((section) => ({
      section,
      depth: section.heading_path.split(" > ").length,
    }));
  const minDepth = Math.min(...tocSections.map(({ depth }) => depth));
  return (
    <>
      <div className="heading breadcrumb">
        <a href={"/?project=" + encodeURIComponent(d.project)}>
          {projectNames.get(d.project) || d.project}
        </a>
        {role !== "viewer" && (
          <a className="button" href="?page=edit">
            {t("Edit")}
          </a>
        )}{" "}
        {role === "admin" && (
          <Menu>
            <button
              role="menuitem"
              className="archive"
              onClick={async () => {
                if (confirm(t("Archive") + "?")) {
                  await post("archive", { slug });
                  location.href = "/";
                }
              }}
            >
              {t("Archive")}
            </button>
          </Menu>
        )}
      </div>
      <h1 className="docTitle">{d.title}</h1>
      {meta(d, true)}
      {tocSections.length > 0 && (
        <details className="toc" open={innerWidth >= 1180}>
          <summary>{t("Contents")}</summary>
          {tocSections.map(({ section: s, depth }) => (
            <div key={s.anchor} data-depth={Math.min(depth - minDepth, 2)}>
              <a href={"#" + s.anchor}>{s.heading}</a>
              <button
                aria-label={t("Copy") + " " + s.heading}
                onClick={() =>
                  navigator.clipboard.writeText(
                    location.origin +
                      location.pathname +
                      "#" +
                      encodeURIComponent(s.anchor),
                  )
                }
              >
                <Icon name="copy" />
              </button>
            </div>
          ))}
        </details>
      )}
      <article>
        <Render body={d.body_md} />
      </article>
      <History history={history} d={d} role={role} api={api} />
    </>
  );
}
function browse(project: string | null, tag: string | null) {
  const filters = new URLSearchParams();
  if (project) filters.set("project", project);
  if (tag) filters.set("tag", tag);
  location.href = "/?" + (filters.size ? filters : "page=browse");
}
async function load() {
  const me = await api("me"),
    projects = await api("projects"),
    articles: Row[] = await api("articles"),
    tags: string[] = await api("tags");
  projects.forEach((p: Row) => projectNames.set(p.slug, p.name));
  let content;
  if (!slug && !page && !query && !project && !tag)
    content = (
      <Chat
        api={api}
        articles={articles}
        initial={
          params.has("chat")
            ? await api("chat/" + encodeURIComponent(params.get("chat")!))
            : []
        }
      />
    );
  else if (page === "changes")
    content = <Recent rows={await api("changes")} names={projectNames} />;
  else if (slug && (page === "compare" || page === "version"))
    content = await versionPage(api, slug, params, projectNames);
  else if (page === "widgets" && me.role === "admin")
    content = (
      <Widgets
        api={api}
        rows={await api("widgets")}
        projects={projects}
        articles={articles}
        tags={tags}
      />
    );
  else if (page === "activity" && me.role === "admin")
    content = <Activity api={api} users={(await api("admin")).users} />;
  else if (page === "statistics" && me.role === "admin")
    content = <Statistics api={api} />;
  else if (page === "reports" && me.role === "admin") {
    const id = params.get("id");
    content = (
      <Reports
        api={api}
        rows={id ? [] : await api("reports")}
        report={id ? await api("reports/" + encodeURIComponent(id)) : undefined}
      />
    );
  } else if (page === "questions")
    content = (
      <>
        {me.role === "admin" && <Sources api={api} />}
        <Questions
          rows={await api(
            "questions?source=" +
              encodeURIComponent(params.get("source") || "all"),
          )}
        />
      </>
    );
  else if (page === "admin")
    content = <Admin projects={projects} admin={await api("admin")} />;
  else if (page === "password")
    content = (
      <Form
        fields={{ currentPassword: "password", newPassword: "password" }}
        submit="Change password"
        action={async (x) => {
          await api("auth/change-password", {
            ...x,
            revokeOtherSessions: true,
          });
          location.href = "/";
        }}
      />
    );
  else if (page === "review") {
    const pending = await Promise.all(
      (await api("proposals"))
        .filter((p: Row) => p.status === "pending")
        .map(async (p: Row) => ({ ...p, ...(await api("proposals/" + p.id)) })),
    );
    content = (
      <>
        <h1>{t("Review")}</h1>
        {!pending.length && (
          <p>
            <span>{t("Nothing to review")}</span>.{" "}
            <a href="/?page=browse">{t("Browse articles")}</a>
          </p>
        )}
        {await Promise.all(
          pending.map(async (p) => {
            const old = p.article_id
              ? await api("articles/" + p.content.slug)
              : undefined;
            return (
              <section key={p.id}>
                <h2>{p.title}</h2>
                <small>
                  <span>
                    {t("Author")}: {p.author}
                  </span>
                  <span>
                    {t("Type")}: {t(p.api_key_id ? "AI key" : "Human")}
                  </span>
                  {p.note && (
                    <span>
                      {t("Note")}: {p.note}
                    </span>
                  )}
                </small>
                <WidgetNotice api={api} doc={p.content} />
                <Diff d={p.content} old={old} />
                <WritingSuggestions
                  issues={articleIssues(p.content.body_md, old?.body_md)}
                />
                {["Publish", "Reject"].map((op) => (
                  <button
                    key={op}
                    className={op === "Publish" ? "primary" : ""}
                    onClick={async () => {
                      try {
                        await post(op.toLowerCase(), { id: p.id });
                        location.reload();
                      } catch (e) {
                        alert(e);
                      }
                    }}
                  >
                    {t(op)}
                  </button>
                ))}
              </section>
            );
          }),
        )}
      </>
    );
  } else if (page === "edit")
    content = (
      <Editor
        projects={projects}
        doc={slug ? await api("articles/" + slug) : undefined}
      />
    );
  else if (slug)
    content = (
      <Article
        role={me.role}
        history={await api("articles/" + slug + "/revisions")}
        d={await api("articles/" + slug)}
      />
    );
  else {
    const hits: Row[] = query
      ? await api("search?query=" + encodeURIComponent(query))
      : articles.filter(
          (a) =>
            a.status === "published" &&
            (!project || project === a.project) &&
            (!tag || a.tags.includes(tag)),
        );
    content = (
      <>
        <div className="heading">
          <h1>{query || t("Articles")}</h1>
          {me.role !== "viewer" && (
            <a className="button primary" href="/?page=edit">
              <Icon name="plus" />
              {t("New article")}
            </a>
          )}
        </div>
        {!query && (!!projects.length || !!tags.length) && (
          <div className="article-filters">
            {!!projects.length && (
              <select
                aria-label={t("Project")}
                value={project || ""}
                onChange={(e) => browse(e.target.value, tag)}
              >
                <option value="">{t("All projects")}</option>
                {projects.map((p: Row) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {!!tags.length && (
              <select
                aria-label={t("Tags")}
                value={tag || ""}
                onChange={(e) => browse(project, e.target.value)}
              >
                <option value="">{t("All tags")}</option>
                {tags.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            )}
          </div>
        )}
        {!hits.length && (
          <p>
            {t("No results")}.{" "}
            <a href="/?page=browse">{t("Browse articles")}</a>
          </p>
        )}
        {!query && !!hits.length && (
          <div className="listing columns">
            {["Title", "Project", "Tags", "Owner", "Effective date"].map(
              (x) => (
                <span key={x}>{t(x)}</span>
              ),
            )}
          </div>
        )}
        {hits.map((a, i) =>
          !query ? (
            <a className="hit listing" key={i} href={"/a/" + a.slug}>
              <strong>{a.title}</strong>
              <span>{projectNames.get(a.project) || a.project}</span>
              <span className="chips">
                {a.tags?.map((x: string) => (
                  <span className="chip" key={x}>
                    {x}
                  </span>
                ))}
              </span>
              <span>{a.owner}</span>
              <span>{a.effective_date && day(a.effective_date)}</span>
            </a>
          ) : (
            <a className="hit" key={i} href={a.url || "/a/" + a.slug}>
              <strong>{matches(a.title)}</strong>
              {a.heading_path && <b>{matches(a.heading_path)}</b>}
              {a.snippet &&
                matches(a.snippet.replace(/!\[[^\]]*\]\([^)]+\)/g, ""))}
              {meta(a)}
            </a>
          ),
        )}
      </>
    );
  }
  return (
    <>
      <Sidebar
        reportCount={me.reportCount}
        name={me.name}
        api={api}
        projects={projects}
        role={me.role}
        current={
          slug ||
          project ||
          query ||
          tag ||
          page === "browse" ||
          page === "edit"
            ? "articles"
            : page || "ask"
        }
      >
        {page === "password" && <h1>{t("Change password")}</h1>}
        {content}
      </Sidebar>
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
root.render(
  <div className="panel skeleton">
    <main aria-busy="true">
      <span className="sr">{t("Loading")}</span>
    </main>
  </div>,
);
load()
  .then((x) => root.render(x))
  .catch((e) =>
    root.render(
      <main className="login">
        <h1>
          <Brand />
        </h1>
        {e.status === 401 ? (
          <Form
            fields={{ email: "email", password: "password" }}
            submit="Sign in"
            action={async (x) => {
              await api("auth/sign-in/email", x);
              location.reload();
            }}
          />
        ) : (
          <p role="alert">
            {e.message} <a href="/?page=browse">{t("Browse articles")}</a>
          </p>
        )}
        <Switch />
        <small style={{ display: "block", textAlign: "center" }}>
          <SourceLink />
        </small>
      </main>,
    ),
  );
