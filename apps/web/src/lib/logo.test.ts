import { describe, expect, it } from 'vitest';
import {
  faviconRedirect,
  faviconUrl,
  logoLetter,
  logoPath,
  toLogoDomain,
} from './logo.ts';

describe('the domain of a logo', () => {
  it('takes a plain host name, in lower case', () => {
    expect(toLogoDomain('openai.com')).toBe('openai.com');
    expect(toLogoDomain('gemini.google.com')).toBe('gemini.google.com');
    expect(toLogoDomain('Brand-24.CO.uk')).toBe('brand-24.co.uk');
    expect(toLogoDomain('xn--bcher-kva.example')).toBe('xn--bcher-kva.example');
  });

  it('needs at least one dot', () => {
    expect(toLogoDomain('localhost')).toBeNull();
    expect(toLogoDomain('')).toBeNull();
  });

  it('refuses anything that is not letters, digits, dots, and hyphens', () => {
    for (const value of [
      'openai.com/path',
      'openai.com?x=1',
      'openai.com&sz=16',
      'openai.com#a',
      'user@openai.com',
      'openai.com:8080',
      'open ai.com',
      'openai.com\n',
      'ex_ample.com',
      '%2e%2e.com',
      'https://openai.com',
      'ölkanne.de',
      '[::1].com',
      'a.com")',
    ]) {
      expect(toLogoDomain(value), value).toBeNull();
    }
  });

  it('refuses empty labels and hyphens at the edge of a label', () => {
    for (const value of [
      '.com',
      'openai.',
      'openai..com',
      '..',
      '-openai.com',
      'openai-.com',
      'openai.-com',
    ]) {
      expect(toLogoDomain(value), value).toBeNull();
    }
  });

  it('refuses an IP address', () => {
    expect(toLogoDomain('127.0.0.1')).toBeNull();
    expect(toLogoDomain('169.254.169.254')).toBeNull();
  });

  it('refuses more than 100 characters', () => {
    const label = 'a'.repeat(48);
    expect(toLogoDomain(`${label}.${label}.io`)).toHaveLength(100);
    expect(toLogoDomain(`${label}.${label}.com`)).toBeNull();
  });

  it('refuses a value that is not text', () => {
    expect(toLogoDomain(undefined)).toBeNull();
    expect(toLogoDomain(null)).toBeNull();
    expect(toLogoDomain(['openai.com'])).toBeNull();
  });
});

describe('the addresses of a logo', () => {
  it('points a tile at this site, or nowhere', () => {
    expect(logoPath('Ahrefs.com')).toBe('/logo/ahrefs.com');
    expect(logoPath(null)).toBeNull();
    expect(logoPath('not a domain')).toBeNull();
  });

  it('asks the favicon service for the domain and nothing else', () => {
    expect(faviconUrl('openai.com')).toBe(
      'https://www.google.com/s2/favicons?domain=openai.com&sz=128',
    );
  });

  it('follows only the redirect to the static host', () => {
    const target =
      'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&url=http://openai.com&size=128';
    expect(faviconRedirect(target)).toBe(target);
    for (const location of [
      null,
      '',
      '/faviconV2?url=x',
      'http://t2.gstatic.com/faviconV2?url=x',
      'https://t2.gstatic.com/other?url=x',
      'https://t2.gstatic.com:8443/faviconV2?url=x',
      'https://user@t2.gstatic.com/faviconV2?url=x',
      'https://t2.gstatic.com.example.org/faviconV2?url=x',
      'https://example.org/faviconV2?url=x',
      'https://169.254.169.254/faviconV2',
    ]) {
      expect(faviconRedirect(location), String(location)).toBeNull();
    }
  });

  it('takes the first letter for the tile', () => {
    expect(logoLetter('ahrefs')).toBe('A');
    expect(logoLetter(' Semrush')).toBe('S');
    expect(logoLetter('')).toBe('?');
  });
});
