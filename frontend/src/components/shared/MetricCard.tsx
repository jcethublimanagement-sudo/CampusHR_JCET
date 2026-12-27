import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardHeader, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

/** A bar as tall as the number that is coming, so nothing moves. */
export function NumberOrSkeleton({
  loading,
  children,
}: {
  loading: boolean;
  children: ReactNode;
}) {
  if (!loading) return children;
  return (
    <>
      <Skeleton className="inline-block h-[0.75em] w-[1.75em] align-baseline" />
      <span className="sr-only">Loading</span>
    </>
  );
}

export function MetricCard({
  label,
  value,
  detail,
  href,
  loading = false,
}: {
  label: string;
  value: number | string;
  detail: string;
  href?: string;
  loading?: boolean;
}) {
  const metric = (
    <Card className="metric-card h-full ring-0">
      <CardHeader>
        <h2 className="metric-label">{label}</h2>
      </CardHeader>
      <CardContent>
        <div className="metric-value">
          <NumberOrSkeleton loading={loading}>{value}</NumberOrSkeleton>
        </div>
        <p className="metric-detail">{detail}</p>
      </CardContent>
    </Card>
  );

  return href ? (
    <Link
      to={href}
      className="block h-full rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {metric}
    </Link>
  ) : (
    metric
  );
}
