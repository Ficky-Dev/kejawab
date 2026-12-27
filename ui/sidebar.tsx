import React, { useState, useEffect, useRef } from "react";
import { Icon } from "./icons.js";
import { t, lang } from "./lang.js";
type Row = Record<string, any>;
import { Menu } from "./menu.js";
import { Search } from "./search.js";
export function SourceLink({ menu = false }: { menu?: boolean }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then((config) => setUrl(config.sourceUrl))
      .catch(() => {});
  }, []);
  return url ? (
    <a
      role={menu ? "menuitem" : undefined}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {t("Source code")}
    </a>
  ) : null;
}
export function Brand() {
  return (
    <>
      <svg className="logo" aria-hidden="true" viewBox="0 0 24 24">
        <rect width="24" height="24" rx="6" />
        <path d="M6 7h12M6 12h12M6 17h8" />
        <path className="highlight" d="M5 12h14" />
      </svg>
      Kejawab
    </>
  );
}
export function Switch({ menu = false }: { menu?: boolean }) {
  const [choice, set] = useState(localStorage.theme || "system");
  return (
    <>
      <button
        role={menu ? "menuitem" : undefined}
        aria-label={t("Language")}
        onClick={() => {
          localStorage.lang = lang === "id" ? "en" : "id";
          location.reload();
        }}
      >
        {lang === "id" ? "English" : "Bahasa Indonesia"}
      </button>
      <div className="segments" role="group" aria-label={t("Theme")}>
        {["Light", "Dark", "System"].map((label) => (
          <button
            key={label}
            role={menu ? "menuitemradio" : "radio"}
            aria-checked={choice === label.toLowerCase()}
            onClick={() => {
              set((localStorage.theme = label.toLowerCase()));
              window.dispatchEvent(new Event("themechange"));
            }}
          >
            {t(label)}
          </button>
        ))}
      </div>
    </>
  );
}
const mobile = matchMedia("(max-width:719px)");
const management = {
  review: "Review",
  reports: "Reports",
  questions: "Answer gaps",
  statistics: "Statistics",
  widgets: "Widgets",
  activity: "Activity log",
  admin: "Users & projects",
};
export function Sidebar({
  name = "",
  reportCount = 0,
  projects,
  children,
  role,
  current,
  api,
}: {
  name?: string;
  reportCount?: number;
  projects: Row[];
  children: React.ReactNode;
  role: string;
  current: string;
  api: (path: string, data?: unknown) => Promise<any>;
}) {
  const [count, setCount] = useState(reportCount);
  useEffect(() => {
    if (role !== "admin") return;
    const refreshCount = () => {
      void api("me")
        .then((me) => setCount(me.reportCount))
        .catch(() => {});
    };
    window.addEventListener("reported", refreshCount);
    return () => window.removeEventListener("reported", refreshCount);
  }, [role, api]);
  const [small, resize] = useState(mobile.matches),
    [items, set] = useState<Row[]>([]),
    [busy, wait] = useState(false),
    [collapsed, collapse] = useState(
      document.documentElement.hasAttribute("data-collapsed"),
    ),
    toggle = t(collapsed ? "Expand sidebar" : "Collapse sidebar"),
    managing = role === "admin" && Object.hasOwn(management, current),
    chat = new URLSearchParams(location.search).get("chat"),
    drawer = useRef<HTMLDialogElement>(null);

  function refresh() {
    wait(false);
    void api("chat")
      .then(set)
      .catch(() => set([]));
  }
  useEffect(() => {
    const change = () => resize(mobile.matches),
      start = () => wait(true);
    refresh();
    mobile.addEventListener("change", change);
    window.addEventListener("asking", start);
    window.addEventListener("asked", refresh);
    return () => {
      mobile.removeEventListener("change", change);
      window.removeEventListener("asking", start);
      window.removeEventListener("asked", refresh);
    };
  }, []);
  function link(
    page: string,
    label: string,
    icon: string,
    active = current === page,
  ) {
    return (
      <a
        href={"/?page=" + page}
        aria-current={active ? "page" : undefined}
        title={t(label)}
        aria-label={
          t(label) + (label === "Manage" && count > 0 ? ` (${count})` : "")
        }
      >
        <Icon name={icon} />
        <span>{t(label)}</span>
        {label === "Manage" && count > 0 && (
          <span className="chip">{count}</span>
        )}
      </a>
    );
  }
  const search = <Search projects={projects} />;
  const body = (
    <aside
      onClick={(e) => {
        if ((e.target as Element).closest("a")) drawer.current?.close();
      }}
    >
      <div className="brand">
        <a href="/">
          <Brand />
        </a>
        {!small ? (
          <button
            aria-label={toggle}
            title={toggle}
            aria-expanded={!collapsed}
            onClick={() => {
              document.documentElement.toggleAttribute(
                "data-collapsed",
                !collapsed,
              );
              localStorage.collapsed = String(!collapsed);
              collapse(!collapsed);
            }}
          >
            <Icon name="sidebar" />
          </button>
        ) : (
          <button
            aria-label={t("Close")}
            onClick={() => drawer.current?.close()}
          >
            <Icon name="close" />
          </button>
        )}
      </div>
      {!small && search}
      <a
        className="button new"
        href="/"
        title={t("New question")}
        aria-label={t("New question")}
      >
        <Icon name="plus" />
        <span>{t("New question")}</span>
      </a>
      <nav>
        {link("browse", "Articles", "Articles", current === "articles")}
        {link("changes", "Recent changes", "date")}
        {role === "admin" && link("review", "Manage", "Admin", managing)}
        {role === "editor" && link("review", "Review", "Review")}
      </nav>
      <div className="rail">
        {!!items.length && (
          <>
            <h4>{t("Your questions")}</h4>
            {items.map((r) => (
              <div className="recent" key={r.conversation}>
                <a
                  title={r.question || t("Attached image")}
                  href={"/?chat=" + r.conversation}
                  aria-current={
                    chat === String(r.conversation) ? "page" : undefined
                  }
                >
                  {r.question || t("Attached image")}
                </a>
                <button
                  disabled={busy}
                  aria-label={
                    t("Remove") + " " + (r.question || t("Attached image"))
                  }
                  onClick={async () => {
                    if (confirm(t("Remove conversation?"))) {
                      await api("chat/" + r.conversation + "/delete", {});
                      if (chat === String(r.conversation)) location.href = "/";
                      else refresh();
                    }
                  }}
                >
                  <Icon name="remove" />
                </button>
              </div>
            ))}
          </>
        )}
      </div>
      <Menu name={name}>
        <Switch menu />
        <SourceLink menu />
        <a role="menuitem" href="/?page=password">
          {t("Change password")}
        </a>
        <button
          role="menuitem"
          onClick={async () => {
            await api("auth/sign-out", {});
            location.href = "/";
          }}
        >
          {t("Sign out")}
        </button>
      </Menu>
    </aside>
  );
  return (
    <>
      {small ? (
        <>
          <header>
            <button
              aria-label="Menu"
              onClick={() => drawer.current?.showModal()}
            >
              <Icon name="menu" />
            </button>
            <a href="/">
              <Brand />
            </a>
            {search}
          </header>
          <dialog aria-label="Menu" ref={drawer}>
            {body}
          </dialog>
        </>
      ) : (
        body
      )}
      <div className="panel">
        <main>
          {managing && (
            <nav className="manage" aria-label={t("Manage")}>
              {Object.entries(management).map(([page, label]) => (
                <a
                  key={page}
                  href={"/?page=" + page}
                  aria-current={current === page ? "page" : undefined}
                >
                  {t(label)}
                  {page === "reports" && count > 0 && (
                    <span className="chip">{count}</span>
                  )}
                </a>
              ))}
            </nav>
          )}
          {children}
        </main>
      </div>
    </>
  );
}
