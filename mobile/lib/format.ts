/** Codes whose own words do not read well. */
const CODE_LABELS: Record<string, string> = {
  NBA_NAAC: 'NBA / NAAC',
  STUDENT_AFFAIR: 'Student affairs',
  VTU_NOTIFICATION: 'VTU',
  ALL: 'Everyone',
  TEACHING_ONLY: 'Teaching staff',
  NON_TEACHING_ONLY: 'Non-teaching staff',
  DEPARTMENT: 'One department',
};

/** A server code in plain words: IN_PROGRESS is "In progress". */
export function codeLabel(code: string) {
  const words = code.replaceAll('_', ' ').toLowerCase();
  return CODE_LABELS[code] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

/** Leave types keep their short codes (CL, EL), as the college writes them. */
export const leaveCodeLabel = (code: string) =>
  code === 'COMP_OFF' ? 'Comp Off' : code.replaceAll('_', ' / ');

/** "27 Dec 2026"; anything that is not a date comes back as it was. */
export function shortDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
}
