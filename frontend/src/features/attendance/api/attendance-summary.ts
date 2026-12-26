import type { AttendanceRecord } from './attendance';

type Page<T> = {
  data: T[];
  meta: { page: number; total: number; totalPages: number };
};

/** One person's day. Worked-out days have no id, so rows are known by this. */
export const attendanceDayKey = (
  row: Pick<AttendanceRecord, 'employeeId' | 'date'>,
) => `${row.employeeId}:${row.date.slice(0, 10)}`;

/** Today at the college, whatever time zone the device is in. */
export const campusToday = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** A campus clock time on a date, as the UTC time the server accepts. */
export const campusDateTime = (date: string, time: string) =>
  new Date(`${date}T${time}:00+05:30`).toISOString();

/** A stored time on the campus clock. */
export const campusClock = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

export async function collectAttendancePages<
  T extends Pick<AttendanceRecord, 'employeeId' | 'date'>,
>(
  fetchPage: (page: number) => Promise<Page<T>>,
  signal?: AbortSignal,
): Promise<T[]> {
  const rows = new Map<string, T>();
  let expected: Page<T>['meta'] | undefined;
  let pageNumber = 1;

  do {
    signal?.throwIfAborted();
    const { data, meta } = await fetchPage(pageNumber);
    signal?.throwIfAborted();
    expected ??= meta;
    if (
      meta.page !== pageNumber ||
      meta.total !== expected.total ||
      meta.totalPages !== expected.totalPages
    ) {
      throw new Error('Attendance changed while loading. Please try again.');
    }
    for (const row of data) rows.set(attendanceDayKey(row), row);
    pageNumber++;
  } while (pageNumber <= expected.totalPages);

  if (rows.size !== expected.total) {
    throw new Error('Attendance records could not be loaded completely.');
  }
  return Array.from(rows.values());
}

export function summarizeAttendance(rows: Pick<AttendanceRecord, 'status'>[]) {
  let present = 0;
  let absent = 0;
  let onLeave = 0;
  let late = 0;
  let halfDay = 0;
  let onDuty = 0;
  let notPunched = 0;
  for (const { status } of rows) {
    if (status === 'PRESENT' || status === 'LATE') present++;
    if (status === 'LATE') late++;
    if (status === 'ABSENT') absent++;
    if (status === 'ON_LEAVE') onLeave++;
    if (status === 'HALF_DAY') halfDay++;
    if (status === 'ON_DUTY') onDuty++;
    if (status === 'NOT_PUNCHED') notPunched++;
  }
  // "Not punched yet" is not known, so it stays out of the rate.
  const total = rows.length - notPunched;
  // Match the executive report: on duty is attended, a half day is half.
  const rate = total
    ? Math.round(((present + onDuty + halfDay * 0.5) / total) * 1000) / 10
    : null;
  return {
    present,
    absent,
    onLeave,
    late,
    halfDay,
    onDuty,
    notPunched,
    total,
    rate,
  };
}

export function attendanceWeek(date: string) {
  const start = new Date(`${date}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, index) =>
    new Date(start.getTime() + index * 86_400_000).toISOString().slice(0, 10),
  );
}
