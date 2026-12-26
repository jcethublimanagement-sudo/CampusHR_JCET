const DAY_MS = 86_400_000;

/** The college's date, as `YYYY-MM-DD`, this many days from today. */
export const campusDayFromNow = (days = 0): string =>
  new Date(Date.now() + days * DAY_MS).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
