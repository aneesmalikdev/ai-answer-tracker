import type { ReactNode } from 'react';

/**
 * The amber notice above a block in which every value rests on a thin sample.
 * It replaces the mark on each cell: give those cells `quiet`.
 */
export function ThinNotice({ children }: { children: ReactNode }) {
  return <p className="notice">{children}</p>;
}
