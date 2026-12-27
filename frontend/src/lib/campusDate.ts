const DAY_MS = 86_400_000;

/** The college's date, as `YYYY-MM-DD`, this many days from today. */
export const campusDayFromNow = (days = 0): string =>
  new Date(Date.now() + days * DAY_MS).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });

/** A stored moment on the campus clock, such as "8 Jan 2027, 5:00 pm". */
export const showCampusTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
