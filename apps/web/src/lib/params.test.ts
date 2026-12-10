import { describe, expect, it } from 'vitest';
import { toDay, toId, toOneOf } from './params.ts';

describe('reading an address', () => {
  it('takes a positive whole number as an id', () => {
    expect(toId('42')).toBe(42);
    expect(toId('0')).toBeUndefined();
    expect(toId('4.2')).toBeUndefined();
    expect(toId('abc')).toBeUndefined();
    expect(toId(['1', '2'])).toBeUndefined();
    expect(toId(undefined)).toBeUndefined();
  });

  it('takes only an allowed value', () => {
    expect(toOneOf('ok', ['ok', 'failed'])).toBe('ok');
    expect(toOneOf('other', ['ok', 'failed'])).toBeUndefined();
    expect(toOneOf(undefined, ['ok', 'failed'])).toBeUndefined();
  });

  it('takes a real calendar day', () => {
    expect(toDay('2026-12-09')).toBe('2026-12-09');
    expect(toDay('2026-13-40')).toBeUndefined();
    expect(toDay('yesterday')).toBeUndefined();
  });
});
