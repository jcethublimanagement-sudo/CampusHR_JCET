import { parseCsv } from '../../../lib/csv.ts';
import type { AttendanceStatusKey } from './attendance';

export const IMPORT_COLUMNS = 'employeeCode,date,checkIn,checkOut,status,notes';

/** Attendance rows from pasted or uploaded CSV. The heading line is optional. */
export function readAttendanceRows(text: string) {
  const body = text.replace(/^\s*"?employeeCode.*(\r?\n|\r|$)/, '');
  return parseCsv(`${IMPORT_COLUMNS}\n${body}`).map((row) => ({
    employeeCode: row.employeeCode ?? '',
    date: row.date ?? '',
    checkIn: row.checkIn || undefined,
    checkOut: row.checkOut || undefined,
    status: (row.status || undefined) as AttendanceStatusKey | undefined,
    notes: row.notes || 'Log file import',
  }));
}
