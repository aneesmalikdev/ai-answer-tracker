import type { MarkedSegment } from '@/lib/answers';

/**
 * The answer exactly as it is stored: monospace, line breaks kept, markdown
 * marks left as they are. Each place a tracked brand is named is marked, and
 * the first one carries the brand's position as a small number.
 */
export function AnswerText({ segments }: { segments: MarkedSegment[] }) {
  return (
    <pre className="raw">
      {segments.map((segment, index) =>
        segment.brandId === undefined ? (
          segment.text
        ) : (
          <mark key={index} className="bm" title={segment.name}>
            {segment.text}
            {segment.position === undefined ? null : (
              <sup>{segment.position}</sup>
            )}
          </mark>
        ),
      )}
    </pre>
  );
}
