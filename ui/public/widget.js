/*! Copyright (c) 2026 Ficky Dev
 * SPDX-License-Identifier: MIT
 */
(() => {
  const script = document.currentScript;
  const { widget: id, position, colour, language } = script.dataset;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return;
  const origin = new URL(script.src).origin;
  function mount() {
    const key = `ck-widget-${id}`;
    if (document.getElementById(key)) return;
    const host = document.createElement("div");
    host.id = key;
    const root = host.attachShadow({ mode: "open" });
    const bubble = document.createElement("button");
    const panel = document.createElement("div");
    panel.id = "panel";
    panel.hidden = true;
    bubble.type = "button";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.append(path);
    const text = document.createElement("span");
    text.textContent = Array.from(script.dataset.label || "")
      .slice(0, 40)
      .join("")
      .trim();
    bubble.append(svg, text);
    const label = (
      language && language !== "auto"
        ? language === "id"
        : /^id\b/i.test(navigator.language)
    )
      ? "Obrolan"
      : "Chat";
    function state(open) {
      const name = open
        ? label === "Chat"
          ? "Close"
          : "Tutup"
        : text.textContent || label;
      bubble.title = name;
      bubble.setAttribute("aria-label", name);
      bubble.setAttribute("aria-expanded", String(open));
      path.setAttribute(
        "d",
        open ? "M5 9l7 7 7-7" : "M3 4h18v13H9l-6 4z M7 9h10M7 13h5",
      );
    }
    state(false);
    bubble.setAttribute("aria-controls", panel.id);
    const side = position === "left" ? "left" : "right";
    const accent = /^#[a-f0-9]{6}$/i.test(colour) ? colour : "#3159bf";
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(accent.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const ink =
      0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "black" : "white";
    const css = `:host{all:initial!important;position:fixed!important;bottom:16px!important;${side}:16px!important;z-index:2147483647!important}
      button{display:flex;align-items:center;gap:10px;padding:0 16px;border:0;color:${ink};background:${accent};font:600 15px system-ui;max-width:calc(100vw - 32px);height:56px;border-radius:30px;cursor:pointer}
      svg{width:24px;fill:none;stroke:currentColor;stroke-width:2;stroke-linejoin:round;stroke-linecap:round;flex:none}span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}span:empty,button[aria-expanded=true] span{display:none}
      button,div{box-shadow:0 6px 32px #0003}
      div{position:absolute;${side}:0;bottom:68px;width:min(420px,100vw - 32px);height:min(680px,100vh - 100px);height:min(680px,100dvh - 100px);border-radius:18px;overflow:hidden}
      @media(min-width:752px) and (min-height:441px){.large{width:720px;height:calc(100dvh - 100px)}}
      @media(prefers-reduced-motion:no-preference){div{animation:show .16s ease-out}@keyframes show{from{opacity:0;transform:translateY(8px)}}}
      iframe{display:block;width:100%;height:100%;border:none}
      @media(max-width:479px),(max-height:440px){div{position:fixed;inset:0;width:100%;height:100%;height:100dvh;border-radius:0}div:not([hidden])+button{visibility:hidden}}`;
    if ("adoptedStyleSheets" in root && CSSStyleSheet.prototype.replaceSync) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];
    } else {
      const style = document.createElement("style");
      style.textContent = css;
      root.append(style);
    }
    let frame;
    function close() {
      if (panel.hidden) return;
      panel.hidden = true;
      state(false);
      bubble.focus();
    }
    bubble.onclick = () => {
      if (!panel.hidden) return close();
      if (!frame) {
        frame = document.createElement("iframe");
        frame.title = label;
        frame.src = `${origin}/w/${id}`;
        panel.append(frame);
      }
      panel.hidden = false;
      state(true);
      frame.focus();
    };
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
    const wide = matchMedia("(min-width:752px) and (min-height:441px)");
    function sync() {
      frame?.contentWindow?.postMessage(
        {
          type: "ck-widget:size",
          wide: wide.matches,
          expanded: panel.classList.contains("large"),
        },
        origin,
      );
    }
    wide.addEventListener("change", sync);
    window.addEventListener("message", (event) => {
      if (
        frame &&
        event.origin === origin &&
        event.source === frame.contentWindow
      ) {
        const type = event.data?.type;
        if (type === "ck-widget:close") close();
        if (type === "ck-widget:expand" && wide.matches)
          panel.classList.toggle("large");
        if (type === "ck-widget:ready" || type === "ck-widget:expand") sync();
      }
    });
    root.append(panel, bubble);
    document.body.append(host);
  }
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
})();
