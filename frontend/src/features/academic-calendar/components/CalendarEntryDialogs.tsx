import { useState } from 'react';
import {
  createCalendarDay,
  createCalendarRange,
  updateCalendarDay,
  type CalendarDay,
  type CalendarDayType,
} from '../api/academicCalendar';
import {
  audienceByDefault,
  hasFixedWorkingStatus,
  worksByDefault,
} from '../utils/dayTypes';
import {
  AudienceField,
  CalendarFormDialog,
  CheckField,
  DateField,
  FormField,
  controlClass,
} from './CalendarFormDialog';

const SINGLE_TYPES: [CalendarDayType, string][] = [
  ['PUBLIC_HOLIDAY', 'Public Holiday (Non-working)'],
  ['RESTRICTED_HOLIDAY', 'Restricted Holiday (Optional)'],
  ['SPECIAL_WORKING_DAY', 'Special Working Day (Overrides weekly off)'],
  ['INSTITUTIONAL_EVENT', 'Institutional Event'],
  ['ACADEMIC_EVENT', 'Academic Event'],
  ['EXAMINATION', 'Examination'],
  ['VACATION', 'Vacation'],
  ['WEEKLY_OFF', 'Weekly Off'],
];
const RANGE_TYPES: [CalendarDayType, string][] = [
  ['VACATION', 'Vacation'],
  ['EXAMINATION', 'Examination Period'],
  ['ACADEMIC_EVENT', 'Academic Period'],
  ['INSTITUTIONAL_EVENT', 'Institutional Event'],
  ['PUBLIC_HOLIDAY', 'College Closed (Holidays)'],
];

const defaultsFor = (dayType: CalendarDayType) => ({
  dayType,
  isWorkingDay: worksByDefault(dayType),
  appliesToEmployeeType: audienceByDefault(dayType),
});

type Details = ReturnType<typeof defaultsFor>;

function DetailFields({
  value,
  onChange,
  typeLabel,
  types,
}: {
  value: Details;
  onChange: (value: Details) => void;
  typeLabel: string;
  types: [CalendarDayType, string][];
}) {
  return (
    <>
      <FormField label={typeLabel}>
        {(id) => (
          <select
            id={id}
            value={value.dayType}
            onChange={(event) =>
              onChange(defaultsFor(event.target.value as CalendarDayType))
            }
            className={controlClass}
          >
            {types.map(([type, label]) => (
              <option key={type} value={type}>
                {label}
              </option>
            ))}
          </select>
        )}
      </FormField>
      <AudienceField
        value={value.appliesToEmployeeType}
        onChange={(appliesToEmployeeType) =>
          onChange({ ...value, appliesToEmployeeType })
        }
      />
      {hasFixedWorkingStatus(value.dayType) ? (
        <p className="text-xs text-muted-foreground">
          {value.dayType === 'RESTRICTED_HOLIDAY'
            ? 'This stays a working day. Only people who take it are away.'
            : value.dayType === 'SPECIAL_WORKING_DAY'
              ? 'This is a working day, even on a weekly off.'
              : 'Nobody works on this day.'}
        </p>
      ) : (
        <CheckField
          label="People work, except on weekly offs"
          checked={value.isWorkingDay}
          onChange={(isWorkingDay) => onChange({ ...value, isWorkingDay })}
        />
      )}
    </>
  );
}

/** Adds one date, or edits `day`. */
export function CalendarEntryDialog({
  day,
  onSaved,
  onClose,
}: {
  day?: CalendarDay;
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [date, setDate] = useState(day?.date.slice(0, 10) ?? '');
  const [title, setTitle] = useState(day?.title ?? '');
  const [description, setDescription] = useState(day?.description ?? '');
  const [details, setDetails] = useState<Details>(
    day
      ? {
          dayType: day.dayType,
          isWorkingDay: day.isWorkingDay,
          appliesToEmployeeType: day.appliesToEmployeeType ?? 'ALL',
        }
      : defaultsFor('PUBLIC_HOLIDAY'),
  );
  const types: [CalendarDayType, string][] =
    day?.dayType === 'WORKING_DAY'
      ? [...SINGLE_TYPES, ['WORKING_DAY', 'Working Day']]
      : SINGLE_TYPES;

  return (
    <CalendarFormDialog
      title={day ? 'Edit Calendar Entry' : 'Add Calendar Entry'}
      description={
        day
          ? 'This changes one date only.'
          : 'Add a holiday, event or special working day.'
      }
      submitLabel="Save Entry"
      onClose={onClose}
      onSubmit={async () => {
        const input = {
          date,
          title,
          description: description || null,
          ...details,
        };
        await (day
          ? updateCalendarDay(day.id, input)
          : createCalendarDay(input));
        await onSaved();
      }}
    >
      <DateField label="Date" required value={date} onChange={setDate} />
      <DetailFields
        typeLabel="Day Classification *"
        types={types}
        value={details}
        onChange={setDetails}
      />
      <FormField label="Title / Name *">
        {(id) => (
          <input
            id={id}
            type="text"
            required
            maxLength={200}
            placeholder="e.g. Kannada Rajyotsava"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className={controlClass}
          />
        )}
      </FormField>
      <FormField label="Description">
        {(id) => (
          <textarea
            id={id}
            rows={2}
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className={controlClass}
          />
        )}
      </FormField>
    </CalendarFormDialog>
  );
}

export function CalendarRangeDialog({
  onSaved,
  onClose,
}: {
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState(defaultsFor('VACATION'));

  return (
    <CalendarFormDialog
      title="Date-Range Calendar Entry"
      description="Add a vacation, exam period or other run of dates."
      submitLabel="Create Range Entries"
      onClose={onClose}
      onSubmit={async () => {
        await createCalendarRange({ startDate, endDate, title, ...details });
        await onSaved();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <DateField
          label="Start Date"
          required
          value={startDate}
          onChange={setStartDate}
        />
        <DateField
          label="End Date"
          required
          value={endDate}
          onChange={setEndDate}
        />
      </div>
      <DetailFields
        typeLabel="Type *"
        types={RANGE_TYPES}
        value={details}
        onChange={setDetails}
      />
      <FormField label="Title *">
        {(id) => (
          <input
            id={id}
            type="text"
            required
            maxLength={200}
            placeholder="e.g. Winter vacation"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className={controlClass}
          />
        )}
      </FormField>
    </CalendarFormDialog>
  );
}
