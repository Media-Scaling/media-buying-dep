/** Storage key for the viewer's theme choice: "light", "dark" or "system" (default). */
export const THEME_STORAGE_KEY = "ms-theme.v1";

export type ThemeChoice = "light" | "dark" | "system";

/** Resolves a choice to the theme actually shown. */
export function resolveTheme(choice: ThemeChoice): "light" | "dark" {
  if (choice !== "system") return choice;
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Applies a theme to <html>: the `.dark` class (Tailwind variant) and `data-theme`. */
export function applyTheme(theme: "light" | "dark") {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.dataset["theme"] = theme;
}

/**
 * Runs before the first paint so the page never flashes the wrong theme.
 * Dependency-free on purpose: it is inlined into <head>.
 */
export const THEME_BOOT_SCRIPT =
  '(function(){try{var c=localStorage.getItem("' +
  THEME_STORAGE_KEY +
  '")||"system";var d=c==="dark"||(c==="system"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.dataset.theme=d?"dark":"light";}catch(e){}})();';
