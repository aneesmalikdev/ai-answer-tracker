import type { ReactNode } from 'react';
import { Card, CardContent } from '@/components/ui/card';

/** One number with its label and, under it, what it was measured on. */
export function StatTile({
  label,
  value,
  sample,
}: {
  label: string;
  value: ReactNode;
  sample?: ReactNode;
}) {
  return (
    <Card size="sm">
      <CardContent className="space-y-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold">{value}</p>
        {sample ? (
          <p className="text-xs text-muted-foreground">{sample}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
