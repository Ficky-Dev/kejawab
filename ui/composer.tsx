import React, { useRef, useState } from "react";
import { Icon } from "./icons.js";
import { lang, t } from "./lang.js";

export type Upload = {
  file: File;
  state: "Ready" | "Uploading" | "Done" | "Failed";
};
function Thumbnail({ file, fail }: { file: File; fail: () => void }) {
  const image = useRef<HTMLImageElement>(null);
  React.useEffect(() => {
    const url = URL.createObjectURL(file);
    image.current!.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={image} alt="" onError={fail} />;
}
export function Previews({
  files,
  remove,
  fail,
}: {
  files: Upload[];
  remove?: (i: number) => void;
  fail: (i: number) => void;
}) {
  if (!files.length) return null;
  return (
    <div className="attachments">
      {files.map(({ file, state }, i) => (
        <div className="upload" key={i}>
          <Thumbnail file={file} fail={() => fail(i)} />
          <div>
            <div title={file.name}>{file.name}</div>
            <small
              role="status"
              className={state === "Failed" ? "danger" : undefined}
            >
              {t(state)}
            </small>
          </div>
          {remove && (
            <button
              type="button"
              aria-label={t("Remove") + " " + file.name}
              onClick={() => remove(i)}
            >
              <Icon name="close" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
// Measure actual content, not the extra space reserved for turn anchoring.
function distance(anchor: HTMLElement) {
  const form = anchor.parentElement!,
    last = form.parentElement!.querySelector(
      "section:last-of-type > :last-child",
    );
  return last
    ? last.getBoundingClientRect().bottom - form.getBoundingClientRect().top
    : 0;
}
function Jump() {
  const anchor = useRef<HTMLDivElement>(null),
    [visible, set] = useState(false);
  React.useLayoutEffect(() => {
    const node = anchor.current!,
      form = node.parentElement!,
      chat = form.parentElement!;
    const update = () => set(distance(node) > 100);
    const observer = new ResizeObserver(update);
    observer.observe(form);
    observer.observe(chat);

    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return (
    <div ref={anchor}>
      {visible && (
        <button
          type="button"
          className="jump"
          title={t("Jump to latest")}
          aria-label={t("Jump to latest")}
          onClick={() => {
            window.scrollBy({
              top: distance(anchor.current!) + 24,
              behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
                ? "instant"
                : "smooth",
            });
          }}
        >
          <Icon name="latest" />
        </button>
      )}
    </div>
  );
}
export function Composer({
  q,
  type,
  files,
  choose,
  fail,
  failure,
  warn,
  pending,
  ask,
  stop,
  memory,
  box,
}: {
  q: string;
  type: (s: string) => void;
  files: Upload[];
  choose: React.Dispatch<React.SetStateAction<Upload[]>>;
  fail: (i: number) => void;
  failure: string;
  warn: (s: string) => void;
  pending: boolean;
  ask: () => void;
  stop: () => void;
  memory?: { used: number; limit: number; omitted: number };
  box: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const picker = useRef<HTMLInputElement>(null),
    [drag, setDrag] = useState(false);
  React.useLayoutEffect(() => {
    const input = box.current!;
    input.style.height = "auto";
    input.style.height = input.scrollHeight + "px";
  }, [box, q]);
  function add(list: FileList) {
    if (!pending && list.length) {
      warn("");
      const added = Array.from(list, (file): Upload => ({
        file,
        state: "Ready",
      }));
      choose((old) => old.concat(added));
    }
  }
  return (
    <form
      className="composer"
      onDragOver={(e) => {
        e.preventDefault();
        if (!pending) setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        add(e.dataTransfer.files);
      }}
      onPaste={(e) => {
        // Office apps copy a picture alongside text; keep the text.
        if (
          e.clipboardData.files.length &&
          !e.clipboardData.getData("text/plain")
        ) {
          e.preventDefault();
          add(e.clipboardData.files);
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending) ask();
      }}
    >
      <Jump />
      <div className={drag ? "prompt dragging" : "prompt"}>
        {!pending && (
          <Previews
            files={files}
            fail={fail}
            remove={(i) => {
              warn("");
              choose(files.filter((_, j) => j !== i));
            }}
          />
        )}
        {failure && (
          <div role="alert" className="danger">
            {failure}
          </div>
        )}
        <textarea
          ref={box}
          rows={1}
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
          placeholder={t("Ask a question")}
          aria-label={t("Ask a question")}
          maxLength={1000}
          value={q}
          disabled={pending}
          onChange={(e) => type(e.target.value)}
        />
        <input
          hidden
          type="file"
          multiple
          accept="image/*"
          ref={picker}
          onChange={(e) => {
            add(e.target.files!);
            e.target.value = "";
          }}
        />
        <div className="prompt-tools">
          <button
            type="button"
            disabled={pending}
            aria-label={t("Attach images")}
            title={t("Attach images")}
            onClick={() => picker.current?.click()}
          >
            <Icon name="plus" />
          </button>
          {pending ? (
            <button
              className="primary"
              key="stop"
              type="button"
              aria-label={t("Stop")}
              title={t("Stop")}
              onClick={stop}
            >
              <Icon name="stop" />
            </button>
          ) : (
            <button
              className="primary"
              aria-label={t("Ask")}
              title={t("Ask")}
              disabled={!q.trim() && !files.length}
            >
              <Icon name="send" />
            </button>
          )}
        </div>
      </div>
      <small>
        {t("Answers only from company articles")}
        <br />
        {t("Images are saved in chat history and sent to the AI provider.")}
        {memory && memory.used >= memory.limit * 0.8 && (
          <>
            <br />
            {t("Chat memory: about {used} of {limit} tokens")
              .replace("{used}", memory.used.toLocaleString(lang))
              .replace("{limit}", memory.limit.toLocaleString(lang))}
          </>
        )}
        {memory && memory.omitted > 0 && (
          <>
            <br />
            {t(
              memory.omitted === 1
                ? "The oldest question is no longer used as context."
                : "The {n} oldest questions are no longer used as context.",
            ).replace("{n}", memory.omitted.toLocaleString(lang))}
          </>
        )}
      </small>
    </form>
  );
}
