import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { UploadCloud, RefreshCw, Copy, Check } from 'lucide-react';
import { toast } from 'sonner';
import { showCampusTime } from '@/lib/campusDate';
import {
  getBiometricDevices,
  getBiometricStats,
  importBiometricRows,
  type AttendanceStatusKey,
  type BiometricImportResult,
} from '../api/attendance';
import {
  campusClock,
  campusDateTime,
  campusToday,
} from '../api/attendance-summary';

interface BiometricSyncModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BiometricSyncModal({
  open,
  onOpenChange,
}: BiometricSyncModalProps) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'terminals' | 'import'>(
    'terminals',
  );
  const [copiedKey, setCopiedKey] = useState(false);
  const [csvContent, setCsvContent] = useState('');
  const [syncResult, setSyncResult] = useState<BiometricImportResult | null>(
    null,
  );

  // 1. Fetch devices
  const {
    data: devices,
    isLoading: devicesLoading,
    isError: devicesFailed,
    refetch: refetchDevices,
  } = useQuery({
    queryKey: ['biometric', 'devices'],
    queryFn: getBiometricDevices,
    enabled: open,
  });

  // 2. Fetch stats
  const { data: stats, refetch: refetchStats } = useQuery({
    queryKey: ['biometric', 'stats'],
    queryFn: getBiometricStats,
    enabled: open,
  });

  // 3. Batch file import mutation
  const importMutation = useMutation({
    // The last file's result says nothing about this one.
    onMutate: () => setSyncResult(null),
    mutationFn: async (text: string) => {
      const lines = text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('employeeCode'));

      if (!lines.length) {
        throw new Error('Please enter at least one attendance row.');
      }

      const rows = lines.map((line) => {
        const parts = line.split(',').map((p) => p.trim());
        const [employeeCode, date, checkIn, checkOut, status, notes] = parts;
        return {
          employeeCode,
          date,
          checkIn: checkIn || undefined,
          checkOut: checkOut || undefined,
          status: (status || undefined) as AttendanceStatusKey | undefined,
          notes: notes || 'Log file import',
        };
      });

      return importBiometricRows({
        deviceId: 'CSV_BATCH_INGEST',
        rows,
      });
    },
    onSuccess: (data) => {
      setSyncResult(data);
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
      queryClient.invalidateQueries({ queryKey: ['biometric'] });
      toast.success(`Saved ${data.recordsCreatedOrUpdated} attendance row(s).`);
      setCsvContent('');
    },
    onError: (err: Error) => {
      toast.error(`Import failed: ${err.message}`);
    },
  });

  const handleCopyAdmsHost = () => {
    navigator.clipboard.writeText(window.location.host);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
    toast.success('eSSL ADMS server host copied to clipboard.');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) setCsvContent(content);
    };
    reader.readAsText(file);
    toast.info(`Loaded file: ${file.name}`);
  };

  const loadSampleCsv = () => {
    const today = campusToday();
    const time = (clock: string) => campusDateTime(today, clock);
    const sample = [
      'employeeCode,date,checkIn,checkOut,status,notes',
      `EXAMPLE-001,${today},${time('08:58')},${time('17:15')},PRESENT,Full day`,
      `EXAMPLE-002,${today},${time('09:22')},${time('17:05')},LATE,Traffic delay`,
      `EXAMPLE-003,${today},${time('09:02')},${time('13:00')},HALF_DAY,Left at lunch`,
    ].join('\n');
    setCsvContent(sample);
    toast.info('Sample biometric CSV data inserted.');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Biometric Machine Sync & Devices</DialogTitle>
          <DialogDescription>
            See when each machine was last heard from, set up a machine, or
            import a log file.
          </DialogDescription>
        </DialogHeader>

        {/* Sync Summary Banner */}
        <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
          <div>
            <span className="block text-xs text-muted-foreground">
              Biometric check-ins today
            </span>
            <span className="text-xl font-semibold tabular-nums text-foreground">
              {stats?.todayBiometricCount ?? '—'}
            </span>
          </div>
          <div>
            <span className="block text-xs text-muted-foreground">
              Last machine record today
            </span>
            <span className="text-sm font-medium tabular-nums text-foreground">
              {!stats
                ? '—'
                : stats.lastSyncTime
                  ? campusClock(stats.lastSyncTime)
                  : 'None yet'}
            </span>
          </div>
        </div>

        {/* Sync Result Feedback Banner */}
        {syncResult && (
          <div className="rounded-lg border bg-card p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">
                Import complete
              </span>
              <StatusBadge status="Active" label="Imported" />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Processed{' '}
              <span className="font-medium tabular-nums text-foreground">
                {syncResult.importedCount}
              </span>{' '}
              record(s), saved {syncResult.recordsCreatedOrUpdated}.
              {syncResult.skippedCount > 0 &&
                ` Kept ${syncResult.skippedCount} as they were: on duty, on leave, entered by HR or already up to date.`}
              {syncResult.outsideDatesCount > 0 &&
                ` Skipped ${syncResult.outsideDatesCount} dated in the future or before attendance starts.`}
              {syncResult.ownCount > 0 &&
                ` Skipped ${syncResult.ownCount} of your own: someone else has to import them.`}
              {syncResult.unmatchedCount > 0 && (
                <span className="ml-1 text-destructive">
                  ({syncResult.unmatchedCount} unmatched codes:{' '}
                  {syncResult.unmatchedCodes.join(', ')})
                </span>
              )}
            </p>
            {Boolean(syncResult.rejectedRows?.length) && (
              <div className="mt-2 text-xs text-destructive">
                <p>Not saved, because the times cannot be right:</p>
                <ul className="mt-1 max-h-32 list-disc overflow-y-auto pl-4">
                  {syncResult.rejectedRows?.map((row, index) => (
                    <li key={index}>
                      {row.employeeCode}, {row.date}: {row.problem}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Tabs */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'terminals' | 'import')}
        >
          <TabsList className="grid grid-cols-2">
            <TabsTrigger value="terminals">
              Machines{devices ? ` (${devices.length})` : ''}
            </TabsTrigger>
            <TabsTrigger value="import">Import a file</TabsTrigger>
          </TabsList>

          {/* TAB 1: TERMINALS & LIVE SYNC */}
          <TabsContent value="terminals" className="space-y-4 pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                Machines this server accepts punches from
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    refetchDevices();
                    refetchStats();
                  }}
                  disabled={devicesLoading}
                >
                  <RefreshCw className="size-3.5" />
                  Refresh
                </Button>
              </div>
            </div>

            {devicesFailed ? (
              <p role="alert" className="text-sm text-destructive">
                The machines could not be loaded. Use Refresh to try again.
              </p>
            ) : devicesLoading ? (
              <p role="status" className="text-sm text-muted-foreground">
                Loading machines…
              </p>
            ) : devices?.length === 0 ? (
              <p className="rounded-lg border p-3 text-sm text-muted-foreground">
                No machines are allowed yet. Ask your administrator to add each
                machine&apos;s serial number on the server.
              </p>
            ) : (
              <ul className="grid gap-2.5 sm:grid-cols-2">
                {devices?.map(({ serialNumber, lastContactAt }) => (
                  <li
                    key={serialNumber}
                    className="rounded-lg border bg-card p-3"
                  >
                    <div className="font-mono text-sm font-medium text-foreground">
                      {serialNumber}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {lastContactAt
                        ? `Last heard from ${showCampusTime(lastContactAt)}`
                        : 'Never connected'}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            {/* eSSL ADMS Cloud Push Instructions */}
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  eSSL ADMS Direct Push (Cloud Server Settings)
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleCopyAdmsHost}
                  className="h-7 text-xs"
                >
                  {copiedKey ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  Copy Host
                </Button>
              </div>
              <p className="leading-relaxed text-muted-foreground">
                On the eSSL machine (Comm → Cloud Server Settings), enable
                Domain Name and point it directly to this CampusHR server. Map
                each staff member’s machine User ID in their employee profile
                under Biometric PIN.
              </p>
              <div className="overflow-x-auto rounded border bg-background p-2 font-mono text-[11px] text-foreground">
                Server Address: {window.location.host}
                <br />
                Server Port: 443 (HTTPS) · Endpoint: /iclock/cdata
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: CSV/DAT LOG FILE IMPORT */}
          <TabsContent value="import" className="space-y-4 pt-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="attendance-file"
                  className="text-xs font-medium text-foreground"
                >
                  Upload CSV file
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={loadSampleCsv}
                  className="h-7 text-xs text-primary"
                >
                  Fill Sample Template
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <Input
                  id="attendance-file"
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleFileUpload}
                  className="text-xs cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">
                  Format: employeeCode, date, checkIn, checkOut, status, notes
                </span>
                <Textarea
                  aria-label="Attendance rows to import"
                  placeholder="EXAMPLE-001, 2026-11-04, 2026-11-04T09:00:00+05:30, 2026-11-04T17:15:00+05:30, PRESENT, Full day"
                  value={csvContent}
                  onChange={(e) => setCsvContent(e.target.value)}
                  rows={6}
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCsvContent('')}
                disabled={!csvContent}
              >
                Clear
              </Button>
              <Button
                size="sm"
                onClick={() => importMutation.mutate(csvContent)}
                disabled={!csvContent || importMutation.isPending}
                className="bg-primary text-primary-foreground"
              >
                {importMutation.isPending ? (
                  <RefreshCw className="h-3.5 w-3.5 mr-1 animate-spin" />
                ) : (
                  <UploadCloud className="h-3.5 w-3.5 mr-1" />
                )}
                Ingest Attendance Rows
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
