// Shared by the overview page (a server component) and the chart (a client
// component). A value exported from a client file cannot be read on the server.

/** At most this many lines, one per chart colour in globals.css. */
export const MAX_SERIES = 5;

export interface ChartSeries {
  /** The key of this line's values in each point. */
  key: string;
  name: string;
}

/** One day: `label` for the axis, then a percentage (or null) per series key. */
export type ChartPoint = { label: string } & Record<
  string,
  string | number | null
>;
