import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Search } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/shared/EmptyState';
import { Pager } from '@/components/shared/Pager';
import { LoadingRows } from '@/components/shared/LoadingRows';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTransition } from '@/components/shared/PageTransition';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiRequest } from '@/services/api';

interface AuditLogItem {
  id: string;
  actorUserId: string | null;
  actorName: string;
  actorEmail: string | null;
  action: string;
  resource: string;
  resourceId: string;
  beforeJson: unknown;
  afterJson: unknown;
  ip: string | null;
  createdAt: string;
}

interface AuditLogsResponse {
  data: AuditLogItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    resources: string[];
  };
}

// Matches the server's cap in audit-logs.routes.ts.
const CSV_ROW_LIMIT = 5000;

export default function AuditLogsPage() {
  const [resource, setResource] = useState('ALL');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // The file holds exactly what the page is filtered to.
  function filterParams() {
    const params = new URLSearchParams();
    if (resource !== 'ALL') params.set('resource', resource);
    if (search.trim()) params.set('search', search.trim());
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return params;
  }

  const query = useQuery({
    queryKey: ['audit-logs', { resource, search, from, to, page }],
    queryFn: async () => {
      const params = filterParams();
      params.set('page', String(page));
      params.set('limit', '40');
      return (await apiRequest(
        `/audit-logs?${params.toString()}`,
      )) as AuditLogsResponse;
    },
    placeholderData: keepPreviousData,
  });

  async function handleExportCsv() {
    try {
      const params = filterParams();
      params.set('format', 'csv');
      const blob = (await apiRequest(`/audit-logs?${params.toString()}`, {
        responseType: 'blob',
      })) as Blob;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'campushr-audit-logs.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Could not export audit logs.');
    }
  }

  const items = query.data?.data ?? [];
  const meta = query.data?.meta;

  return (
    <PageTransition>
      <PageHeader
        title="Audit trail"
        description="Chronological log of administrative, HR, leave, and configuration actions."
        action={
          <Button variant="outline" onClick={() => void handleExportCsv()}>
            <Download />
            Export CSV
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search audit logs"
            placeholder="Filter by action, resource, or record ID…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="pl-9"
          />
        </div>
        <Select
          value={resource}
          onValueChange={(v) => {
            setResource(v);
            setPage(1);
          }}
        >
          <SelectTrigger
            className="w-full sm:w-48"
            aria-label="Filter by resource"
          >
            <SelectValue placeholder="All resources" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All resources</SelectItem>
            {(meta?.resources ?? []).map((res) => (
              <SelectItem key={res} value={res}>
                {res}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <Label htmlFor="audit-from">From</Label>
          <Input
            id="audit-from"
            type="date"
            className="w-auto"
            value={from}
            max={to || undefined}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="audit-to">To</Label>
          <Input
            id="audit-to"
            type="date"
            className="w-auto"
            value={to}
            min={from || undefined}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>

      {meta && meta.total > CSV_ROW_LIMIT && (
        <p role="status" className="mb-4 text-sm text-muted-foreground">
          {meta.total.toLocaleString('en-IN')} events match. Export CSV saves
          only the newest {CSV_ROW_LIMIT.toLocaleString('en-IN')}. Choose dates
          to export older events.
        </p>
      )}

      {query.isLoading ? (
        <LoadingRows label="Loading events…" rows={8} />
      ) : query.isError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
        >
          Could not load audit logs.
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No matching audit events"
          description="Clear the search text and dates, or select All resources, to view recorded events."
        />
      ) : (
        <Card
          aria-busy={query.isPlaceholderData}
          className="divide-y overflow-hidden py-0 transition-opacity aria-busy:opacity-60"
        >
          {items.map((item) => {
            const expanded = expandedId === item.id;
            const hasPayload = Boolean(item.beforeJson || item.afterJson);
            return (
              <div key={item.id} className="px-4 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{item.action}</Badge>
                    <span className="text-xs font-medium text-foreground">
                      {item.resource}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {item.resourceId}
                    </span>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {new Date(item.createdAt).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {item.actorName}
                    {item.actorEmail ? ` · ${item.actorEmail}` : ''}
                    {item.ip ? ` · ${item.ip}` : ''}
                  </span>
                  {hasPayload && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setExpandedId(expanded ? null : item.id)}
                    >
                      {expanded ? 'Hide payload' : 'Inspect payload'}
                    </Button>
                  )}
                </div>
                {expanded && hasPayload && (
                  <pre className="mt-2 max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-[11px] text-foreground">
                    {JSON.stringify(
                      { before: item.beforeJson, after: item.afterJson },
                      null,
                      2,
                    )}
                  </pre>
                )}
              </div>
            );
          })}
        </Card>
      )}

      {meta && (
        <Pager
          page={page}
          totalPages={meta.totalPages}
          total={meta.total}
          noun="events"
          onPageChange={setPage}
        />
      )}
    </PageTransition>
  );
}
