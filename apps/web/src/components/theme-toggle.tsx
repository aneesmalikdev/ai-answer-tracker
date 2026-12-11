'use client';

// The switch between the light and the dark theme. It sets `data-theme` on
// <html>, which design.css reads, and keeps the choice in a cookie for the
// server. Which of the two icons shows is decided in design.css, so the
// button holds no state and looks right before the script has loaded.

import { otherTheme, themeCookie, toTheme, type Theme } from '@/lib/theme';

function currentTheme(): Theme {
  const chosen = toTheme(document.documentElement.dataset.theme);
  if (chosen) return chosen;
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function switchTheme() {
  const next = otherTheme(currentTheme());
  document.documentElement.dataset.theme = next;
  document.cookie = themeCookie(next);
}

export function ThemeToggle() {
  return (
    <button
      type="button"
      className="thm"
      aria-label="Switch between the light and the dark theme"
      title="Switch between the light and the dark theme"
      onClick={switchTheme}
    >
      {/* Shown in the light theme: the way to the dark one. */}
      <svg className="moon" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M13.2 9.9A5.6 5.6 0 0 1 6.1 2.8a5.6 5.6 0 1 0 7.1 7.1Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
      {/* Shown in the dark theme: the way to the light one. */}
      <svg className="sun" viewBox="0 0 16 16" aria-hidden="true">
        <circle
          cx="8"
          cy="8"
          r="2.9"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M3.2 12.8l1.1-1.1M11.7 4.3l1.1-1.1"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}
