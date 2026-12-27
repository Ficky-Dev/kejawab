import React, { useRef, useId } from "react";
import { t } from "./lang.js";
import { Icon } from "./icons.js";

export function Menu({
  name,
  children,
}: {
  name?: string;
  children: React.ReactNode;
}) {
  const id = useId(),
    menu = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const label = t(name === undefined ? "More" : "Account");
  function move(key: string) {
    const items = Array.from(
      menu.current!.querySelectorAll<HTMLElement>("button:enabled,a"),
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[
      key === "Home"
        ? 0
        : key === "End"
          ? items.length - 1
          : (index +
              items.length +
              (["ArrowUp", "ArrowLeft"].includes(key) ? -1 : 1)) %
            items.length
    ]?.focus();
  }
  return (
    <>
      <button
        ref={trigger}
        title={label}
        className={name === undefined ? "overflow" : "account"}
        aria-label={label}
        aria-haspopup="menu"
        aria-controls={id}
        aria-expanded="false"
        popoverTarget={id}
        onKeyDown={(e) => {
          if (["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            menu.current!.showPopover();
            move(e.key === "ArrowUp" ? "End" : "Home");
          }
        }}
      >
        {name !== undefined && (
          <>
            <span className="avatar">
              {(name || label)
                .split(/\s+/)
                .slice(0, 2)
                .map((s) => s[0])
                .join("")
                .toUpperCase()}
            </span>
            <span>{name || label}</span>
          </>
        )}
        <Icon name="more" />
      </button>
      <div
        id={id}
        role="menu"
        aria-label={label}
        className="popover"
        popover="auto"
        ref={menu}
        onClick={(e) => {
          if (
            name === undefined &&
            (e.target as Element).closest("[role=menuitem]")
          )
            e.currentTarget.hidePopover();
        }}
        onBeforeToggle={(e) => {
          const open = e.newState === "open",
            button = trigger.current!;
          button.setAttribute("aria-expanded", String(open));
          if (!open) return;
          const rect = button.getBoundingClientRect(),
            el = e.currentTarget;
          el.style.left =
            Math.max(
              8,
              Math.min(
                innerWidth - 248,
                name === undefined ? rect.right - 240 : rect.left,
              ),
            ) + "px";
          const above = rect.top > innerHeight / 2;
          el.style.bottom = above ? innerHeight - rect.top + 6 + "px" : "auto";
          el.style.top = above ? "auto" : rect.bottom + 6 + "px";
          requestAnimationFrame(() => {
            if (
              el.matches(":popover-open") &&
              !el.contains(document.activeElement)
            )
              move("Home");
          });
        }}
        onKeyDown={(e) => {
          if (
            [
              "Home",
              "End",
              "ArrowDown",
              "ArrowUp",
              "ArrowLeft",
              "ArrowRight",
            ].includes(e.key)
          ) {
            e.preventDefault();
            move(e.key);
          } else if (["Escape", "Tab"].includes(e.key)) {
            if (e.key === "Escape") e.preventDefault();
            e.currentTarget.hidePopover();
            trigger.current!.focus();
          }
        }}
      >
        {children}
      </div>
    </>
  );
}
