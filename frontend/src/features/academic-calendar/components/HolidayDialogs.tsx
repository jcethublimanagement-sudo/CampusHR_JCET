import { useState } from 'react';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import {
  createRestrictedHoliday,
  importHolidays,
  updateRestrictedHoliday,
  type HolidayImportResult,
  type RestrictedHoliday,
} from '../api/academicCalendar';
import {
  AudienceField,
  CalendarFormDialog,
  CheckField,
  DateField,
  FormField,
  controlClass,
} from './CalendarFormDialog';

/** Adds a restricted holiday, or edits `holiday`. */
export function RestrictedHolidayDialog({
  holiday,
  onSaved,
  onClose,
}: {
  holiday?: RestrictedHoliday;
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [name, setName] = useState(holiday?.name ?? '');
  const [date, setDate] = useState(holiday?.date.slice(0, 10) ?? '');
  const [audience, setAudience] = useState(
    holiday?.eligibleEmployeeTypes ?? 'ALL',
  );
  const [active, setActive] = useState(holiday?.active ?? true);

  return (
    <CalendarFormDialog
      title={
        holiday ? 'Edit Restricted Holiday' : 'Add Restricted Holiday (RH)'
      }
      description="Staff can choose to take this day off. It stays a working day for everyone else."
      submitLabel="Save Restricted Holiday"
      onClose={onClose}
      onSubmit={async () => {
        const input = { name, date, eligibleEmployeeTypes: audience, active };
        await (holiday
          ? updateRestrictedHoliday(holiday.id, input)
          : createRestrictedHoliday(input));
        await onSaved();
      }}
    >
      <FormField label="Holiday Name *">
        {(id) => (
          <input
            id={id}
            type="text"
            required
            maxLength={200}
            placeholder="e.g. Varamahalakshmi Vrata"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={controlClass}
          />
        )}
      </FormField>
      <DateField label="Date" required value={date} onChange={setDate} />
      <AudienceField value={audience} onChange={setAudience} />
      {holiday && (
        <CheckField
          label="Staff can take this holiday"
          checked={active}
          onChange={setActive}
        />
      )}
    </CalendarFormDialog>
  );
}

/** "2027-01-26, Republic Day" lines as rows; the server checks each one. */
function parseLines(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [date = '', ...name] = line.split(',');
      return { date: date.trim(), name: name.join(',').trim() };
    });
}

/** Many holidays from one text box: check first, then save all of them. */
export function HolidayListDialog({
  onSaved,
  onClose,
}: {
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [dayType, setDayType] = useState<
    'PUBLIC_HOLIDAY' | 'RESTRICTED_HOLIDAY'
  >('PUBLIC_HOLIDAY');
  const [checked, setChecked] = useState<HolidayImportResult | null>(null);
  const rows = parseLines(text);
  const errors = checked?.results.filter(({ error }) => error).length ?? 0;
  const ready = checked !== null && errors === 0;

  return (
    <CalendarFormDialog
      title="Add Many Holidays"
      description="Type or paste one holiday on each line. Nothing is saved until every line is right."
      submitLabel={
        ready
          ? `Save ${rows.length} ${rows.length === 1 ? 'holiday' : 'holidays'}`
          : 'Check holidays'
      }
      canSubmit={rows.length > 0}
      className="p-6 sm:max-w-xl"
      onClose={onClose}
      onSubmit={async () => {
        const result = await importHolidays({ dryRun: !ready, dayType, rows });
        if (ready && result.savedCount > 0) {
          await onSaved();
          return;
        }
        setChecked(result);
        return false;
      }}
    >
      <FormField label="Kind of holiday">
        {(id) => (
          <select
            id={id}
            value={dayType}
            onChange={(event) => {
              setDayType(event.target.value as typeof dayType);
              setChecked(null);
            }}
            className={controlClass}
          >
            <option value="PUBLIC_HOLIDAY">
              Public holidays (college closed)
            </option>
            <option value="RESTRICTED_HOLIDAY">
              Restricted holidays (optional)
            </option>
          </select>
        )}
      </FormField>
      <FormField label="Holidays, one per line: YYYY-MM-DD, name">
        {(id) => (
          <textarea
            id={id}
            rows={8}
            required
            spellCheck={false}
            placeholder={'2027-01-26, Republic Day\n2027-05-01, May Day'}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setChecked(null);
            }}
            className={`${controlClass} font-mono`}
          />
        )}
      </FormField>
      <div role="status" className="space-y-2 text-sm">
        {checked && (
          <>
            <p className="font-medium">
              {errors > 0
                ? `Fix ${errors} ${errors === 1 ? 'line' : 'lines'} and check again. Nothing was saved.`
                : 'All lines are right. Save them to publish.'}
            </p>
            <ol className="max-h-56 divide-y divide-border overflow-auto rounded-lg border border-border">
              {checked.results.map((row, index) => (
                <li key={index} className="flex gap-2 px-3 py-2">
                  {row.error ? (
                    <TriangleAlert
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-negative-ink"
                    />
                  ) : (
                    <CheckCircle2
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-positive-ink"
                    />
                  )}
                  <span className="min-w-0 break-words">
                    <span className="tabular-nums">{row.date || '—'}</span>{' '}
                    {row.name}
                    {row.error && (
                      <span className="block text-negative-ink">
                        Line {index + 1}: {row.error}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </CalendarFormDialog>
  );
}
