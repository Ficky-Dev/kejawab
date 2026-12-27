// Separate file: the content security policy blocks inline scripts.
const system = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const theme = localStorage.theme || "system";
  document.documentElement.dataset.theme =
    theme === "system" ? (system.matches ? "dark" : "light") : theme;
}
system.addEventListener("change", applyTheme);
document.documentElement.toggleAttribute(
  "data-collapsed",
  localStorage.collapsed === "true",
);
window.addEventListener("themechange", applyTheme);
applyTheme();
