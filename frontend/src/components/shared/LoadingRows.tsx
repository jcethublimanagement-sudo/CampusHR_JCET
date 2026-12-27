import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** Grey bars in the shape of the rows to come; `label` is read out. */
export function LoadingRows({
  label,
  rows = 4,
  className,
}: {
  label: string;
  rows?: number;
  className?: string;
}) {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className={cn('h-16 w-full', className)} />
      ))}
    </div>
  );
}
