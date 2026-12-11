// The reader's choice of theme. Without one the page follows the system
// setting. The choice is kept in a cookie, so the server sends the page in
// the chosen theme and nothing has to run before the first paint.

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_COOKIE = 'theme';

/** One year, in seconds. */
export const THEME_MAX_AGE = 365 * 24 * 60 * 60;

/** The theme a cookie value names, or undefined for anything else. */
export function toTheme(value: string | undefined): Theme | undefined {
  return THEMES.find((theme) => theme === value);
}

/** The theme a click on the switch leads to. */
export function otherTheme(current: Theme): Theme {
  return current === 'dark' ? 'light' : 'dark';
}

/** The cookie that keeps the choice, as `document.cookie` takes it. */
export function themeCookie(theme: Theme): string {
  return `${THEME_COOKIE}=${theme}; path=/; max-age=${THEME_MAX_AGE}; samesite=lax`;
}
