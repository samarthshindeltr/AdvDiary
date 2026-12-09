"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";

export const THEME_CHANGE_EVENT = "advdiary-theme-change";
const THEME_STORAGE_KEY = "advdiary-theme";

export function getThemeSnapshot(): boolean {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === "dark";
  } catch {
    return false;
  }
}

export function subscribeToTheme(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
  };
}

/** Apply theme immediately to DOM, persist to localStorage, and notify all subscribers. */
export function applyTheme(dark: boolean) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, dark ? "dark" : "light");
  } catch {
    // Ignore storage errors in restricted contexts
  }
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

export function useTheme() {
  const isDark = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, () => false);
  const setDark = useCallback((next: boolean) => applyTheme(next), []);
  const toggleTheme = useCallback(() => applyTheme(!getThemeSnapshot()), []);
  return { isDark, setDark, toggleTheme };
}

/** Keeps the root `dark` class and `color-scheme` synchronized across every route and tab. */
export function ThemeWatcher() {
  const isDark = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, () => false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  }, [isDark]);

  return null;
}
