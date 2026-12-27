import React, { useEffect, useState } from "react";
import type { statistics } from "../src/core/statistics.js";
import { t, lang } from "./lang.js";
import { day } from "./chat.js";
import "./statistics.css";
type Stats = ReturnType<typeof statistics>;
const n = (v: number) => v.toLocaleString(lang),
  percent = (x: number, y: number) =>
    y ? (x / y).toLocaleString(lang, { style: "percent" }) : "–";
type Series = [Exclude<keyof Stats["daily"][number], "day">, string];
function Daily({
  daily,
  title,
  series,
  footnote,
}: {
  daily: Stats["daily"];
  title: string;
  series: Series[];
  footnote?: string;
}) {
  const [active, set] = useState<number | null>(null),
    last = daily.length - 1,
    index = active ?? last,
    point = daily[index];
  const max = Math.max(
      1,
      ...daily.map((d) => series.reduce((sum, [key]) => sum + d[key], 0)),
    ),
    power = 10 ** Math.floor(Math.log10(max / 3)),
    step = Math.max(
      1,
      [1, 2, 5, 10].find((x) => x * power >= max / 3)! * power,
    ),
    intervals = Math.ceil(max / step),
    ceiling = intervals * step;
  const values = series.map(([key, label]) => `${label}: ${n(point[key])}`);
  return (
    <section>
      <h2>{title}</h2>
      {series.length > 1 && (
        <div className="legend">
          {series.map(([key, label]) => (
            <span className={`series-${key}`} key={key}>
              {label}
            </span>
          ))}
        </div>
      )}
      <div
        className="plot"
        role="slider"
        tabIndex={0}
        aria-label={title}
        aria-valuemin={1}
        aria-valuemax={daily.length}
        aria-valuenow={index + 1}
        aria-valuetext={[day(point.day), ...values].join(", ")}
        onFocus={() => set((i) => i ?? last)}
        onBlur={() => set(null)}
        onPointerLeave={(e) => {
          if (
            e.pointerType === "mouse" &&
            !e.currentTarget.matches(":focus-visible")
          )
            set(null);
        }}
        onKeyDown={(e) => {
          const next: Record<string, number> = {
            ArrowLeft: index - 1,
            ArrowDown: index - 1,
            ArrowRight: index + 1,
            ArrowUp: index + 1,
            Home: 0,
            End: last,
          };
          if (e.key === "Escape") set(null);
          if (e.key in next) {
            e.preventDefault();
            set(Math.max(0, Math.min(last, next[e.key])));
          }
        }}
      >
        {Array.from({ length: intervals + 1 }, (_, i) => (
          <div
            key={i}
            className="tick"
            style={{ bottom: `${(100 * i) / intervals}%` }}
          >
            <span>
              {(i * step).toLocaleString(lang, { notation: "compact" })}
            </span>
          </div>
        ))}
        {daily.map((d, i) => (
          <div
            key={d.day}
            className={"slot" + (active === i ? " selected" : "")}
            onPointerMove={() => set(i)}
            onClick={() => set(i)}
          >
            {series.map(
              ([key]) =>
                d[key] > 0 && (
                  <i
                    key={key}
                    className={`series-${key}`}
                    style={{ height: `${(100 * d[key]) / ceiling}%` }}
                  />
                ),
            )}
            {[
              0,
              Math.round(last / 3),
              Math.round((last * 2) / 3),
              last,
            ].includes(i) && (
              <span
                style={{
                  transform:
                    i === 0
                      ? "none"
                      : i === last
                        ? "translateX(-100%)"
                        : "translateX(-50%)",
                }}
              >
                {new Date(d.day + "T00:00").toLocaleDateString(lang, {
                  month: "short",
                  day: "numeric",
                })}
              </span>
            )}
          </div>
        ))}
        {active !== null && (
          <div
            className="stat-tip"
            style={{
              left: `clamp(0px, ${(100 * (index + 0.5)) / daily.length}% - 98px, 100% - 196px)`,
            }}
          >
            <b>{day(point.day)}</b>
            {values.map((value) => (
              <div key={value}>{value}</div>
            ))}
          </div>
        )}
      </div>
      {footnote && <small>{footnote}</small>}
      <details>
        <summary>{t("Show as table")}</summary>
        <table>
          <thead>
            <tr>
              <th>{t("Date")}</th>
              {series.map(([key, label]) => (
                <th key={key}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {daily.map((d) => (
              <tr key={d.day}>
                <td>{day(d.day)}</td>
                {series.map(([key]) => (
                  <td key={key}>{n(d[key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
function Usage({
  chat,
  chat_counted,
  compacted,
  imports,
  import_count,
  reused,
  saved,
}: Stats["tokens"]) {
  const average = chat_counted
    ? (chat - (compacted ?? 0)) / chat_counted
    : null;
  const count = (value: number) =>
    t(value === 1 ? "N token" : "N tokens").replace("N", n(value));
  return (
    <section className="usage">
      <h2>{t("AI usage")}</h2>
      <div>
        <span>
          {t("Chat")}
          <small>
            {average === null
              ? "–"
              : t("about N per question").replace(
                  "N",
                  n(
                    average >= 1000
                      ? Math.round(average / 100) * 100
                      : Math.round(average),
                  ),
                )}
          </small>
        </span>
        <b>{count(chat)}</b>
      </div>
      <div>
        <span>
          {t("PDF imports")}
          <small>
            {t(import_count === 1 ? "N import" : "N imports").replace(
              "N",
              n(import_count),
            )}
          </small>
        </span>
        <b>{count(imports)}</b>
      </div>
      <div>
        <b>{t("Total")}</b>
        <b>{count(chat + imports)}</b>
      </div>
      <div>
        <span>
          {t("Reused answers")}
          <small>
            {t(reused === 1 ? "N answer" : "N answers").replace("N", n(reused))}
          </small>
        </span>
        <b>
          {t(
            saved === 1 ? "about N token saved" : "about N tokens saved",
          ).replace("N", n(saved))}
        </b>
      </div>
      <small>
        {t(
          "Tokens are what the AI service charges for. PDF imports are counted from when this feature was added.",
        )}
      </small>
    </section>
  );
}
function duration(ms: number | null) {
  return ms === null
    ? "–"
    : (ms / 1000).toLocaleString(lang, {
        style: "unit",
        unit: "second",
        unitDisplay: "short",
        maximumFractionDigits: 1,
      });
}
function Models({ models, import_models, unknown_model }: Stats) {
  if (!models.length && !import_models.length && !unknown_model) return null;
  const labels = [
    t("Questions"),
    t("Fully answered"),
    t("up"),
    t("Typical response time"),
    t("Tokens per question"),
  ];
  const amount = (x: number | null) => (x === null ? "–" : n(Math.round(x)));
  const pair = (m: { input: number | null; output: number | null }) =>
    `${amount(m.input)} / ${amount(m.output)}`;
  return (
    <section className="models">
      <h2>{t("By model")}</h2>
      <small>{t("Reused answers are excluded because no model ran.")}</small>
      {!!unknown_model && (
        <small>
          {t(
            unknown_model === 1
              ? "N earlier question has no model recorded."
              : "N earlier questions have no model recorded.",
          ).replace("N", n(unknown_model))}
        </small>
      )}
      {!!(models.length || import_models.length) && (
        <small>{t("Tokens: read / written")}</small>
      )}
      {!!models.length && (
        <table>
          <thead>
            <tr>
              <th>{t("Model")}</th>
              {labels.map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {models.map((m) => (
              <tr key={m.model}>
                <th scope="row">{m.model}</th>
                {[
                  n(m.questions),
                  percent(m.answered, m.relevant),
                  percent(m.up, m.up + m.down),
                  duration(m.median),
                  m.compaction ? (
                    <>
                      {pair(m)}
                      <br />
                      <small>
                        {t("Summaries")}: {pair(m.compaction)}
                      </small>
                    </>
                  ) : (
                    pair(m)
                  ),
                ].map((value, i) => (
                  <td key={labels[i]} data-label={labels[i]}>
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!import_models.length && (
        <>
          <h3>{t("PDF imports by model")}</h3>
          {import_models.map((m) => (
            <div key={m.model}>
              <b>{m.model}</b> ·{" "}
              {t(m.imports === 1 ? "N import" : "N imports").replace(
                "N",
                n(m.imports),
              )}{" "}
              · {pair(m)}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
function Report(s: Stats) {
  const votes = s.up + s.down,
    tiles = [
      [
        t("Questions"),
        n(s.questions),
        t(s.people === 1 ? "from N person" : "from N people").replace(
          "N",
          n(s.people),
        ),
      ],
      [
        t("Fully answered"),
        percent(s.answered, s.relevant),
        s.relevant
          ? t("X of Y on company knowledge")
              .replace("X", n(s.answered))
              .replace("Y", n(s.relevant))
          : t("No questions yet"),
      ],
      [
        t("up"),
        percent(s.up, votes),
        votes
          ? t(votes === 1 ? "X of Y vote" : "X of Y votes")
              .replace("X", n(s.up))
              .replace("Y", n(votes))
          : t("No votes yet"),
      ],
      [
        t("Typical response time"),
        duration(s.median),
        t(
          s.median === null ? "No questions yet" : "half of answers are faster",
        ),
      ],
    ];
  return (
    <>
      <div className="tiles">
        {tiles.map(([label, value, line]) => (
          <section key={label}>
            {label}
            <strong>{value}</strong>
            <small>{line}</small>
          </section>
        ))}
      </div>
      {s.questions === 0 ? (
        <p>{t("No questions in this period yet.")}</p>
      ) : (
        <Daily
          key={s.daily.length}
          daily={s.daily}
          title={t("Questions per day")}
          series={[
            ["answered", t("Fully answered")],
            ["other", t("Not fully answered")],
          ]}
          footnote={
            s.questions > s.relevant
              ? t("Excluded: N conversational or off-topic messages.").replace(
                  "N",
                  n(s.questions - s.relevant),
                )
              : undefined
          }
        />
      )}
      <Usage {...s.tokens} />
      {!!(s.tokens.chat || s.tokens.saved) && (
        <Daily
          key={`chat-${s.daily.length}`}
          daily={s.daily}
          title={t("Chat tokens per day")}
          series={[
            ["chat", t("Used")],
            ["saved", t("Saved by reuse")],
          ]}
        />
      )}
      {!!s.tokens.imports && (
        <Daily
          key={`pdf-${s.daily.length}`}
          daily={s.daily}
          title={t("PDF import tokens per day")}
          series={[["imports", t("PDF imports")]]}
        />
      )}
      <Models {...s} />
      {s.questions > 0 && (
        <div className="rankings">
          <section>
            <h2>{t("Most cited articles")}</h2>
            {s.cited.length === 0 && (
              <small>{t("No articles cited yet.")}</small>
            )}
            {s.cited.map((a) => (
              <div key={a.slug}>
                <a href={"/a/" + a.slug}>{a.title}</a>
                <b>{n(a.count)}</b>
                <i
                  style={{ width: `${(100 * a.count) / s.cited[0].count}%` }}
                />
              </div>
            ))}
          </section>
          <section>
            <h2>{t("Top unanswered questions")}</h2>
            {s.unanswered.length === 0 && (
              <small>{t("No unanswered questions.")}</small>
            )}
            {s.unanswered.map((q) => (
              <div key={q.question}>
                <span>{q.question || t("Attached image")}</span>
                <b>{n(q.count)}</b>
              </div>
            ))}
            <a href="/?page=questions">{t("See all")}</a>
          </section>
        </div>
      )}
      <small>
        {t(
          "Based on saved chats. Chats deleted by staff or past the retention period are not counted. Names are never shown.",
        )}
      </small>
    </>
  );
}
import { Sources } from "./widgets.js";
export function Statistics({ api }: { api: (path: string) => Promise<Stats> }) {
  const source = encodeURIComponent(
    new URLSearchParams(location.search).get("source") || "all",
  );
  const initial = Number(new URLSearchParams(location.search).get("days")),
    [days, choose] = useState([7, 30, 90].includes(initial) ? initial : 30),
    [data, show] = useState<Stats>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    let current = true;
    fail(false);
    api(
      `statistics?days=${days}&offset=${-new Date().getTimezoneOffset()}&source=${source}`,
    ).then(
      (r) => {
        if (current) show(r);
      },
      () => {
        if (current) fail(true);
      },
    );
    return () => {
      current = false;
    };
  }, [days, api]);
  return (
    <div className="stats">
      <div>
        <h1>{t("Statistics")}</h1>
        <Sources api={api} />
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            aria-pressed={d === days}
            onClick={() => {
              history.replaceState(
                null,
                "",
                `/?page=statistics&days=${d}&source=${source}`,
              );
              choose(d);
            }}
          >
            {n(d)} {t("days")}
          </button>
        ))}
      </div>
      {failed ? (
        <p role="alert">{t("error")}</p>
      ) : data ? (
        <Report {...data} />
      ) : (
        t("Loading")
      )}
    </div>
  );
}
