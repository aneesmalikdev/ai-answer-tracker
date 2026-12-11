import type { EngineId } from '@tracker/core';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { withQuery } from '@/lib/api';
import {
  STATUSES,
  promptOption,
  type ActiveFilter,
  type CallFilters,
} from '@/lib/answers';
import { ENGINES } from '@/lib/engines';
import { count, day } from '@/lib/format';
import type { DateRange } from '@/lib/params';

const labelStyle: CSSProperties = {
  display: 'grid',
  gap: 3,
  fontSize: 12,
  color: 'var(--muted-foreground)',
};

function Field({
  label,
  style,
  children,
}: {
  label: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <label style={{ ...labelStyle, ...style }}>
      {label}
      {children}
    </label>
  );
}

/**
 * The five filters of the list as a plain form: it sends its values in the
 * address and needs no script. The date range of the header stays in force.
 */
export function FilterForm({
  filters,
  range,
  engines,
  prompts,
  brands,
  days,
}: {
  filters: CallFilters;
  range: DateRange;
  engines: EngineId[];
  prompts: { id: number; text: string }[];
  brands: { id: number; name: string }[];
  /** The days that can be chosen, oldest first. */
  days: string[];
}) {
  return (
    <form
      method="get"
      action="/responses"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 10,
        alignItems: 'end',
        margin: '0 0 14px',
      }}
    >
      <Field label="Engine">
        <select name="engineId" defaultValue={filters.engineId ?? ''}>
          <option value="">All engines</option>
          {engines.map((id) => (
            <option key={id} value={id}>
              {ENGINES[id].name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Prompt" style={{ minWidth: 0 }}>
        <select
          name="promptId"
          defaultValue={filters.promptId ?? ''}
          style={{ width: 220 }}
        >
          <option value="">All prompts</option>
          {prompts.map((prompt) => (
            <option key={prompt.id} value={prompt.id}>
              {promptOption(prompt.text)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Brand named">
        <select name="brandId" defaultValue={filters.brandId ?? ''}>
          <option value="">Any brand</option>
          {brands.map((brand) => (
            <option key={brand.id} value={brand.id}>
              {brand.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Status">
        <select name="status" defaultValue={filters.status ?? ''}>
          <option value="">Any status</option>
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Day (UTC)">
        <select name="day" defaultValue={filters.day ?? ''}>
          <option value="">All days</option>
          {days.map((one) => (
            <option key={one} value={one}>
              {day(one)}
            </option>
          ))}
        </select>
      </Field>
      {range.from ? (
        <input type="hidden" name="from" value={range.from} />
      ) : null}
      {range.to ? <input type="hidden" name="to" value={range.to} /> : null}
      <button className="btn" type="submit">
        Apply
      </button>
      <Link
        href={withQuery('/responses', range)}
        style={{ fontSize: 13, padding: '6px 0' }}
      >
        Clear
      </Link>
    </form>
  );
}

/**
 * The line that repeats the filters in force, with how many calls match and a
 * link that removes each one.
 */
export function ActiveFilters({
  active,
  filters,
  range,
  total,
}: {
  active: ActiveFilter[];
  filters: CallFilters;
  range: DateRange;
  /** The calls that match, on all pages together. */
  total: number;
}) {
  if (active.length === 0) return null;
  return (
    <p style={{ margin: '0 0 12px', fontSize: 13 }}>
      Showing {count(total)} {total === 1 ? 'call' : 'calls'} filtered by:{' '}
      {active.map((filter, index) => (
        <span key={filter.key}>
          {index > 0 ? ' · ' : null}
          <b>{filter.label}</b>{' '}
          <Link
            className="cap"
            href={withQuery('/responses', {
              ...range,
              ...filters,
              [filter.key]: undefined,
            })}
            aria-label={`Remove the filter ${filter.label}`}
          >
            remove
          </Link>
        </span>
      ))}
    </p>
  );
}
