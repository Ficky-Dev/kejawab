import React, { useId } from "react";
import { Icon } from "./icons.js";
import { translate } from "./lang.js";
import { plain } from "./shared.js";
import "./widget.css";
type Row = Record<string, any>;
export function brand(colour: string) {
  const hex = /^#[\da-f]{6}$/i.test(colour) ? colour : "#2563eb";
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return {
    "--brand": hex,
    "--on-brand":
      0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.179 ? "black" : "white",
  } as React.CSSProperties;
}
export function Action({
  icon,
  label,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: string;
  label: string;
}) {
  return (
    <button type="button" title={label} aria-label={label} {...props}>
      <Icon name={icon} />
    </button>
  );
}
export function Header({
  config,
  back,
  children,
}: {
  config: Row;
  back?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="wbar">
      <div className="wrow">
        {back || (
          <span className="wavatar">
            <Icon name="Ask" />
          </span>
        )}
        <div className="wname">
          <strong title={config.title}>
            {config.title || translate("Chat", config.language)}
          </strong>
          <small>
            {translate("AI assistant", config.language)}
            {config.sourceUrl && (
              <>
                {" "}
                ·{" "}
                <a
                  style={{ color: "inherit" }}
                  href={config.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {translate("Source code", config.language)}
                </a>
              </>
            )}
          </small>
        </div>
        {children}
      </div>
    </div>
  );
}
export function Welcome({
  config,
  ask,
}: {
  config: Row;
  ask?: (q: string) => void;
}) {
  return (
    <div className="welcome">
      <h1>{config.greeting || config.title}</h1>
      {config.examples.slice(0, 4).map(
        (q: string, i: number) =>
          q && (
            <button type="button" key={i} onClick={() => ask?.(q)}>
              {q}
            </button>
          ),
      )}
    </div>
  );
}
export function Answer({
  turn,
  language,
  source,
}: {
  turn: Row;
  language: string;
  source?: (c: Row) => React.ReactNode;
}) {
  const prefix = useId();
  const sources: Row[] = [];
  function index(c: Row) {
    const i = sources.findIndex(
      (s) => s.slug === c.slug && s.anchor === c.anchor && s.quote === c.quote,
    );
    return i < 0 ? sources.push(c) : i + 1;
  }
  const points = turn.points?.map((p: Row, i: number) => (
    <p key={i}>
      <span>{p.text}</span>
      {p.citations.map((c: Row, j: number) => {
        const n = index(c),
          id = prefix + n;
        return (
          <button
            type="button"
            key={j}
            className="wcite"
            title={plain(c.title) || c.title}
            aria-controls={id}
            onClick={() => {
              const item = document.getElementById(id) as HTMLDetailsElement;
              (item.parentElement as HTMLDetailsElement).open =
                item.open = true;
              item.querySelector("summary")?.focus();
              item.scrollIntoView({ block: "nearest" });
            }}
          >
            {n}
          </button>
        );
      })}
    </p>
  ));
  turn.links?.forEach(index);
  return (
    <>
      <div className="wquestion">{turn.question}</div>
      {points}
      {turn.reply ? (
        <p>{turn.reply}</p>
      ) : (
        turn.status !== "answered" && (
          <p className="wmessage" role="status">
            {translate(turn.message || turn.status, language)} {turn.missing}
          </p>
        )
      )}
      {!!sources.length && (
        <details className="wsources">
          <summary>
            {translate("Sources", language)} ({sources.length})
          </summary>
          {sources.map((c, i) => (
            <details key={i} id={prefix + (i + 1)}>
              <summary>
                {i + 1}. {plain(c.title) || c.title}
                {c.heading && ` · ${c.heading}`}
              </summary>
              {c.quote && <blockquote>{plain(c.quote) || c.quote}</blockquote>}
              {source?.(c)}
            </details>
          ))}
        </details>
      )}
    </>
  );
}
export function Compose({
  language,
  pending,
  stop,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  language: string;
  pending?: string;
  stop?: () => void;
}) {
  const tr = (s: string) => translate(s, language);
  const label = tr("Ask a question");
  return (
    <div className="wcompose">
      <div className="wrow">
        <textarea
          rows={1}
          maxLength={1000}
          disabled={!!pending}
          aria-label={label}
          placeholder={label}
          {...props}
        />
        {pending ? (
          <Action label={tr("Stop")} icon="stop" onClick={stop} />
        ) : (
          <Action
            type="submit"
            disabled={!String(props.value || "").trim()}
            label={tr("Send")}
            icon="send"
          />
        )}
      </div>
      <div className="wprivacy">
        {tr(
          "AI can make mistakes. Questions are saved; don't share personal or confidential information.",
        )}{" "}
        <details>
          <summary>{tr("Privacy")}</summary>
          {tr(
            "Questions are saved and sent to an AI provider. Do not share personal or confidential information.",
          )}
        </details>
      </div>
    </div>
  );
}
