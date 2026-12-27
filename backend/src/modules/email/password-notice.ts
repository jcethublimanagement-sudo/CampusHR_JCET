import type { EmailService } from './email.service.js';

/** Tells someone that their password was changed. */
export type PasswordNotice = (to: string) => void;
/** Tells the old address that a login moved away from it. */
export type LoginEmailNotice = (oldEmail: string) => void;

type Defer = (work: Promise<unknown>) => void;

const indiaTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

/** Best effort: the change stands even if the email can't be sent. */
const createNotice =
  (title: string, body: (time: string) => string) =>
  (
    email: EmailService,
    // Keeps the mail send alive after the response (waitUntil on Vercel).
    defer: Defer = (work) => void work,
  ) =>
  (to: string) => {
    if (!email.isConfigured()) return;
    const time = `${indiaTime.format(new Date())} (India time)`;
    defer(
      email
        .sendNotification(to, title, body(time))
        .catch((error: unknown) =>
          console.warn(`"${title}" email was not sent.`, error),
        ),
    );
  };

export const createPasswordNotice = createNotice(
  'Your password was changed',
  (time) =>
    `Your CampusHR password was changed on ${time}. If this was not you, contact the college office.`,
);

// Leaves out the new address: whoever reads this mailbox may not be the owner.
export const createLoginEmailNotice = createNotice(
  'Your sign-in email was changed',
  (time) =>
    `Your CampusHR sign-in email was changed on ${time}. This address no longer works for signing in. If you did not expect this, contact the college office.`,
);
