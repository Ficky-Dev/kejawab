import React, { useId, useState, useRef } from "react";
import { Composer, Previews, type Upload } from "./composer.js";
import { Icon } from "./icons.js";
import { ReportButton } from "./reports.js";
import { plain } from "./shared.js";
import { t, lang, statusName } from "./lang.js";
type Row = Record<string, any>;
type Api = (path: string, data?: unknown) => Promise<any>;
export const day = (s: string) =>
  new Date(s + "T00:00:00").toLocaleDateString(lang, { dateStyle: "medium" });
export const date = (s: string) =>
  new Date(s.replace(" ", "T") + "Z").toLocaleString(lang, {
    dateStyle: "medium",
    timeStyle: "short",
  });
function Feedback({ r, api }: { r: Row; api: Api }) {
  const [vote, set] = useState(r.feedback),
    [comment, write] = useState(r.comment || ""),
    [saved, mark] = useState(false),
    [copied, copy] = useState(false);
  async function copyAnswer() {
    const text = r.points.map((p: Row) =>
      [p.text, ...new Set(p.citations.map((c: Row) => c.title))].join("\n"),
    );
    if (r.reply) text.push(r.reply);
    else if (r.status !== "answered")
      text.push([t(r.status), r.missing].join(" "));
    try {
      await navigator.clipboard.writeText(text.join("\n\n"));
      copy(true);
      setTimeout(() => copy(false), 2000);
    } catch {
      alert(t("error"));
    }
  }
  async function send(feedback: string) {
    try {
      await api("feedback/" + r.id, { feedback, comment });
      set(feedback);
      mark(true);
    } catch {
      alert(t("error"));
    }
  }
  return (
    <div className="feedback">
      {["up", "down"].map((v) => (
        <button
          key={v}
          title={t(v)}
          aria-label={t(v)}
          aria-pressed={vote === v}
          onClick={() => send(v)}
        >
          <Icon name={v} />
        </button>
      ))}
      {(r.reply || !!r.points?.length) && (
        <button
          title={t("Copy answer")}
          aria-label={t("Copy answer")}
          onClick={copyAnswer}
        >
          <Icon name={copied ? "check" : "copy"} />
        </button>
      )}
      <ReportButton r={r} api={api} />
      <span className="sr" role="status">
        {copied ? t("Copied") : ""}
        {saved ? t("Saved") : ""}
      </span>
      {vote && (
        <>
          <input
            maxLength={1000}
            placeholder={t("Comment")}
            aria-label={t("Comment")}
            value={comment}
            onChange={(e) => {
              write(e.target.value);
              mark(false);
            }}
          />
          <button disabled={saved} onClick={() => send(vote)}>
            {t(saved ? "Saved" : "Save")}
          </button>
        </>
      )}
    </div>
  );
}
function Picture({ pic, title }: { pic: Row; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null),
    [failed, hide] = useState(false),
    [open, setOpen] = useState(false);
  if (failed) return null;
  const alt = pic.alt || `${t("Picture from")} ${title}`;
  return (
    <figure className="picture">
      <button
        type="button"
        aria-label={alt}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <img
          loading="lazy"
          src={pic.src}
          alt={alt}
          onError={() => hide(true)}
        />
      </button>
      {pic.caption && <figcaption>{pic.caption}</figcaption>}
      <dialog ref={dialog} aria-label={alt} onClose={() => setOpen(false)}>
        <button type="button" onClick={() => dialog.current?.close()}>
          {t("Close")}
        </button>
        {open && <img src={pic.src} alt={alt} />}
        {pic.caption && <p>{pic.caption}</p>}
        {pic.slug && (
          <a href={`/a/${pic.slug}#${pic.anchor}`}>{t("Open article")}</a>
        )}
      </dialog>
    </figure>
  );
}
export function Attachments({ ids = [] }: { ids?: string[] }) {
  return ids.length ? (
    <div className="attachments">
      {ids.map((id, i) => (
        <Picture
          key={id}
          pic={{
            src: "/api/chat-images/" + id,
            alt: t("Attached image") + " " + (i + 1),
          }}
          title=""
        />
      ))}
    </div>
  ) : null;
}
async function shrink(file: File) {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject()), "image/webp", 0.95),
  );
}
function source(c: Row) {
  return {
    href: c.url,
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (c.quote)
        sessionStorage.setItem(
          "citation",
          JSON.stringify({ href: e.currentTarget.href, quote: c.quote }),
        );
    },
  };
}
function link(c: Row) {
  return (
    <a {...source(c)}>
      <Icon name="file" />
      <span>
        {c.title}
        {c.heading && <span className="section"> / {c.heading}</span>}
      </span>
    </a>
  );
}
// Answers saved before headings were stored have an anchor only.
const heading = (c: Row) =>
  c.heading || t(c.anchor ? "Cited section" : "Introduction");
function Cite({ n, group }: { n: number; group: Row[] }) {
  const id = useId(),
    chip = useRef<HTMLButtonElement>(null),
    popover = useRef<HTMLDivElement>(null),
    placed = useRef(0),
    [open, setOpen] = useState(false),
    c = group[0]!,
    label = `${t("Source")} ${n}: ${c.title} / ${heading(c)}`;
  React.useEffect(() => {
    if (!open) return;
    const close = () => popover.current?.hidePopover(),
      // A scroll event may still be pending from before the popover opened.
      moved = () => {
        const { top } = chip.current!.getBoundingClientRect();
        if (Math.abs(top - placed.current) > 1) close();
      };
    // The page may have scrolled before this effect ran.
    moved();
    window.addEventListener("scroll", moved, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", moved);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  return (
    <>
      <button
        type="button"
        className="cite"
        ref={chip}
        aria-label={label}
        popoverTarget={id}
      >
        <span>{n}</span>
      </button>
      <div
        id={id}
        role="group"
        aria-label={label}
        className="quotes"
        popover="auto"
        ref={popover}
        onBlur={(e) => {
          const next = e.relatedTarget;
          if (
            next &&
            next !== chip.current &&
            !e.currentTarget.contains(next as Node)
          )
            e.currentTarget.hidePopover();
        }}
        onBeforeToggle={(e) => {
          if (e.newState !== "open") return;
          // Use the larger free space between the sticky header and composer.
          const rect = chip.current!.getBoundingClientRect(),
            edge = (name: string) =>
              document.querySelector(name)?.getBoundingClientRect(),
            style = e.currentTarget.style,
            top = Math.max(0, edge("header")?.bottom ?? 0) + 8,
            bottom = Math.min(innerHeight, edge(".composer")!.top) - 8,
            screen = document.documentElement.clientWidth,
            width = Math.min(360, screen - 32),
            below = bottom - rect.bottom,
            above = rect.top - top,
            down = below >= Math.min(240, above);
          placed.current = rect.top;
          style.width = width + "px";
          style.left =
            Math.max(16, Math.min(rect.left, screen - width - 16)) + "px";
          style.top = down ? rect.bottom + "px" : "auto";
          style.bottom = down
            ? "auto"
            : innerHeight - Math.min(rect.top, bottom) + "px";
          style.maxHeight =
            (down ? below : Math.min(above, bottom - top)) + "px";
        }}
        onToggle={(e) => setOpen(e.newState === "open")}
      >
        <strong>{c.title}</strong>
        <div className="section">{heading(c)}</div>
        {group.map((x, i) => (
          <React.Fragment key={i}>
            <blockquote>{plain(x.quote) || x.quote}</blockquote>
            <a {...source(x)}>{t("Open article")}</a>
          </React.Fragment>
        ))}
      </div>
    </>
  );
}
function Points({ points }: { points: Row[] }) {
  const all: Row[] = points.flatMap((p) => p.citations),
    first = (key: string, rows = all) =>
      rows.filter((c, i) => rows.findIndex((x) => x[key] === c[key]) === i),
    cited = first("url"),
    number = (c: Row) => cited.findIndex((x) => x.url === c.url) + 1,
    sops = first("slug");
  return (
    <>
      {points.map((p, i) => {
        const groups = first("url", p.citations).map((c) =>
          p.citations.filter((x: Row) => x.url === c.url),
        );
        return (
          <div className="point" key={i}>
            {p.text}
            {groups.map((group) => (
              <Cite key={group[0].url} n={number(group[0])} group={group} />
            ))}
            {groups.map((group) => (
              <React.Fragment key={group[0].url}>
                {group
                  .flatMap((x: Row) => x.pictures ?? [])
                  .map((pic: Row) => (
                    <Picture key={pic.src} pic={pic} title={group[0].title} />
                  ))}
                {group.some((x: Row) => x.morePictures) && (
                  <div>
                    <a href={group[0].url}>
                      {t("More pictures in the article")}
                    </a>
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>
        );
      })}
      {!!sops.length && (
        <details className="sources">
          <summary>
            {t(cited.length === 1 ? "Source" : "Sources")} ({cited.length})
          </summary>
          {sops.map((sop) => (
            <div key={sop.slug}>
              <strong>
                <Icon name="file" />
                <span>{sop.title}</span>
              </strong>
              <ul>
                {cited
                  .filter((c) => c.slug === sop.slug)
                  .map((c) => (
                    <li key={c.url}>
                      <a {...source(c)}>
                        <span>{number(c)}</span> <span>{heading(c)}</span>
                      </a>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
import { readEvents } from "./events.js";
export { readEvents };
export function Progress({ step }: { step: string }) {
  const [seconds, set] = useState(0);
  React.useEffect(() => {
    const timer = setInterval(() => set((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="progress">
      <span role="status">{step}…</span>{" "}
      {seconds >= 4 && (
        <small>
          {seconds} {t("seconds")}
        </small>
      )}
    </div>
  );
}
export function Chat({
  api,
  initial,
  articles,
}: {
  api: Api;
  initial: Row[];
  articles: Row[];
}) {
  const [turns, set] = useState(initial),
    [q, type] = useState(
      new URLSearchParams(location.search).get("ask")?.slice(0, 1000) || "",
    ),
    [points, setPoints] = useState<string[]>([]),
    [steps, show] = useState<string[]>([]),
    [retrying, retry] = useState(false),
    [pending, wait] = useState(""),
    [files, choose] = useState<Upload[]>([]),
    [failure, warn] = useState(""),
    box = useRef<HTMLTextAreaElement>(null),
    latest = useRef<HTMLElement>(null),
    controller = useRef<AbortController | null>(null);
  const conversation = turns.find((r) => r.conversation)?.conversation;
  const memory = turns.findLast((r) => r.context)?.context;
  const visible = retrying ? turns.slice(0, -1) : turns;
  React.useLayoutEffect(() => {
    latest.current?.scrollIntoView({ block: "start" });
    if (!pending && !matchMedia("(pointer: coarse)").matches)
      box.current?.focus({ preventScroll: true });
  }, [pending, turns]);
  function mark(indices: number[], state: Upload["state"]) {
    choose((old) =>
      old.map((item, i) => (indices.includes(i) ? { ...item, state } : item)),
    );
  }
  function fail(i: number) {
    mark([i], "Failed");
    warn(t("Could not open or upload image:") + " " + files[i]!.file.name);
  }
  async function ask(question: string, replace = false) {
    const batch = replace ? [] : files,
      previous = replace ? turns.slice(0, -1) : turns;
    if ((!question && !batch.length) || controller.current) return;
    retry(replace);
    if (!replace) {
      warn("");
      type("");
      choose(batch.map(({ file }) => ({ file, state: "Ready" })));
    }
    const ctrl = (controller.current = new AbortController());
    window.dispatchEvent(new Event("asking"));
    wait(question || t("Attached image"));
    show([]);
    try {
      const images: string[] = [];
      for (const [i, { file }] of batch.entries()) {
        mark([i], "Uploading");
        try {
          ctrl.signal.throwIfAborted();
          const body = await shrink(file);
          const upload = await fetch("/api/chat-images", {
            method: "POST",
            body,
            signal: ctrl.signal,
          });
          if (!upload.ok) throw Error();
          images.push((await upload.json()).id);
          mark([i], "Done");
        } catch {
          mark([i], "Failed");
          throw Error(t("Could not open or upload image:") + " " + file.name);
        }
      }
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, conversation, images }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw Error(res.status === 429 ? "Chat busy" : "error");
      const data = await readEvents(
        res,
        (step) => show((old) => (old.at(-1) === step ? old : [...old, step])),
        (index, text) =>
          setPoints((old) => {
            const next = old.slice();
            next[index] = text;
            return next;
          }),
      );
      ctrl.signal.throwIfAborted();
      if (batch.length && !data.id) {
        if (data.failed) mark(data.failed, "Failed");
        throw Error(
          data.failed
            ? t("Could not read image:") +
                " " +
                data.failed.map((i: number) => batch[i]?.file.name).join(", ")
            : t(data.status),
        );
      }
      if (!replace) choose([]);
      set([...previous, { question, ...data }]);
      if (data.conversation)
        history.replaceState(null, "", "/?chat=" + data.conversation);
    } catch (e) {
      if (ctrl.signal.aborted) {
        if (!replace) {
          type(question);
          choose(batch.map(({ file }) => ({ file, state: "Ready" })));
        }
      } else if (batch.length) {
        type(question);
        // Every image is uploaded again on the next send.
        choose((old) =>
          old.map((x) => (x.state === "Done" ? { ...x, state: "Ready" } : x)),
        );
        warn(e instanceof Error ? t(e.message) : t("error"));
      } else
        set([
          ...previous,
          {
            question,
            conversation,
            status:
              e instanceof Error && e.message === "Chat busy"
                ? "Chat busy"
                : "error",
          },
        ]);
    } finally {
      controller.current = null;
      retry(false);
      setPoints([]);
      wait("");
      window.dispatchEvent(new Event("asked"));
    }
  }
  const empty = !turns.length && !pending;
  // The list has an effective date, but no update timestamp.
  const available = empty
    ? articles
        .filter((a) => a.status === "published")
        .sort((a, b) =>
          (b.effective_date || "").localeCompare(a.effective_date || ""),
        )
        .slice(0, 3)
    : [];
  const current = !pending && turns !== initial ? turns.length - 1 : -1;
  return (
    <div className={empty ? "chat empty" : "chat"}>
      {empty && (
        <div>
          <h1>{t("Ask a question about the company")}</h1>
        </div>
      )}
      {!!available.length && (
        <div className="examples">
          <small>{t("Available articles")}</small>
          {available.map((a) => (
            <a key={a.slug} className="button" href={"/a/" + a.slug}>
              {a.title}
            </a>
          ))}
        </div>
      )}
      {visible.map((r, i) => (
        <section
          key={i}
          ref={i === current ? latest : undefined}
          className={i === current && i > 0 ? "latest" : undefined}
        >
          {r.compacted && (
            <small
              style={{
                display: "block",
                textAlign: "center",
                marginBlock: "1rem",
              }}
            >
              {t("Earlier messages summarized: {before} → {after} tokens")
                .replace("{before}", r.compacted.before.toLocaleString(lang))
                .replace("{after}", r.compacted.after.toLocaleString(lang))}
            </small>
          )}
          <div className="question">
            {r.question}
            <Attachments ids={r.images} />
          </div>
          {r.hidden && <p className="notice">{t("Access changed")}</p>}
          {r.outdated && <p className="notice">{t("Possibly outdated")}</p>}
          {r.reply ? (
            <p>{r.reply}</p>
          ) : (
            r.points && <Points points={r.points} />
          )}
          {!r.reply && r.status !== "answered" && (
            <p
              className={
                r.status === "out_of_scope"
                  ? "muted"
                  : ["error", "Chat busy"].includes(r.status)
                    ? "danger"
                    : "notice"
              }
            >
              {t(r.status)} {r.missing}
              <br />
              <a href="/?page=browse">{t("Browse articles")}</a>
            </p>
          )}
          {r.links?.map((c: Row, j: number) => (
            <div key={j}>{link(c)}</div>
          ))}
          {!pending &&
            i === turns.length - 1 &&
            !r.images?.length &&
            ["error", "Chat busy"].includes(r.status) && (
              <button onClick={() => ask(r.question, true)}>
                {t("Retry")}
              </button>
            )}
          {r.id && <Feedback r={r} api={api} />}
        </section>
      ))}
      {pending && (
        <section ref={latest} className={visible.length ? "latest" : undefined}>
          <div className="question">
            {pending}
            {!retrying && <Previews files={files} fail={fail} />}
          </div>
          <div aria-live="polite" aria-atomic="false">
            {points.map((text, i) => (
              <div className="point" key={i}>
                {text}
              </div>
            ))}
          </div>
          <div className="steps">
            {steps.slice(0, -1).map((step, i) => (
              <div key={i}>
                <Icon name="check" />
                {step}
              </div>
            ))}
            <Progress step={steps.at(-1) ?? t("Loading")} />
          </div>
        </section>
      )}
      <Composer
        box={box}
        q={q}
        type={type}
        files={files}
        choose={choose}
        fail={fail}
        failure={failure}
        warn={warn}
        pending={!!pending}
        ask={() => ask(q.trim())}
        stop={() => controller.current?.abort()}
        memory={memory}
      />
    </div>
  );
}
export function Questions({ rows }: { rows: Row[] }) {
  const [status, filter] = useState("");
  return (
    <>
      <h1>{t("Answer gaps")}</h1>
      <select
        aria-label="Status"
        value={status}
        onChange={(e) => filter(e.target.value)}
      >
        <option value="">{t("All")}</option>
        {[...new Set(rows.map((r) => r.status))].map((s) => (
          <option key={s} value={s}>
            {statusName(s)}
          </option>
        ))}
      </select>
      {!rows.length && (
        <p>
          {t("No results")}. <a href="/?page=browse">{t("Browse articles")}</a>
        </p>
      )}
      <div className="report columns">
        {["Questions", "Count", "Status", "Latest"].map((x) => (
          <span key={x}>{t(x)}</span>
        ))}
      </div>
      {rows
        .filter((r) => !status || r.status === status)
        .map((r, i) => (
          <div className="hit report" key={i}>
            <strong>
              {r.question || t("Attached image")}{" "}
              {r.widget && <small className="chip">{r.widget}</small>}
            </strong>
            <span>{r.n} ×</span>
            <span className="chips">
              <span className="chip">{statusName(r.status)}</span>
              {r.feedback === "down" && (
                <span className="chip">{t("down")}</span>
              )}
            </span>
            <span>{date(r.latest)}</span>
          </div>
        ))}
    </>
  );
}
