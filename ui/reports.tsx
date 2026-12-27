import React, { useRef, useState } from "react";
import { Icon } from "./icons.js";
import { createPortal } from "react-dom";
import { date, Attachments } from "./chat.js";
import { t, statusName } from "./lang.js";

type Row = Record<string, any>;
type Api = (path: string, data?: unknown) => Promise<any>;
const reasons: Record<string, string> = {
  wrong: "The answer is wrong",
  incomplete: "The answer is incomplete",
  wrong_sop: "It used the wrong article",
  should_answer: "It should have been able to answer",
  other: "Something else",
};
const labels: Record<string, string> = {
  new: "New",
  fixed: "Fixed",
  not_a_problem: "Not a problem",
};

export function ReportButton({ r, api }: { r: Row; api: Api }) {
  const dialog = useRef<HTMLDialogElement>(null),
    [reported, setReported] = useState(r.reported),
    [busy, wait] = useState(false),
    [error, fail] = useState(false),
    [reason, select] = useState(r.report?.reason ?? "");
  return (
    <>
      <button
        aria-label={t(reported ? "Reported" : "Report a problem")}
        title={t(reported ? "Reported" : "Report a problem")}
        onClick={() => {
          fail(false);
          dialog.current?.showModal();
        }}
      >
        <Icon name={reported ? "check" : "Reports"} />
      </button>
      {createPortal(
        <dialog
          className="finish issue"
          ref={dialog}
          aria-label={t("Report a problem")}
        >
          <h2>{t("Report a problem")}</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || !reason) return;
              wait(true);
              fail(false);
              try {
                const note = new FormData(e.currentTarget).get("note");
                await api("report/" + r.id, { reason, note });
                setReported(true);
                dialog.current?.close();
                window.dispatchEvent(new Event("reported"));
              } catch {
                fail(true);
              } finally {
                wait(false);
              }
            }}
          >
            <div>
              {Object.entries(reasons).map(([value, label]) => (
                <label className="reason" key={value}>
                  <input
                    type="radio"
                    name="reason"
                    required
                    value={value}
                    checked={reason === value}
                    onChange={() => select(value)}
                  />
                  {t(label)}
                </label>
              ))}
            </div>
            <label>
              {t("What should the answer be?")}
              <textarea
                name="note"
                defaultValue={r.report?.note ?? ""}
                rows={3}
                maxLength={2000}
                placeholder={t("Optional")}
              />
            </label>
            <div className="notice">
              {!!r.images?.length && (
                <>
                  {t(
                    "Admins will see the images attached to this question.",
                  )}{" "}
                </>
              )}
              {t(
                "Admins will see this chat and your name. A copy is kept until 30 days after the report is closed, even if you delete the chat.",
              )}
            </div>
            {error && <div role="alert">{t("error")}</div>}
            <div className="issue-buttons">
              <button type="button" onClick={() => dialog.current?.close()}>
                {t("Cancel")}
              </button>
              <button className="primary" disabled={!reason || busy}>
                {t("Send report")}
              </button>
            </div>
          </form>
        </dialog>,
        document.body,
      )}
    </>
  );
}

function Citation({ c }: { c: Row }) {
  return (
    <blockquote>
      {c.quote && (
        <div>
          <mark>{c.quote}</mark>
        </div>
      )}
      <a
        href={`/a/${encodeURIComponent(c.slug)}#${encodeURIComponent(c.anchor)}`}
      >
        {c.title} {c.heading && ` / ${c.heading}`}
      </a>
      {!c.current ? (
        <p className="notice">{t("This section is gone")}</p>
      ) : (
        c.current.version !== c.version && (
          <p className="notice">{t("This article has changed since")}</p>
        )
      )}
    </blockquote>
  );
}

function Technical({ turn }: { turn: Row }) {
  const trace = turn.trace;
  return (
    <details>
      <summary>{t("Technical details")}</summary>
      <p>
        {turn.tokens ?? "—"} {t("tokens")} · {turn.latency_ms ?? "—"} ms
      </p>
      {trace && (
        <>
          <p>
            {trace.model} · {t("LLM calls")}: {trace.llmCalls ?? "—"}{" "}
            {trace.reused && t("Reused answer")}
          </p>
          <ol>
            {trace.steps?.map((s: Row, i: number) => (
              <li key={i}>
                <strong>
                  {t(
                    s.name === "prefetch"
                      ? "Initial search"
                      : s.name === "search"
                        ? "Search"
                        : s.name === "read_article"
                          ? "Read sections"
                          : s.name === "answer"
                            ? "Answer"
                            : "Unknown tool",
                  )}
                </strong>
                {s.queries?.map((q: string, j: number) => (
                  <div key={j}>{q}</div>
                ))}
                {!!s.sections?.length && <div>{s.sections.join(", ")}</div>}
                {!!s.rejected?.length && (
                  <div>
                    {t("Rejected points")}: {s.rejected.join(", ")}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {trace.error && <p className="danger">{trace.error}</p>}
        </>
      )}
    </details>
  );
}

export function Reports({
  rows,
  api,
  report,
}: {
  rows: Row[];
  api: Api;
  report?: Row;
}) {
  const [filter, set] = useState("New"),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [resolution, write] = useState(report?.resolution ?? "");
  const visible = rows.filter(
    (r) => filter === "All" || (filter === "New") === (r.status === "new"),
  );
  if (!report)
    return (
      <div className="issue">
        <div className="heading">
          <h1>{t("Reports")}</h1>
          <select
            aria-label={t("Status")}
            value={filter}
            onChange={(e) => set(e.target.value)}
          >
            {["New", "Closed", "All"].map((v) => (
              <option key={v} value={v}>
                {t(v)}
              </option>
            ))}
          </select>
        </div>
        {!visible.length && <p>{t("No reports here yet.")}</p>}
        {visible.map((r) => (
          <a key={r.id} className="hit" href={`/?page=reports&id=${r.id}`}>
            <strong>{r.question || t("Attached image")}</strong>
            <div>{t(reasons[r.reason])}</div>
            <small className="meta">
              <span>{r.reporter}</span>
              <span>{date(r.created_at)}</span>
              <span className="chip">{t(labels[r.status])}</span>
            </small>
          </a>
        ))}
      </div>
    );
  const r = report;
  async function resolve(status: string) {
    if (busy) return;
    wait(true);
    try {
      await api("reports/" + r.id, { status, resolution });
      location.href = "/?page=reports";
    } catch (e) {
      fail(
        e instanceof Error && e.message === t("Already reported")
          ? e.message
          : t("error"),
      );
      wait(false);
    }
  }
  return (
    <div className="issue">
      <a href="/?page=reports">← {t("Reports")}</a>
      <h1>{t(reasons[r.reason])}</h1>
      <small className="meta">
        <span>{r.reporter}</span>
        <span>{date(r.created_at)}</span>
        <span className="chip">{t(labels[r.status])}</span>
      </small>
      {r.note && <p className="issue-note">{r.note}</p>}
      {r.snapshot.turns.map((turn: Row) => (
        <section
          key={turn.id}
          className={turn.id === r.snapshot.reported ? "flagged" : ""}
        >
          {turn.id === r.snapshot.reported && (
            <span className="chip">{t("Reported")}</span>
          )}
          <h3>{turn.question || t("Attached image")}</h3>
          <Attachments ids={turn.images} />
          <small>
            {date(turn.created_at)} · {statusName(turn.status)}
          </small>
          {turn.hidden && <p>{t("Access changed")}</p>}
          {turn.points.map((p: Row, i: number) => (
            <div key={i}>
              <p>{p.text}</p>
              {p.citations.map((c: Row, j: number) => (
                <Citation key={j} c={c} />
              ))}
            </div>
          ))}
          {turn.reply ? (
            <p>{turn.reply}</p>
          ) : (
            turn.status !== "answered" && (
              <p>
                {t(turn.status)} {turn.missing}
              </p>
            )
          )}
          {turn.links.map((c: Row, i: number) => (
            <Citation key={i} c={c} />
          ))}
          {turn.feedback && (
            <p>
              {t(turn.feedback)} · {turn.comment}
            </p>
          )}
          <Technical turn={turn} />
        </section>
      ))}
      <label>
        {t("What was done")}
        <textarea
          rows={3}
          maxLength={2000}
          value={resolution}
          readOnly={r.status !== "new"}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="issue-buttons">
        {r.status === "new" ? (
          <>
            <button disabled={busy} onClick={() => resolve("not_a_problem")}>
              {t("Not a problem")}
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => resolve("fixed")}
            >
              {t("Mark as fixed")}
            </button>
          </>
        ) : (
          <button disabled={busy} onClick={() => resolve("new")}>
            {t("Reopen")}
          </button>
        )}
      </div>
    </div>
  );
}
