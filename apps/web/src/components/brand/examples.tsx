import type { BrandDetailResponse } from '@tracker/core';
import Link from 'next/link';
import { EngineName } from '@/components/engine-name';
import { Section } from '@/components/section';
import { day } from '@/lib/format';

/**
 * The newest answers that name the brand: the line where it first appears,
 * as the engine returned it, with a link to the whole answer.
 */
export function BrandExamples({
  examples,
}: {
  examples: BrandDetailResponse['examples'];
}) {
  return (
    <Section
      title="Example mentions"
      description="The line of the answer where the brand first appears, exactly as the engine returned it, markdown marks included."
    >
      {examples.length > 0 ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,340px),1fr))',
            gap: '10px 16px',
          }}
        >
          {examples.map((example) => (
            <div key={example.responseId} className="tile">
              <p
                className="mono"
                style={{
                  margin: '0 0 8px',
                  fontSize: 12.5,
                  lineHeight: 1.6,
                  overflowWrap: 'anywhere',
                }}
              >
                {example.snippet}
              </p>
              <p className="cap" style={{ margin: 0 }}>
                <EngineName id={example.engineId} /> · {day(example.day)} ·
                position {example.position} ·{' '}
                <Link href={`/responses/${example.responseId}`}>
                  Answer {example.responseId}
                </Link>
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="cap" style={{ margin: 0 }}>
          No answer in this date range names it.
        </p>
      )}
    </Section>
  );
}
