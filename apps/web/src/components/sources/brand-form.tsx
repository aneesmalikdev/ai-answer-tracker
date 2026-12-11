import type { DateRange } from '@/lib/params';

/**
 * Chooses the answers the page counts: all of them, or the ones that name one
 * brand. A plain form, so it works without a script; it keeps the date range.
 */
export function BrandForm({
  brands,
  brandId,
  range,
}: {
  /** Every tracked brand, in the order the list shows them. */
  brands: { id: number; name: string }[];
  /** The brand the page is narrowed to now. */
  brandId?: number;
  range: DateRange;
}) {
  return (
    <form
      method="get"
      action="/sources"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px 12px',
        alignItems: 'center',
        margin: '0 0 6px',
      }}
    >
      <label className="cap" htmlFor="sources-brand">
        Counted over
      </label>
      <select id="sources-brand" name="brandId" defaultValue={brandId ?? ''}>
        <option value="">All answers</option>
        {brands.map((brand) => (
          <option key={brand.id} value={brand.id}>
            Answers that name {brand.name}
          </option>
        ))}
      </select>
      {range.from ? (
        <input type="hidden" name="from" value={range.from} />
      ) : null}
      {range.to ? <input type="hidden" name="to" value={range.to} /> : null}
      <button type="submit" className="btn">
        Apply
      </button>
    </form>
  );
}
