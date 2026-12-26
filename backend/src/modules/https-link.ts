import { z } from 'zod';

const isHttpsLink = (value: string) =>
  /^https:\/\//i.test(value) && URL.canParse(value);

/** A link staff paste for others to open, such as a certificate. */
export const httpsLink = z
  .string()
  .trim()
  .max(2000, 'This link is too long.')
  .refine(isHttpsLink, 'Paste a full link that starts with https://');

/** The same link where it may be left out; an empty box means none. */
export const optionalHttpsLink = z
  .string()
  .trim()
  .transform((value) => value || null)
  .pipe(httpsLink.nullable())
  .nullish();
