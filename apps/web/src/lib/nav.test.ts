import { describe, expect, it } from 'vitest';
import { isActive, NAV_LINKS } from './nav.ts';

/** The label of the link that is marked for a path. */
const active = (pathname: string) =>
  NAV_LINKS.filter((link) => isActive(link, pathname)).map(
    (link) => link.label,
  );

describe('the page links in the header', () => {
  it('lists the seven pages in order', () => {
    expect(NAV_LINKS.map((link) => `${link.label} ${link.href}`)).toEqual([
      'Overview /',
      'Prompts /prompts',
      'Engines /engines',
      'Sources /sources',
      'Answers /responses',
      'Pipeline /pipeline',
      'Method /about',
    ]);
  });

  it('marks exactly one link on each page', () => {
    expect(active('/')).toEqual(['Overview']);
    expect(active('/prompts')).toEqual(['Prompts']);
    expect(active('/engines')).toEqual(['Engines']);
    expect(active('/sources')).toEqual(['Sources']);
    expect(active('/responses')).toEqual(['Answers']);
    expect(active('/pipeline')).toEqual(['Pipeline']);
    expect(active('/about')).toEqual(['Method']);
  });

  it('marks the list a detail page belongs to', () => {
    expect(active('/brands/3')).toEqual(['Overview']);
    expect(active('/prompts/15')).toEqual(['Prompts']);
    expect(active('/responses/382')).toEqual(['Answers']);
  });

  it('marks nothing on a page that is not in the list', () => {
    expect(active('/nowhere')).toEqual([]);
    expect(active('/promptsx')).toEqual([]);
  });
});
