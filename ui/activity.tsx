import React, { useEffect, useState } from "react";
import { comparison } from "./changes.js";
import { lang, t } from "./lang.js";
import "./activity.css";
type Row = Record<string, any>;
const types = {
  sops: "Articles",
  users: "Users",
  projects: "Projects",
  keys: "API keys",
  signins: "Sign-ins",
  reports: "Reports",
  widgets: "Widgets",
  exports: "Exports",
};
const messages: Record<string, string> = {
  widget_created: "{actor} created widget {target}",
  widget_updated: "{actor} updated widget {target}",
  widget_deleted: "{actor} deleted widget {target}",
  submitted: "{actor} submitted {target} for review",
  published: "{actor} published {target} (version {version})",
  rejected: "{actor} rejected a change to {target}",
  restored: "{actor} restored version {restored} of {target}",
  archived: "{actor} archived {target}",
  user_created: "{actor} created an account for {target}",
  role_changed: "{actor} changed {target}'s role from {from} to {to}",
  disabled: "{actor} disabled {target}’s account",
  enabled: "{actor} re-enabled {target}’s account",
  password_set: "{actor} set a password for {target}",
  password_changed: "{actor} changed their password",
  project_created: "{actor} created the project {target} ({visibility})",
  member_added: "{actor} added {name} to {target}",
  member_removed: "{actor} removed {name} from {target}",
  key_created: "{actor} created the API key {target} for {name}",
  key_revoked: "{actor} revoked the API key {target} for {name}",
  signed_in: "{actor} signed in",
  signed_out: "{actor} signed out",
  sign_in_failed: "Failed sign-in for {target}",
  report_closed: "{actor} closed report {target}",
  report_reopened: "{actor} reopened report {target}",
  exported: "{actor} downloaded the activity log",
};
function sentence(r: Row) {
  const d = r.detail,
    values: Row = {
      ...d,
      actor: r.actor,
      target: r.target_label,
      from: t(d.from || ""),
      to: t(d.to || ""),
      visibility: t(d.visibility || ""),
    };
  const template =
    !r.actor && r.action === "sign_in_failed"
      ? "Failed sign-in for an unknown account"
      : !r.actor && r.action === "published"
        ? "{target} was published (version {version})"
        : !r.actor && r.action === "rejected"
          ? "A change to {target} was rejected"
          : d.automatic
            ? "Disabling {name}’s account revoked the API key {target}"
            : messages[r.action];
  return t(template).replace(/\{(\w+)\}/g, (_, k) => values[k]);
}
export function Activity({
  api,
  users,
}: {
  api: (s: string) => Promise<any>;
  users: Row[];
}) {
  const [filters, set] = useState<Record<string, string>>({}),
    [entries, show] = useState<Row[]>([]),
    [next, page] = useState<number | null>(null),
    [busy, wait] = useState(true),
    [error, fail] = useState(false),
    [before, more] = useState(0);
  const params = new URLSearchParams({
    ...filters,
    offset: String(-new Date().getTimezoneOffset()),
  });
  const query = params.toString();
  function change(e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    const { name, value } = e.target;
    const f = { ...filters, [name]: value };
    if (!value) delete f[name];
    more(0);
    set(f);
  }
  useEffect(() => {
    let active = true;
    wait(true);
    fail(false);
    if (!before) {
      show([]);
      page(null);
    }
    const timer = setTimeout(() => {
      api("activity?" + query + (before ? "&before=" + before : ""))
        .then((data) => {
          if (active) {
            show((old) => (before ? [...old, ...data.entries] : data.entries));
            page(data.next);
          }
        })
        .catch(() => {
          if (active) fail(true);
        })
        .finally(() => {
          if (active) wait(false);
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, before, api]);
  let previous = "";
  return (
    <div className="activity">
      <div className="activity-title">
        <h1>{t("Activity log")}</h1>
        <a className="button" href={"/api/activity.csv?" + query}>
          {t("Download")}
        </a>
      </div>
      <div className="activity-filters">
        <label>
          {t("Person")}
          <select name="person" onChange={change}>
            <option value="">{t("All")}</option>
            {users.map((u) => (
              <option value={u.id} key={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Type")}
          <select name="type" onChange={change}>
            <option value="">{t("All")}</option>
            {Object.entries(types).map(([key, label]) => (
              <option key={key} value={key}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("From")}
          <input name="from" type="date" onChange={change} />
        </label>
        <label>
          {t("To")}
          <input name="to" type="date" onChange={change} />
        </label>
        <label>
          {t("Search")}
          <input name="q" type="search" maxLength={500} onChange={change} />
        </label>
      </div>
      {entries.map((r) => {
        const when = new Date(r.created_at.replace(" ", "T") + "Z"),
          day = when.toLocaleDateString(lang, { dateStyle: "long" }),
          heading = previous !== day;
        previous = day;
        const { slug, version, note } = r.detail,
          text = sentence(r);
        return (
          <React.Fragment key={r.id}>
            {heading && <h2>{day}</h2>}
            <div className="activity-entry">
              <time dateTime={when.toISOString()}>
                {when.toLocaleTimeString(lang, { timeStyle: "short" })}
              </time>
              <div>
                {slug ? (
                  <a
                    href={
                      "/a/" +
                      encodeURIComponent(slug) +
                      (version > 1 ? comparison(version) : "")
                    }
                  >
                    {text}
                  </a>
                ) : (
                  text
                )}
                {note && <small>{note}</small>}
              </div>
              {r.via === "cli" ? (
                <span className="chip">{t("Server")}</span>
              ) : r.via === "api_key" ? (
                <span className="chip">
                  {t("API key: {name}").replace("{name}", () => r.key_name)}
                </span>
              ) : null}
            </div>
          </React.Fragment>
        );
      })}
      {error ? (
        <p role="alert">{t("error")}</p>
      ) : !busy && !entries.length ? (
        <p>{t("No matching activity.")}</p>
      ) : null}
      {next && (
        <button disabled={busy} onClick={() => more(next)}>
          {t("Show more")}
        </button>
      )}
      <p>
        <small>
          {t(
            "This log records changes, sign-ins and downloads of this log, not reading or chat questions. Entries cannot be edited or deleted in the app. Sign-in records are kept for 90 days. Before this log, only published versions and rejected changes were recorded.",
          )}
        </small>
      </p>
    </div>
  );
}
