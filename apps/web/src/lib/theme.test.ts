import { describe, expect, it } from 'vitest';
import { otherTheme, themeCookie, toTheme } from './theme.ts';

describe('toTheme', () => {
  it('takes the two themes', () => {
    expect(toTheme('light')).toBe('light');
    expect(toTheme('dark')).toBe('dark');
  });

  it('takes nothing else', () => {
    expect(toTheme(undefined)).toBeUndefined();
    expect(toTheme('')).toBeUndefined();
    expect(toTheme('Dark')).toBeUndefined();
    expect(toTheme('dark"><script>')).toBeUndefined();
  });
});

describe('otherTheme', () => {
  it('switches between the two', () => {
    expect(otherTheme('dark')).toBe('light');
    expect(otherTheme('light')).toBe('dark');
  });
});

describe('themeCookie', () => {
  it('keeps the choice for a year, for the whole site', () => {
    expect(themeCookie('dark')).toBe(
      'theme=dark; path=/; max-age=31536000; samesite=lax',
    );
  });
});
