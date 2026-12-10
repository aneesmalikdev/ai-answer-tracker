import type { ResponseSummary } from '@tracker/core';

/**
 * What to print for an answer's first brand: the brand, or why there is none.
 * A failed call, an answer not parsed yet, and an answer that names no tracked
 * brand are three different things.
 */
export function firstBrandLabel(
  answer: Pick<ResponseSummary, 'status' | 'parseStatus' | 'firstBrand'>,
): { text: string; muted: boolean } {
  if (answer.status === 'failed') return { text: 'Call failed', muted: true };
  if (answer.status !== 'ok') return { text: 'Not answered yet', muted: true };
  if (answer.parseStatus === 'failed') {
    return { text: 'Could not be analysed', muted: true };
  }
  if (answer.parseStatus !== 'parsed') {
    return { text: 'Not analysed yet', muted: true };
  }
  if (!answer.firstBrand) return { text: 'No tracked brand', muted: true };
  return { text: answer.firstBrand.name, muted: false };
}

export function FirstBrand({
  answer,
}: {
  answer: Pick<ResponseSummary, 'status' | 'parseStatus' | 'firstBrand'>;
}) {
  const label = firstBrandLabel(answer);
  return (
    <span className={label.muted ? 'text-muted-foreground' : 'font-medium'}>
      {label.text}
    </span>
  );
}
