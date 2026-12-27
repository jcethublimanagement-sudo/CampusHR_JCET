// Staff ask for their own login: they confirm their email with a code, then the
// Principal or a Super Admin approves. Approval creates the employee record and the login
// together, with an ordinary staff role. A request from the HOD link can become
// the department's head instead, if the approver says so.
import { hashPassword } from '../../common/password-hash.js';
import { randomInt, randomUUID } from 'node:crypto';
import { campusDay } from '../../common/campus-time.js';
import { writeAudit } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { otpDigest, resetKey } from '../auth/password-reset.crypto.js';
import { RelayMailError } from '../auth/password-reset.mail.js';
import {
  addressDayKey,
  dailyShares,
  NETWORK_BUSY,
  REQUESTS_PER_IP,
  reserve,
  VERIFIES_PER_IP,
} from '../auth/password-reset.service.js';
import { nextEmployeeCode } from '../employees/employee.service.js';
import { joinedEvent } from '../employees/service-history.js';
import type { Notifier } from '../notifications/notifications.service.js';
import { hasFullAccess } from '../auth/permissions.js';
import { SUPER_ADMIN } from '../users/users.service.js';
import type { SignupMailer } from './signup.mail.js';
import { createHodLink } from './hod-link.js';
import { makeHead } from './make-head.js';
import type {
  ApproveInput,
  HodDecision,
  SignupInput,
} from './signup.schema.js';

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_AFTER_MS = 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
// The row of institution_config that holds the page's on/off switch.
const SWITCH_ID = 'signup';
const LIMIT_REACHED =
  'Today’s limit for new accounts is reached. Try again tomorrow.';
const ADDRESS_SHARE_USED =
  'This network has used its share of today’s new accounts. Use mobile data, or try again tomorrow.';
// What to do next, by the reason the Google script gives.
const NOT_SENT: Record<string, string> = {
  MAIL_LIMIT_REACHED: LIMIT_REACHED,
  BUSY: 'Many people are signing up right now. Try again in a minute.',
};
// Reasons that mean no email left. After any other, it may have been sent.
const SURELY_NOT_SENT = ['BUSY', 'MAIL_LIMIT_REACHED', 'UNAUTHORIZED'];
const TRANSACTION = { timeout: 20000, maxWait: 10000 };
// The Super Admin adds the Principal; nobody signs up as one.
const NOT_OFFERED = ['Principal'];

export interface SignupSettings {
  SIGNUP_ENABLED: boolean;
  JWT_ACCESS_SECRET: string;
  PASSWORD_RESET_DAILY_LIMIT: number;
}

const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const conflict = (message: string) =>
  new HttpError(409, 'ALREADY_EXISTS', message);
const gone = () =>
  new HttpError(
    404,
    'NOT_FOUND',
    'This request was already decided. Refresh the list.',
  );
const fullName = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`.toLowerCase().replace(/\s+/g, ' ');
// The same number may be written with or without +91 and spaces.
const lastDigits = (phone: string) => phone.replace(/\D/g, '').slice(-10);
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === 'P2002';

const requestSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  forHod: true,
  verifiedAt: true,
  department: { select: { id: true, code: true, name: true } },
  designation: { select: { id: true, name: true, category: true } },
} satisfies Prisma.AccountRequestSelect;

// From the HOD form, which does not ask. The approver chooses the real one.
const NO_DESIGNATION = { id: 0, name: 'Designation not chosen' };

const employeeSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  email: true,
  status: true,
  department: { select: { id: true, name: true } },
  designation: { select: { id: true, name: true, category: true } },
} satisfies Prisma.EmployeeSelect;

export function createSignupService(
  prisma: PrismaClient,
  env: SignupSettings,
  email: SignupMailer,
  notifier?: Notifier,
  // Keeps the mail send alive after the response (waitUntil on Vercel).
  defer: (work: Promise<unknown>) => void = (work) => void work,
) {
  const secret = env.JWT_ACCESS_SECRET;
  // Whether the server can take sign-ups at all, whatever the switch says.
  const available = env.SIGNUP_ENABLED && email.isConfigured();
  const hodLink = createHodLink(prisma, secret);

  /** The Principal's and Super Admin's switch; open until one of them closes it. */
  async function isSwitchedOn(db: Prisma.TransactionClient = prisma) {
    const row = await db.institutionConfig.findUnique({
      where: { id: SWITCH_ID },
      select: { settings: true },
    });
    return (row?.settings as { open?: boolean } | undefined)?.open !== false;
  }

  function requireEnabled(enabled: boolean) {
    if (!enabled)
      throw new HttpError(
        503,
        'SIGNUP_UNAVAILABLE',
        'Creating an account is not available right now. Contact the college office.',
      );
  }

  /** Best effort: a decision stands even if its email can't be sent. */
  function tell(to: string, title: string, body: string, link?: string) {
    if (!email.isConfigured()) return;
    defer(
      email
        .sendNotification(to, title, body, link)
        .catch((error: unknown) =>
          console.warn('Account decision email was not sent.', error),
        ),
    );
  }

  async function checkPost(
    db: Prisma.TransactionClient,
    { departmentId, designationId }: SignupInput | ApproveInput,
  ) {
    const department = await db.department.findUnique({
      where: { id: departmentId },
      select: { code: true },
    });
    if (!department) throw invalid('Choose a valid department.');
    if (designationId === undefined) return { department };
    const designation = await db.designation.findUnique({
      where: { id: designationId },
      select: { name: true, category: true },
    });
    if (!designation || NOT_OFFERED.includes(designation.name))
      throw invalid('Choose a valid designation.');
    return { department };
  }

  /** The new record, for someone who is not in the staff list yet. */
  async function createEmployee(
    tx: Prisma.TransactionClient,
    address: string,
    input: ApproveInput,
    actorUserId: string,
  ) {
    const { department } = await checkPost(tx, input);
    if (
      input.biometricPin &&
      (await tx.employee.findUnique({
        where: { biometricPin: input.biometricPin },
        select: { id: true },
      }))
    )
      throw conflict(
        `Machine ID ${input.biometricPin} already belongs to someone else.`,
      );
    const codes = await tx.employee.findMany({
      where: { employeeCode: { startsWith: `JCET-${department.code}-` } },
      select: { employeeCode: true },
    });
    const joiningDate = campusDay(input.joiningDate ?? undefined);
    return tx.employee.create({
      data: {
        employeeCode: nextEmployeeCode(
          department.code,
          codes.map((row) => row.employeeCode),
        ),
        biometricPin: input.biometricPin,
        firstName: input.firstName,
        lastName: input.lastName,
        email: address,
        phone: input.phone,
        department: { connect: { id: input.departmentId } },
        designation: { connect: { id: input.designationId } },
        employmentType: input.employmentType,
        joiningDate,
        serviceEvents: joinedEvent(input, joiningDate, actorUserId),
      },
      select: employeeSelect,
    });
  }

  return {
    requireFullAccess(role: string | undefined) {
      if (!hasFullAccess(role))
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only the Principal or a Super Admin can decide account requests.',
        );
    },

    hodLink,

    async createHodLink(actorUserId: string, ip?: string) {
      requireEnabled(available);
      return hodLink.create(actorUserId, ip);
    },

    /**
     * What the form offers. Empty while sign-up is off. The HOD link works even
     * when the public page is closed.
     */
    async options(hodToken?: string) {
      if (hodToken) await hodLink.requireValid(hodToken);
      const enabled =
        available && (Boolean(hodToken) || (await isSwitchedOn()));
      if (!enabled) return { enabled, departments: [], designations: [] };
      const [departments, designations] = await Promise.all([
        prisma.department.findMany({
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        }),
        prisma.designation.findMany({
          where: { name: { notIn: NOT_OFFERED } },
          select: { id: true, name: true, category: true },
          orderBy: [{ level: 'asc' }, { name: 'asc' }],
        }),
      ]);
      return { enabled, departments, designations };
    },

    async readSwitch() {
      return { open: await isSwitchedOn(), available };
    },

    async setSwitch(actorUserId: string, open: boolean, ip?: string) {
      await prisma.$transaction(async (tx) => {
        const before = await isSwitchedOn(tx);
        const change = { settings: { open }, updatedById: actorUserId };
        await tx.institutionConfig.upsert({
          where: { id: SWITCH_ID },
          create: { id: SWITCH_ID, ...change },
          update: change,
        });
        await writeAudit(tx, {
          actorUserId,
          action: open ? 'signup.open' : 'signup.close',
          resource: 'InstitutionConfig',
          resourceId: SWITCH_ID,
          before: { open: before },
          after: { open },
          ip,
        });
      }, TRANSACTION);
      return { open, available };
    },

    /** Saves the details and emails a code. Sending it again starts over. */
    async request(input: SignupInput, ip: string) {
      requireEnabled(
        available && (Boolean(input.hodToken) || (await isSwitchedOn())),
      );
      if (input.hodToken) await hodLink.requireValid(input.hodToken);
      const now = new Date();
      // Committed on its own, so failed attempts count too.
      await prisma.$transaction(
        (tx) =>
          reserve(
            tx,
            [
              {
                key: 'signup-ip:' + resetKey('ip', ip, secret),
                max: REQUESTS_PER_IP,
                window: HOUR,
                cooldown: 0,
                message: NETWORK_BUSY,
              },
            ],
            now,
          ),
        TRANSACTION,
      );
      await checkPost(prisma, input);

      const id = randomUUID();
      const code = randomInt(1000000).toString().padStart(6, '0');
      const passwordHash = await hashPassword(input.password);
      const shares = dailyShares(env.PASSWORD_RESET_DAILY_LIMIT);
      const totalKey = `signup-global:${now.toISOString().slice(0, 10)}`;
      const addressKey = addressDayKey(ip, secret, now);
      await prisma.$transaction(async (tx) => {
        await reserve(
          tx,
          [
            {
              key: 'signup-email:' + resetKey('account', input.email, secret),
              max: 5,
              window: HOUR,
              cooldown: RESEND_AFTER_MS,
            },
            {
              key: totalKey,
              max: shares.signup,
              window: 24 * HOUR,
              cooldown: 0,
              message: LIMIT_REACHED,
            },
            // Sorts after the total, so a full day is what people hear first.
            {
              key: addressKey,
              max: shares.addressSignup,
              window: 24 * HOUR,
              cooldown: 0,
              message: ADDRESS_SHARE_USED,
            },
          ],
          now,
        );
        // Earlier codes keep working, so nobody can cancel someone else's.
        await tx.accountRequest.create({
          data: {
            id,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            phone: input.phone,
            departmentId: input.departmentId,
            designationId: input.designationId,
            passwordHash,
            forHod: Boolean(input.hodToken),
            otpHash: otpDigest(id, code, secret),
            otpExpiresAt: new Date(+now + CODE_TTL_MS),
          },
        });
      }, TRANSACTION);
      try {
        await email.sendCode(input.email, code, {
          heading: 'Confirm your email',
          intro:
            'Someone asked for a CampusHR account with this email address.',
          ignore: 'No account will be created.',
        });
      } catch (error) {
        console.error('Sign-up code was not sent.', error);
        const reason =
          error instanceof RelayMailError ? (error.reason ?? '') : '';
        await prisma.$transaction(async (tx) => {
          await tx.accountRequest.deleteMany({ where: { id } });
          if (!SURELY_NOT_SENT.includes(reason)) return;
          // Gives the day's counts back, in the order reserve() takes them. The
          // count for this email stays, so repeated tries are still limited.
          for (const key of [totalKey, addressKey])
            await tx.passwordResetThrottle.updateMany({
              where: { key, count: { gt: 0 } },
              data: { count: { decrement: 1 } },
            });
        }, TRANSACTION);
        throw new HttpError(
          502,
          'EMAIL_FAILED',
          NOT_SENT[reason] ||
            'We could not send the code. Check the email address and try again in a minute.',
        );
      }
      return {
        requestId: id,
        expiresIn: CODE_TTL_MS / 1000,
        resendAfter: RESEND_AFTER_MS / 1000,
      };
    },

    /** Confirms the email; from here the Super Admin sees the request. */
    async verify(id: string, code: string, ip: string) {
      // Someone who already has a code may finish after the page is closed.
      requireEnabled(available);
      const now = new Date();
      await prisma.$transaction(
        (tx) =>
          reserve(
            tx,
            [
              {
                key: 'signup-verify-ip:' + resetKey('ip', ip, secret),
                max: VERIFIES_PER_IP,
                window: HOUR,
                cooldown: 0,
                message: NETWORK_BUSY,
              },
            ],
            now,
          ),
        TRANSACTION,
      );
      // Problems are returned, not thrown, so a wrong attempt stays counted.
      const result = await prisma.$transaction(async (tx) => {
        const attempt = await tx.accountRequest.updateMany({
          where: {
            id,
            verifiedAt: null,
            otpExpiresAt: { gt: now },
            otpAttempts: { lt: MAX_CODE_ATTEMPTS },
          },
          data: { otpAttempts: { increment: 1 } },
        });
        if (!attempt.count) return 'WRONG_CODE' as const;
        const row = await tx.accountRequest.findUniqueOrThrow({
          where: { id },
          select: { email: true, otpHash: true, forHod: true },
        });
        if (row.otpHash !== otpDigest(id, code, secret))
          return 'WRONG_CODE' as const;
        // Said only now: this person has shown the address is theirs.
        // The login may still have an older email than the staff record.
        const login = await tx.user.findFirst({
          where: {
            OR: [{ email: row.email }, { employee: { email: row.email } }],
          },
          select: { status: true },
        });
        if (login) {
          await tx.accountRequest.delete({ where: { id } });
          if (login.status !== 'ACTIVE') return 'LOGIN_OFF' as const;
          return row.forHod
            ? ('HOD_HAS_LOGIN' as const)
            : ('HAS_LOGIN' as const);
        }
        // A newer request replaces one still waiting.
        await tx.accountRequest.deleteMany({
          where: { email: row.email, id: { not: id } },
        });
        await tx.accountRequest.update({
          where: { id },
          data: { verifiedAt: now, otpHash: null },
        });
        return {
          waiting: await tx.accountRequest.count({
            where: { verifiedAt: { not: null } },
          }),
        };
      }, TRANSACTION);
      if (result === 'WRONG_CODE')
        throw new HttpError(
          400,
          'INVALID_CODE',
          'This code is wrong or has expired. Check it, or send a new one.',
        );
      if (result === 'HAS_LOGIN')
        throw conflict(
          'You already have an account. Sign in with your employee ID, or use “Forgot password?”.',
        );
      if (result === 'HOD_HAS_LOGIN')
        throw conflict(
          'You already have an account. Ask the Super Admin to change its role to HOD.',
        );
      if (result === 'LOGIN_OFF')
        throw conflict(
          'Your account is turned off. Contact the college office.',
        );
      // One alert when the list stops being empty, not one per person.
      if (result.waiting === 1)
        for (const role of [SUPER_ADMIN, 'Principal'])
          await notifier?.notifyRole(role, null, {
            kind: 'account_request',
            title: 'New account requests',
            body: 'Staff are waiting for you to approve their CampusHR accounts.',
            link: '/employees?requests=open',
          });
    },

    /** Confirmed requests, HODs first, then oldest first, with any matching staff record. */
    async list() {
      const requests = await prisma.accountRequest.findMany({
        where: { verifiedAt: { not: null } },
        select: requestSelect,
        orderBy: [{ forHod: 'desc' }, { verifiedAt: 'asc' }],
      });
      const employees = await prisma.employee.findMany({
        where: { email: { in: requests.map((request) => request.email) } },
        select: employeeSelect,
      });
      const byEmail = new Map(employees.map((row) => [row.email, row]));
      // Someone in the staff list under another email would get a second record.
      const staff = requests.some((request) => !byEmail.has(request.email))
        ? await prisma.employee.findMany({
            where: { status: 'ACTIVE' },
            select: {
              employeeCode: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
            },
          })
        : [];
      return requests.map((request) => ({
        ...request,
        // Not null: app 1.1.3 could not read the list at all.
        designation:
          request.designation ??
          byEmail.get(request.email)?.designation ??
          NO_DESIGNATION,
        existingEmployee: byEmail.get(request.email) ?? null,
        possibleDuplicates: byEmail.has(request.email)
          ? []
          : staff
              .filter(
                (row) =>
                  fullName(row) === fullName(request) ||
                  (row.phone !== null &&
                    lastDigits(row.phone) === lastDigits(request.phone)),
              )
              .map(({ employeeCode, firstName, lastName, email }) => ({
                employeeCode,
                firstName,
                lastName,
                email,
              })),
      }));
    },

    async approve(
      actorUserId: string,
      id: string,
      input: ApproveInput | undefined,
      { asHod, ...seen }: HodDecision = {},
      ip?: string,
    ) {
      const employee = await prisma
        .$transaction(async (tx) => {
          const request = await tx.accountRequest.findFirst({
            where: { id, verifiedAt: { not: null } },
            select: { email: true, passwordHash: true, forHod: true },
          });
          // Deleting first makes sure only one decision goes through.
          const { count } = await tx.accountRequest.deleteMany({
            where: { id, verifiedAt: { not: null } },
          });
          if (!request || !count) throw gone();
          // An old copy of the page would quietly make an HOD ordinary staff.
          if (request.forHod !== (asHod !== undefined))
            throw invalid(
              request.forHod
                ? 'This person used the HOD link. Open Account requests on the website, refresh the page, and choose whether to make them HOD.'
                : 'Only someone who used the HOD link can be approved as HOD here.',
            );

          const existing = await tx.employee.findUnique({
            where: { email: request.email },
            select: employeeSelect,
          });
          if (existing?.status === 'ARCHIVED')
            throw conflict(
              `${existing.employeeCode} with this email is archived, so it can’t be given a login. Reject this request and ask them to use a different email.`,
            );
          if (
            existing &&
            (await tx.user.findUnique({
              where: { employeeId: existing.id },
              select: { id: true },
            }))
          )
            throw conflict(
              `${existing.employeeCode} already has a login. Reject this request and ask them to sign in with that employee ID.`,
            );
          if (!existing && !input)
            throw invalid('Enter the joining date and check the details.');
          const person =
            existing ??
            (await createEmployee(tx, request.email, input!, actorUserId));

          const role = await tx.role.findUniqueOrThrow({
            where: {
              name: asHod
                ? 'HOD'
                : person.designation.category === 'TEACHING'
                  ? 'Faculty'
                  : 'Non-Teaching Staff',
            },
            select: { id: true, name: true },
          });
          await tx.user.create({
            data: {
              email: request.email,
              passwordHash: request.passwordHash,
              roleId: role.id,
              employeeId: person.id,
            },
          });
          if (asHod) await makeHead(tx, person, seen, actorUserId, ip);
          await writeAudit(tx, {
            actorUserId,
            action: 'account_request.approve',
            resource: 'employee',
            resourceId: person.id,
            after: {
              employeeCode: person.employeeCode,
              email: request.email,
              role: role.name,
              createdEmployee: !existing,
            },
            ip,
          });
          return person;
        }, TRANSACTION)
        .catch((error: unknown) => {
          if (isUniqueViolation(error))
            throw conflict(
              'This person already has a login, or their employee code was just taken. Refresh and try again.',
            );
          throw error;
        });
      // No email here: each one would take a code from someone else's sign-up
      // today. The approver passes on the ID, and the email also signs in.
      return { employeeId: employee.id, employeeCode: employee.employeeCode };
    },

    async reject(actorUserId: string, id: string, reason: string, ip?: string) {
      const request = await prisma.$transaction(async (tx) => {
        const row = await tx.accountRequest.findFirst({
          where: { id, verifiedAt: { not: null } },
          select: {
            email: true,
            firstName: true,
            lastName: true,
            forHod: true,
          },
        });
        const { count } = await tx.accountRequest.deleteMany({
          where: { id, verifiedAt: { not: null } },
        });
        if (!row || !count) throw gone();
        await writeAudit(tx, {
          actorUserId,
          action: 'account_request.reject',
          resource: 'account_request',
          resourceId: id,
          before: row,
          after: { reason },
          ip,
        });
        return row;
      }, TRANSACTION);
      tell(
        request.email,
        'Your account request was not approved',
        // The ordinary page would lose the HOD request.
        request.forHod
          ? `Reason: ${reason} To send a new request, open the HOD link again, or ask the Super Admin for a new one.`
          : `Reason: ${reason} You can send a new request, or contact the college office.`,
        request.forHod ? undefined : '/create-account',
      );
    },
  };
}

export type SignupService = ReturnType<typeof createSignupService>;
