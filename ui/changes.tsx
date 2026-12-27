import React, { useState, useMemo, useRef } from "react";
import { diffWordsWithSpace } from "diff";
import { compare, blockPairs, inspect, tableRows } from "./compare.js";
import { Render, plain } from "./shared.js";
import { day, date } from "./chat.js";
import { t, lang } from "./lang.js";
import "./changes.css";
type Row = Record<string, any>;
type Api = (path: string, data?: unknown) => Promise<any>;
function Block({
  a = "",
  b = "",
  full,
}: {
  a?: string;
  b?: string;
  full: boolean;
}) {
  if (a === b) return full ? <Render body={b} /> : null;
  const left = inspect(a),
    right = inspect(b);
  const normalize = (s: string) => plain(s).replace(/\s+/g, " ");
  const note =
    a &&
    b &&
    (normalize(a) === normalize(b) ||
      JSON.stringify(left.urls) !== JSON.stringify(right.urls) ||
      (!left.simple &&
        !right.simple &&
        normalize(a).replaceAll(" ", "") === normalize(b).replaceAll(" ", "")));
  if (!note && left.simple && right.simple) {
    const words = diffWordsWithSpace(a, b, { maxEditLength: 200 });
    if (words)
      return (
        <p>
          {words.map((w, i) =>
            w.removed ? (
              <del aria-label={t("Removed") + " " + w.value} key={i}>
                {w.value}
              </del>
            ) : w.added ? (
              <ins aria-label={t("Added") + " " + w.value} key={i}>
                {w.value}
              </ins>
            ) : (
              w.value
            ),
          )}
        </p>
      );
  }
  const table = a && b && tableRows(a, b);
  if (table)
    return (
      <table>
        <tbody>
          {table.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => {
                const Cell = i ? "td" : "th";
                return (
                  <Cell key={j}>
                    {cell.a === cell.b ? (
                      <Render body={cell.b!} />
                    ) : (
                      <>
                        {cell.a && (
                          <del>
                            <span className="sr">{t("Removed")} </span>
                            <Render body={cell.a} />
                          </del>
                        )}
                        {cell.b && (
                          <ins>
                            <span className="sr">{t("Added")} </span>
                            <Render body={cell.b} />
                          </ins>
                        )}
                      </>
                    )}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    );
  return (
    <>
      {note && <small>{t("Formatting or link changed")}</small>}
      {[a, b].map((body, i) => {
        const Mark = i ? "ins" : "del";
        return body ? (
          <Mark className="changeBlock" key={i}>
            <small>{t(i ? "Added" : "Removed")}</small>
            <Render body={body} />
            {(i ? right : left).urls.map((url, j) => (
              <small key={j}>{url || t("(empty)")}</small>
            ))}
          </Mark>
        ) : null;
      })}
    </>
  );
}
function Body({ a, b, full }: { a: string; b: string; full: boolean }) {
  if (a === b) return full ? <Render body={b} /> : null;
  if (!a || !b) return <Block a={a} b={b} full={full} />;
  const pairs = blockPairs(a, b);
  if (
    pairs.length > 150 &&
    (full || pairs.filter((p) => p.a !== p.b).length > 150)
  )
    return <Block a={a} b={b} full={full} />;
  return (
    <>
      {pairs.every((x) => x.a === x.b) && (
        <small>{t("Formatting or link changed")}</small>
      )}
      {pairs.map((p, i) => (
        <Block key={i} {...p} full={full} />
      ))}
    </>
  );
}
export function Diff({ old, d }: { old?: Row; d: Row }) {
  const [full, set] = useState(false);
  const rows = useMemo(
    () => (old ? compare(old.body_md, d.body_md) : []),
    [old, d],
  );
  const fields = ["title", "owner", "effective_date", "tags", "project"];
  const labels: Record<string, string> = {
    title: "Title",
    owner: "Owner",
    effective_date: "Effective date",
    tags: "Tags",
    project: "Project",
  };
  const value = (r: Row, k: string) =>
    Array.isArray(r[k])
      ? r[k].join(", ")
      : k === "effective_date" && r[k]
        ? day(r[k])
        : (r[k] ?? "");
  if (!old)
    return (
      <article>
        <strong>{t("New article")}</strong>
        <p>
          {fields.map((k) => (
            <span key={k}>
              {t(labels[k])}: {value(d, k) || t("(empty)")} ·{" "}
            </span>
          ))}
        </p>
        <Render body={d.body_md} />
      </article>
    );
  const references = /(?:^|\n) {0,3}\[[^\n]+\]:/.test(
    old.body_md + "\n" + d.body_md,
  );
  const details = fields.filter(
    (k) => JSON.stringify(old[k] ?? "") !== JSON.stringify(d[k] ?? ""),
  );
  const summary = ["Changed", "Renamed", "Added", "Removed", "Moved"]
    .map((kind) => {
      const n = rows.filter((x) => x.kind === kind).length;
      return n
        ? t(`N section${n === 1 ? "" : "s"} ${kind.toLowerCase()}`).replace(
            "N",
            String(n),
          )
        : "";
    })
    .filter(Boolean)
    .join(", ");
  return (
    <article className="changes">
      <div className="changeActions">
        <strong>
          {summary ||
            (old.body_md !== d.body_md
              ? t("Formatting or link changed")
              : details.length
                ? t("Only details changed")
                : t("No changes"))}
        </strong>
        <button aria-pressed={full} onClick={() => set(!full)}>
          {t(full ? "Show changes only" : "Show full text")}
        </button>
      </div>
      {details.map((k) => (
        <div key={k}>
          {t(labels[k])}: <del>{value(old, k) || t("(empty)")}</del> →{" "}
          <ins>{value(d, k) || t("(empty)")}</ins>
        </div>
      ))}
      {references && old.body_md !== d.body_md ? (
        <Block a={old.body_md} b={d.body_md} full={full} />
      ) : (
        rows.map(({ old: x, next: y, kind }, i) => {
          if (!kind && !full) return null;
          const heading = x?.headingSource !== y?.headingSource;
          return (
            <div className="changePart" key={i}>
              <h3>
                {x &&
                  y &&
                  x.heading_path !== y.heading_path &&
                  (x.heading_path || t("Introduction")) + " → "}
                {(y ?? x)!.heading_path || t("Introduction")}{" "}
                {kind && <span className="chip">{t(kind)}</span>}
              </h3>
              {heading && x && y ? (
                <Block a={x?.headingSource} b={y?.headingSource} full={full} />
              ) : null}
              <Body
                a={x?.body_md || ""}
                b={y?.body_md || ""}
                full={full || kind === "Moved" || kind === "Renamed"}
              />
            </div>
          );
        })
      )}
    </article>
  );
}
export const comparison = (v: number, a = v - 1) =>
  `?page=compare&from=${a}&to=${v}`;
const note = (r: Row) =>
  /^Restored version \d+$/.test(r.note)
    ? t("Restored version N").replace("N", r.note.split(" ").pop())
    : r.note;
function Restore({ d, v, api }: { d: Row; v: number; api: Api }) {
  const dialog = useRef<HTMLDialogElement>(null),
    [target, set] = useState<Row>(),
    [busy, wait] = useState(false);
  const path = `articles/${d.slug}/revisions/${v}`;
  return (
    <>
      <button
        disabled={busy}
        onClick={async () => {
          wait(true);
          try {
            set(await api(path));
            dialog.current?.showModal();
          } catch (e) {
            alert(e);
          } finally {
            wait(false);
          }
        }}
      >
        {t("Restore")}
      </button>
      <dialog
        className="finish restore"
        ref={dialog}
        aria-labelledby={"restoreTitle" + v}
        onClose={() => set(undefined)}
      >
        <h2 id={"restoreTitle" + v}>
          {t("Restore version N?").replace("N", String(v))}
        </h2>
        <p>
          {t(
            "This publishes a new version. Nothing is deleted. Check the effective date before restoring.",
          )}
        </p>
        <p>
          {t("Effective date")}:{" "}
          {target?.effective_date ? day(target.effective_date) : t("(empty)")}
        </p>
        {target && <Diff old={d} d={target} />}
        <div className="changeActions restoreActions">
          <button disabled={busy} onClick={() => dialog.current?.close()}>
            {t("Cancel")}
          </button>
          <button
            disabled={busy}
            className="primary"
            onClick={async () => {
              wait(true);
              try {
                await api(path + "/restore", { base_version: d.version });
                location.href = location.pathname;
              } catch (e) {
                alert(e);
                wait(false);
              }
            }}
          >
            {t("Restore")}
          </button>
        </div>
      </dialog>
    </>
  );
}
export function History({
  history,
  d,
  role,
  api,
}: {
  history: Row[];
  d: Row;
  role: string;
  api: Api;
}) {
  return (
    <details className="timeline versions">
      <summary>{t("History")}</summary>
      {history.length >= 3 && (
        <form className="changeActions">
          <input type="hidden" name="page" value="compare" />
          {["from", "to"].map((name, i) => (
            <label key={name}>
              {t(i ? "with version" : "Compare version")}
              <select name={name} defaultValue={d.version - 1 + i}>
                {history.map((r) => (
                  <option key={r.version}>{r.version}</option>
                ))}
              </select>
            </label>
          ))}
          <button>{t("Compare")}</button>
        </form>
      )}
      {history.map((r) => (
        <div className="versionEntry" key={r.id}>
          <strong>v{r.version}</strong> · {date(r.created_at)}
          <small>
            {t("Written by")}: {r.author} {r.api_key_id && t("AI key")}{" "}
            {r.reviewer && ` · ${t("Approved by")}: ${r.reviewer}`}
          </small>
          {note(r)}
          <div className="changeActions">
            {r.version > 1 && (
              <a href={comparison(r.version)}>{t("What changed")}</a>
            )}
            <a href={"?page=version&to=" + r.version}>
              {t("Read this version")}
            </a>
            {role !== "viewer" &&
              d.status === "published" &&
              r.version < d.version && (
                <Restore d={d} v={r.version} api={api} />
              )}
          </div>
        </div>
      ))}{" "}
    </details>
  );
}
export async function versionPage(
  api: Api,
  slug: string,
  params: URLSearchParams,
  names: Map<string, string>,
) {
  const path = "articles/" + slug,
    read = (v: number) => api(path + "/revisions/" + v),
    v = Number(params.get("to")),
    from = Number(params.get("from")),
    diff = params.get("page") === "compare";
  const [r, old, current] = await Promise.all([
    read(v),
    diff && from ? read(from) : undefined,
    diff ? undefined : api(path),
  ]);
  return (
    <>
      <div className="versionBanner">
        <strong>
          {t(
            diff
              ? "What changed"
              : current.version === v
                ? "Current version"
                : "Old version",
          )}
          {" · "}
          {diff && from ? `v${from} → ` : ""}v{v} · {date(r.created_at)}
        </strong>
        <br />
        <a href={location.pathname}>{t("View current version")}</a>
      </div>
      <h1>{r.title}</h1>
      {diff ? (
        <Diff old={old} d={r} />
      ) : (
        <article>
          <small>
            {[
              names.get(r.project) || r.project,
              r.owner,
              r.effective_date && day(r.effective_date),
              ...r.tags,
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
          <Render body={r.body_md} />
        </article>
      )}
    </>
  );
}
const localDay = (r: Row) =>
  new Date(r.created_at.replace(" ", "T") + "Z").toLocaleDateString(lang, {
    dateStyle: "medium",
  });
export function Recent({
  rows,
  names,
}: {
  rows: Row[];
  names: Map<string, string>;
}) {
  return (
    <>
      <h1>{t("Recent changes")}</h1>
      {!rows.length && t("No results")}
      {rows.map((r, i) => {
        const stamp = localDay(r);
        return (
          <React.Fragment key={r.id}>
            {(!i || stamp !== localDay(rows[i - 1])) && <h2>{stamp}</h2>}
            <a
              className="hit versionEntry"
              href={
                "/a/" + r.slug + (r.version > 1 ? comparison(r.version) : "")
              }
            >
              <strong>{r.title}</strong>
              <small>
                {names.get(r.project) || r.project} · v{r.version} ·{" "}
                {t(r.version === 1 ? "New" : "Updated")} · {r.author}
              </small>
              {note(r)}
            </a>
          </React.Fragment>
        );
      })}
    </>
  );
}
