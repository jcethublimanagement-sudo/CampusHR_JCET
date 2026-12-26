import { Button } from '@/components/ui/button';

export function Pager({
  page,
  totalPages,
  total,
  noun,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  /** What is counted, in the plural, such as "events". */
  noun: string;
  onPageChange: (page: number) => void;
}) {
  if (totalPages <= 1 && page <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground tabular-nums">
      <span>
        Page {page} of {totalPages} ({total} {noun})
      </span>
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
