import { t } from "./lang.js";
import { editorViewCtx } from "@milkdown/kit/core";
import { Selection } from "@milkdown/kit/prose/state";
import { DOMParser } from "@milkdown/kit/prose/model";
import { missing, rewrite } from "./paste.js";
import { Crepe } from "@milkdown/crepe";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
export async function rich(
  root: HTMLElement,
  defaultValue: string,
  onUpload: (f: File) => Promise<string>,
  dirty: () => void,
  pending: (delta: number) => void,
) {
  const c = new Crepe({
    root,
    locale:
      localStorage.lang === "id"
        ? {
            "common.confirm": "Konfirmasi",
            "format.bold": "Tebal",
            "format.italic": "Miring",
            "format.strikethrough": "Coret",
            "format.inlineCode": "Kode sebaris",
            "format.inlineMath": "Rumus sebaris",
            "format.link": "Tautan",
            "block.paragraph": "Paragraf",
            "block.heading1": "Judul 1",
            "block.heading2": "Judul 2",
            "block.heading3": "Judul 3",
            "block.heading4": "Judul 4",
            "block.heading5": "Judul 5",
            "block.heading6": "Judul 6",
            "block.quote": "Kutipan",
            "block.divider": "Pemisah",
            "block.bulletList": "Daftar poin",
            "block.orderedList": "Daftar bernomor",
            "block.taskList": "Daftar tugas",
            "block.image": "Gambar",
            "block.table": "Tabel",
            "block.codeBlock": "Blok kode",
            "block.mathBlock": "Blok rumus",
            "slashMenu.textGroup": "Teks",
            "slashMenu.listGroup": "Daftar",
            "slashMenu.advancedGroup": "Lanjutan",
            "slashMenu.componentGroup": "Komponen",
            "slashMenu.text": "Teks",
            "slashMenu.bulletList": "Daftar poin",
            "slashMenu.orderedList": "Daftar bernomor",
            "slashMenu.taskList": "Daftar tugas",
            "slashMenu.codeBlock": "Kode",
            "slashMenu.math": "Rumus",
            "blockHandle.add": "Tambah blok",
            "link.placeholder": "Tempel tautan…",
            "link.copy": "Salin tautan",
            "link.edit": "Sunting tautan",
            "link.remove": "Hapus tautan",
            "image.upload": "Unggah",
            "image.uploadFile": "Unggah berkas",
            "image.pasteLink": "atau tempel tautan",
            "image.caption": t("Caption, e.g. Picture 1: Visitor badge"),
            "code.searchLanguage": "Cari bahasa",
            "code.noResult": "Tidak ada hasil",
            "code.noLanguage": "Teks",
            "code.copy": "Salin",
            "code.edit": "Sunting",
            "code.hide": "Sembunyikan",
            "code.preview": "Pratinjau",
            "code.previewLoading": "Memuat…",
            "table.addRow": "Tambah baris",
            "table.addColumn": "Tambah kolom",
            "table.deleteRow": "Hapus baris",
            "table.deleteColumn": "Hapus kolom",
            "table.alignLeft": "Rata kiri",
            "table.alignCenter": "Rata tengah",
            "table.alignRight": "Rata kanan",
          }
        : { "image.caption": t("Caption, e.g. Picture 1: Visitor badge") },
    defaultValue,
    preserveSource: false,
    ariaLabel: t("Content"),
    featureConfigs: {
      [Crepe.Feature.ImageBlock]: { onUpload },
      [Crepe.Feature.Placeholder]: {
        text: t("Write here. Type / to add headings, lists or tables."),
      },
    },
  });
  await c.create();
  root
    .querySelector(".ProseMirror")
    ?.setAttribute("aria-labelledby", "content-label");
  c.on((listener) => listener.markdownUpdated(dirty));
  const view = c.editor.ctx.get(editorViewCtx);
  const message = t(missing);
  function paste(event: ClipboardEvent | DragEvent) {
    const data =
      event instanceof DragEvent ? event.dataTransfer : event.clipboardData;
    if (!data || (event instanceof DragEvent && view.dragging)) return;
    const plan = rewrite(data, message);
    if (!plan) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const { tr, schema } = view.state;
    const pos =
      event instanceof DragEvent
        ? view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        : undefined;
    const slice = DOMParser.fromSchema(schema).parseSlice(plan.content, {
      context: tr.doc.resolve(pos ?? tr.selection.from),
    });
    view.dispatch(
      (pos === undefined
        ? tr.replaceSelection(slice)
        : tr.replaceRange(pos, pos, slice)
      ).scrollIntoView(),
    );
    dirty();
    // Resolve by unique node source, not stale coordinates: edits and deletions
    // while the request is in flight are reflected in the current document.
    for (const [key, file] of plan.jobs) {
      pending(1);
      void onUpload(file)
        .catch(() => null)
        .then((url) => {
          if (view.isDestroyed || !view.dom.isConnected) return;
          const { tr, schema } = view.state;
          tr.doc.descendants((node, pos) => {
            if (node.attrs.src !== key) return;
            const at = tr.mapping.map(pos);
            if (url)
              tr.setNodeMarkup(at, undefined, { ...node.attrs, src: url });
            else tr.replaceWith(at, at + node.nodeSize, schema.text(message));
          });
          if (tr.docChanged) view.dispatch(tr.setMeta("addToHistory", false));
        })
        .finally(() => pending(-1));
    }
  }
  function focusEnd(event: MouseEvent) {
    if (event.target !== view.dom || event.button || event.shiftKey) return;
    const bottom = view.dom.lastElementChild?.getBoundingClientRect().bottom;
    if (bottom === undefined || event.clientY <= bottom) return;
    event.preventDefault();
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
    view.focus();
  }
  view.dom.addEventListener("mousedown", focusEnd, true);
  view.dom.addEventListener("paste", paste, true);
  view.dom.addEventListener("drop", paste, true);
  // Keep floating surfaces within the visual viewport, including after keyboard resize.
  const selector =
    ".milkdown-slash-menu,.milkdown-toolbar,.milkdown-link-preview,.milkdown-link-edit,.milkdown-block-handle,.milkdown [data-show=true]:not(.ProseMirror *)";
  const clamp = () => {
    const v = window.visualViewport;
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const x = v?.offsetLeft || 0,
        y = v?.offsetTop || 0,
        w = v?.width || innerWidth,
        h = v?.height || innerHeight;
      const caret = window.getSelection();
      const cursor =
        el.matches(".milkdown-slash-menu") && caret?.rangeCount
          ? caret.getRangeAt(0).getBoundingClientRect()
          : null;
      const dx = Math.max(x + 6 - r.left, Math.min(0, x + w - 6 - r.right));
      let dy = Math.max(y + 6 - r.top, Math.min(0, y + h - 6 - r.bottom));
      if (cursor?.height && cursor.bottom + 130 < y + h) {
        const height = `${Math.floor(y + h - cursor.bottom - 16)}px`;
        if (el.style.maxHeight !== height)
          el.style.setProperty("max-height", height, "important");
        dy = cursor.bottom + 8 - r.top;
      }
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        const [a, b] = el.style.translate.split(" ").map(parseFloat);
        el.style.translate = `${(a || 0) + dx}px ${(b || 0) + dy}px`;
      }
    }
  };
  // Floating UI also writes styles. Batch corrections outside the mutation
  // microtask so competing position updates cannot starve keyboard events.
  let frame = 0;
  const observer = new MutationObserver(() => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        clamp();
      });
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["style", "data-show"],
  });
  window.addEventListener("resize", clamp);
  window.addEventListener("scroll", clamp, true);
  window.visualViewport?.addEventListener("resize", clamp);
  c.on((l) =>
    l.destroy(() => {
      view.dom.removeEventListener("mousedown", focusEnd, true);
      view.dom.removeEventListener("paste", paste, true);
      view.dom.removeEventListener("drop", paste, true);
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", clamp);
      window.removeEventListener("scroll", clamp, true);
      window.visualViewport?.removeEventListener("resize", clamp);
    }),
  );
  return c;
}
