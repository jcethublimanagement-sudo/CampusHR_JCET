import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, LoaderCircle, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useScope } from '@/features/auth/hooks/useCan';
import { downloadCsv, parseCsv } from '@/lib/csv';
import { ApiError, apiRequest } from '@/services/api';
import { PERSONAL_GROUPS, type PersonalField } from '../api/personal-details';

type Row = Record<string, string>;

interface ImportResult {
  dryRun: boolean;
  /** Rows that can be saved, or were. */
  goodCount: number;
  skippedCount: number;
  errorCount: number;
  results: Array<{
    rowNumber: number;
    employeeCode: string;
    status: keyof typeof STATUS_LABELS;
    message: string;
  }>;
}

const STATUS_LABELS = {
  VALID: 'Ready',
  CREATED: 'Added',
  SAVED: 'Saved',
  SKIPPED_DUPLICATE: 'Skipped',
  ERROR: 'Error',
};
const MAX_ROWS = 300;

const EMPLOYEE_TEMPLATE = [
  'employeeCode,biometricPin,firstName,lastName,email,phone,departmentCode,designationName,employmentType,joiningDate,highestQualification,probationEndDate,contractEndDate,retirementDate',
  'JCET-CSE-101,101,Asha,Kulkarni,asha.kulkarni@jcethbl.edu.in,9845012345,CSE,Assistant Professor,PROBATIONARY,2026-08-01,M.Tech,2027-08-01,,',
  'JCET-ECE-102,102,Raghavendra,Patil,raghavendra.patil@jcethbl.edu.in,9845098765,ECE,Associate Professor,PERMANENT,2026-08-01,Ph.D,,,2045-05-31',
].join('\n');

const PERSONAL_FIELDS = PERSONAL_GROUPS.flatMap(({ fields }) => fields);
// No employee has this code, so the example can't overwrite anyone.
const PERSONAL_EXAMPLE: Row = {
  employeeCode: 'EXAMPLE-ROW',
  address: '"12, College Road, Hubballi"',
  dateOfBirth: '1985-06-14',
  gender: 'FEMALE',
  hasDisability: 'No',
};
const PERSONAL_COLUMNS = [
  'employeeCode',
  ...PERSONAL_FIELDS.map(({ name }) => name),
];
const PERSONAL_TEMPLATE = [
  PERSONAL_COLUMNS.join(','),
  PERSONAL_COLUMNS.map((column) => PERSONAL_EXAMPLE[column] ?? '').join(','),
].join('\n');

const withoutBlanks = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value));

async function importEmployees(rows: Row[], dryRun: boolean) {
  const { data } = (await apiRequest('/employees/bulk-import', {
    method: 'POST',
    body: { dryRun, rows: rows.map(withoutBlanks) },
  })) as { data: ImportResult & { validOrCreatedCount: number } };
  return { ...data, goodCount: data.validOrCreatedCount };
}

// Blank cells are sent too, so the server can check every column name.
async function importPersonal(rows: Row[], dryRun: boolean) {
  const { data } = (await apiRequest('/employees/personal-import', {
    method: 'POST',
    body: { dryRun, rows },
  })) as { data: ImportResult & { validOrSavedCount: number } };
  return { ...data, goodCount: data.validOrSavedCount, skippedCount: 0 };
}

function allowedValues({ name, type, options, hint }: PersonalField) {
  if (type === 'date') return 'YYYY-MM-DD';
  if (name === 'nonTeachingYears') return 'whole years, 0 to 60';
  if (!options) return hint ?? 'text';
  return (name === 'hasDisability' ? Object.values : Object.keys)(options).join(
    ', ',
  );
}

function PersonalHelp() {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p>
        Only filled cells are saved, and they replace what is there now. Blank
        cells change nothing. Rows are compared with the saved details only when
        you import, so a row that is ready can still be refused.
      </p>
      <p className="text-muted-foreground">
        Excel may rewrite dates when it opens the file. Format the date columns
        as text first.
      </p>
      <details className="rounded-lg border px-3">
        <summary className="min-h-11 cursor-pointer rounded-sm py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          What each column accepts
        </summary>
        <dl className="grid gap-x-4 gap-y-2 pb-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
          {PERSONAL_FIELDS.map((field) => (
            <div key={field.name} className="contents">
              <dt className="font-mono text-xs break-all sm:pt-0.5">
                {field.name}
              </dt>
              <dd className="text-muted-foreground">
                {field.label}: {allowedValues(field)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

function ImportPanel({
  template,
  templateName,
  help,
  send,
  onSaved,
  onClose,
}: {
  template: string;
  templateName: string;
  help?: React.ReactNode;
  send: (rows: Row[], dryRun: boolean) => Promise<ImportResult>;
  onSaved: (result: ImportResult) => void;
  onClose: () => void;
}) {
  const fileId = useId();
  const [file, setFile] = useState<{ name: string; rows: Row[] }>();
  const [result, setResult] = useState<ImportResult>();
  const [error, setError] = useState('');
  const runImport = useMutation({
    mutationFn: ({ rows, dryRun }: { rows: Row[]; dryRun: boolean }) =>
      send(rows, dryRun),
    onMutate: () => setError(''),
    onSuccess: (data) => {
      setResult(data);
      if (!data.dryRun) onSaved(data);
    },
    onError: (err) =>
      setError(
        err instanceof ApiError
          ? err.message
          : 'The import failed. Check your file and try again.',
      ),
  });

  async function choose(chosen: File) {
    setFile(undefined);
    setResult(undefined);
    setError('');
    try {
      const rows = parseCsv(await chosen.text());
      if (rows.length === 0) throw new Error('This file has no rows.');
      if (rows.length > MAX_ROWS) {
        throw new Error(
          `This file has ${rows.length} rows. Import at most ${MAX_ROWS} at a time.`,
        );
      }
      setFile({ name: chosen.name, rows });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the file.');
    }
  }
  const run = (dryRun: boolean) =>
    file && runImport.mutate({ rows: file.rows, dryRun });
  const isSaved = result?.dryRun === false;

  return (
    <div className="flex flex-col gap-4">
      {help}
      <Button
        type="button"
        variant="outline"
        className="self-start"
        onClick={() => downloadCsv(template, templateName)}
      >
        <Download />
        Download template
      </Button>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={fileId}>CSV file</Label>
        <Input
          id={fileId}
          type="file"
          className="py-2"
          accept=".csv,text/csv"
          disabled={runImport.isPending}
          // So choosing the same file again, once corrected, reads it again.
          onClick={(event) => {
            event.currentTarget.value = '';
          }}
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            if (chosen) void choose(chosen);
          }}
        />
        {file && (
          <p role="status" className="text-sm text-muted-foreground">
            {file.name}: {file.rows.length}{' '}
            {file.rows.length === 1 ? 'row' : 'rows'}.
            {!result && ' Check the file before you import it.'}
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {result && (
        <div className="flex flex-col gap-2">
          <div role="status" className="flex flex-wrap gap-2">
            <Badge variant="secondary">
              {isSaved ? 'Saved' : 'Ready'}: {result.goodCount}
            </Badge>
            {result.skippedCount > 0 && (
              <Badge variant="outline">
                Already here, skipped: {result.skippedCount}
              </Badge>
            )}
            <Badge variant={result.errorCount > 0 ? 'destructive' : 'outline'}>
              Errors: {result.errorCount}
            </Badge>
          </div>
          <ul
            // Scrolls, so the keyboard must reach it.
            tabIndex={0}
            aria-label="Result for each row"
            className="max-h-56 divide-y overflow-y-auto rounded-lg border text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {result.results.map((row) => (
              <li
                key={row.rowNumber}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 p-3 sm:grid-cols-[11rem_minmax(0,1fr)_auto]"
              >
                <span className="font-mono text-xs break-all sm:pt-0.5">
                  Row {row.rowNumber}: {row.employeeCode || '—'}
                </span>
                <span className="order-last col-span-2 break-words text-muted-foreground sm:order-none sm:col-span-1">
                  {row.message}
                </span>
                <Badge
                  variant={row.status === 'ERROR' ? 'destructive' : 'secondary'}
                >
                  {STATUS_LABELS[row.status]}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Close
        </Button>
        {!isSaved && (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={!file || runImport.isPending}
              onClick={() => run(true)}
            >
              {runImport.isPending && <LoaderCircle className="animate-spin" />}
              Check file
            </Button>
            <Button
              type="button"
              disabled={!result?.goodCount || runImport.isPending}
              onClick={() => run(false)}
            >
              <Upload />
              {result?.goodCount
                ? `Import ${result.goodCount} ${result.goodCount === 1 ? 'row' : 'rows'}`
                : 'Import'}
            </Button>
          </>
        )}
      </DialogFooter>
    </div>
  );
}

export function BulkImportEmployeesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const scopeOf = useScope();
  const canFillDetails =
    scopeOf('employee.read_sensitive') === 'all' &&
    scopeOf('employee.update') === 'all';
  const onClose = () => onOpenChange(false);

  const newStaff = (
    <ImportPanel
      template={EMPLOYEE_TEMPLATE}
      templateName="campushr-employees-template.csv"
      send={importEmployees}
      onSaved={({ goodCount }) => {
        void queryClient.invalidateQueries({ queryKey: ['employees'] });
        toast.success(`Employees added: ${goodCount}.`);
      }}
      onClose={onClose}
    />
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import from CSV</DialogTitle>
          <DialogDescription>
            Choose a file, check it, then import the rows without errors.
          </DialogDescription>
        </DialogHeader>
        {canFillDetails ? (
          <Tabs defaultValue="staff">
            <TabsList className="mb-2" aria-label="What to import">
              <TabsTrigger value="staff">New staff</TabsTrigger>
              <TabsTrigger value="personal">Personal details</TabsTrigger>
            </TabsList>
            <TabsContent value="staff">{newStaff}</TabsContent>
            <TabsContent value="personal">
              <ImportPanel
                template={PERSONAL_TEMPLATE}
                templateName="campushr-personal-details-template.csv"
                help={<PersonalHelp />}
                send={importPersonal}
                onSaved={({ goodCount }) => {
                  void queryClient.invalidateQueries({ queryKey: ['aishe'] });
                  toast.success(`Personal details saved: ${goodCount}.`);
                }}
                onClose={onClose}
              />
            </TabsContent>
          </Tabs>
        ) : (
          newStaff
        )}
      </DialogContent>
    </Dialog>
  );
}
