import { useState } from 'react';
import {
  createAcademicYear,
  createSemester,
  updateAcademicYear,
  updateSemester,
  type AcademicYear,
  type Semester,
} from '../api/academicCalendar';
import {
  CalendarFormDialog,
  CheckField,
  DateField,
  FormField,
  controlClass,
} from './CalendarFormDialog';

const day = (iso: string | null | undefined) => iso?.slice(0, 10) ?? '';

/** Adds an academic year, or edits `year`. */
export function AcademicYearDialog({
  year,
  onSaved,
  onClose,
}: {
  year?: AcademicYear;
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    name: year?.name ?? '',
    startDate: day(year?.startDate),
    endDate: day(year?.endDate),
    isCurrent: false,
  });
  return (
    <CalendarFormDialog
      title={year ? 'Edit Academic Year' : 'Create Academic Year'}
      description="Every calendar date belongs to the year that covers it."
      submitLabel={year ? 'Save Year' : 'Create Year'}
      onClose={onClose}
      onSubmit={async () => {
        const { isCurrent, ...details } = form;
        await (year
          ? updateAcademicYear(year.id, details)
          : createAcademicYear({ ...details, isCurrent }));
        await onSaved();
      }}
    >
      <FormField label="Year Name *">
        {(id) => (
          <input
            id={id}
            type="text"
            required
            placeholder="e.g. 2026–27"
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            className={controlClass}
          />
        )}
      </FormField>
      <div className="grid grid-cols-2 gap-2">
        <DateField
          label="Start Date"
          required
          value={form.startDate}
          onChange={(startDate) => setForm({ ...form, startDate })}
        />
        <DateField
          label="End Date"
          required
          value={form.endDate}
          onChange={(endDate) => setForm({ ...form, endDate })}
        />
      </div>
      {!year && (
        <CheckField
          label="Mark as the current academic year"
          checked={form.isCurrent}
          onChange={(isCurrent) => setForm({ ...form, isCurrent })}
        />
      )}
    </CalendarFormDialog>
  );
}

/** Adds a semester, or edits `semester`. */
export function SemesterDialog({
  semester,
  academicYears,
  onSaved,
  onClose,
}: {
  semester?: Semester;
  academicYears: AcademicYear[];
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    academicYearId:
      semester?.academicYearId ??
      (academicYears.find((year) => year.isCurrent) ?? academicYears[0])?.id ??
      '',
    name: semester?.name ?? '',
    type: semester?.type ?? ('ODD' as const),
    startDate: day(semester?.startDate),
    endDate: day(semester?.endDate),
    teachingStartDate: day(semester?.teachingStartDate),
    teachingEndDate: day(semester?.teachingEndDate),
    examStartDate: day(semester?.examStartDate),
    examEndDate: day(semester?.examEndDate),
    isCurrent: false,
  });
  const dates = [
    ['startDate', 'Start Date'],
    ['endDate', 'End Date'],
    ['teachingStartDate', 'Teaching starts'],
    ['teachingEndDate', 'Teaching ends'],
    ['examStartDate', 'Exams start'],
    ['examEndDate', 'Exams end'],
  ] as const;

  return (
    <CalendarFormDialog
      title={semester ? 'Edit Semester' : 'Create Semester'}
      description="Teaching and exam dates are optional."
      submitLabel={semester ? 'Save Semester' : 'Create Semester'}
      onClose={onClose}
      onSubmit={async () => {
        const { academicYearId, isCurrent, ...rest } = form;
        const details = {
          ...rest,
          teachingStartDate: rest.teachingStartDate || null,
          teachingEndDate: rest.teachingEndDate || null,
          examStartDate: rest.examStartDate || null,
          examEndDate: rest.examEndDate || null,
        };
        await (semester
          ? updateSemester(semester.id, details)
          : createSemester({ ...details, academicYearId, isCurrent }));
        await onSaved();
      }}
    >
      <FormField label="Semester Name *">
        {(id) => (
          <input
            id={id}
            type="text"
            required
            placeholder="e.g. Odd Semester 2026–27"
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            className={controlClass}
          />
        )}
      </FormField>
      <div className="grid grid-cols-2 gap-2">
        <FormField label="Type *">
          {(id) => (
            <select
              id={id}
              value={form.type}
              onChange={(event) =>
                setForm({ ...form, type: event.target.value as 'ODD' | 'EVEN' })
              }
              className={controlClass}
            >
              <option value="ODD">Odd Semester</option>
              <option value="EVEN">Even Semester</option>
            </select>
          )}
        </FormField>
        {!semester && (
          <FormField label="Academic Year *">
            {(id) => (
              <select
                id={id}
                required
                value={form.academicYearId}
                onChange={(event) =>
                  setForm({ ...form, academicYearId: event.target.value })
                }
                className={controlClass}
              >
                {academicYears.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {dates.map(([key, label]) => (
          <DateField
            key={key}
            label={label}
            required={key === 'startDate' || key === 'endDate'}
            value={form[key]}
            onChange={(value) => setForm({ ...form, [key]: value })}
          />
        ))}
      </div>
      {!semester && (
        <CheckField
          label="Mark as the current semester"
          checked={form.isCurrent}
          onChange={(isCurrent) => setForm({ ...form, isCurrent })}
        />
      )}
    </CalendarFormDialog>
  );
}
