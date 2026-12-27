import { createHash, timingSafeEqual } from 'node:crypto';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import {
  attendanceSettingsSchema,
  biometricImportPayloadSchema,
  biometricSyncPayloadSchema,
  correctionRequestSchema,
  listAttendanceQuerySchema,
  listCorrectionsQuerySchema,
  manualRecordSchema,
  punchSchema,
  reviewCorrectionSchema,
} from './attendance.schema.js';
import type { AttendanceDay } from './attendance.repository.js';
import type { AttendanceService } from './attendance.service.js';
import { parseAllowedSerials } from './essl-adms.routes.js';

const access = (res: Response) => res.locals.access as Access;

/**
 * The mobile app installed before `workedOut` cannot read ON_DUTY and shows
 * nothing at all if it gets one, so it is told PRESENT: duty is attended.
 */
const forClient = <T extends AttendanceDay | null>(req: Request, day: T): T =>
  day?.status === 'ON_DUTY' && req.query.workedOut !== 'true'
    ? { ...day, status: 'PRESENT' }
    : day;

export function createAttendanceRouter(
  auth: AuthService,
  attendance: AttendanceService,
  biometricSyncSecret?: string,
  allowedSerials?: string,
) {
  const canRead = requirePermission(auth, 'attendance.read');
  const canCheckIn = requirePermission(auth, 'attendance.check_in');
  const canRecord = requirePermission(auth, 'attendance.record');
  const canRequestCorrection = requirePermission(
    auth,
    'attendance_correction.request',
  );
  const canApproveCorrection = requirePermission(
    auth,
    'attendance_correction.approve',
  );
  const canManageSettings = requirePermission(
    auth,
    'attendance_settings.manage',
  );

  const terminalKeyDigest = biometricSyncSecret
    ? createHash('sha256').update(biometricSyncSecret).digest()
    : undefined;

  const authenticateMachineOrUser = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const keyHeader = req.get('x-biometric-key');
      if (
        keyHeader &&
        terminalKeyDigest &&
        timingSafeEqual(
          createHash('sha256').update(keyHeader).digest(),
          terminalKeyDigest,
        )
      ) {
        res.locals.access = {
          userId: 'system:biometric-daemon',
          scope: 'all',
          employeeId: null,
          departmentId: null,
        } satisfies Access;
        return next();
      }

      // Fall back to standard JWT auth with attendance.record permission
      const [scheme, token] = req.get('authorization')?.split(' ') ?? [];
      if (scheme !== 'Bearer' || !token) {
        throw new HttpError(
          401,
          'UNAUTHORIZED_BIOMETRIC',
          'Valid x-biometric-key header or HR Admin bearer token required.',
        );
      }
      const { user, ...tokenPayload } =
        await auth.authenticateAccessToken(token);
      res.locals.auth = tokenPayload;
      res.locals.access = await auth.authorize(
        tokenPayload.userId,
        'attendance.record',
        user,
      );
      next();
    } catch (err) {
      next(err);
    }
  };

  return (
    Router()
      // 1. Self Check-in / Check-out
      .post('/punch', ...canCheckIn, async (req, res) => {
        const input = parse(punchSchema, req.body);
        const record = await attendance.punch(access(res), input);
        res.status(200).json({ data: forClient(req, record) });
      })

      // 2. Today's attendance for the logged-in user
      .get('/today', ...canRead, async (req, res) => {
        const record = await attendance.today(access(res));
        res.json({ data: forClient(req, record) });
      })

      // 3. List attendance records (daily, date range, department, status)
      .get('/', ...canRead, async (req, res) => {
        const query = parse(listAttendanceQuerySchema, req.query);
        const result = await attendance.list(access(res), query);
        res.json({
          ...result,
          data: result.data.map((day) => forClient(req, day)),
        });
      })

      // 4. Manual record entry (Super Admin / HR)
      .post('/record', ...canRecord, async (req, res) => {
        const input = parse(manualRecordSchema, req.body);
        const record = await attendance.manualRecord(
          access(res),
          input,
          req.ip,
        );
        res.status(201).json({ data: record });
      })

      // 5. Corrections - Request
      .post('/corrections', ...canRequestCorrection, async (req, res) => {
        const input = parse(correctionRequestSchema, req.body);
        const correction = await attendance.requestCorrection(
          access(res),
          input,
        );
        res.status(201).json({ data: correction });
      })

      // 6. Corrections - List
      .get('/corrections', ...canRead, async (req, res) => {
        const query = parse(listCorrectionsQuerySchema, req.query);
        const actor = access(res);
        const decides = await auth
          .authorize(actor.userId, 'attendance_correction.approve')
          .then(({ scope }) => scope)
          .catch((error: unknown) => {
            if (error instanceof HttpError && error.status === 403)
              return undefined;
            throw error;
          });
        const result = await attendance.listCorrections(actor, query, decides);
        res.json(result);
      })

      // 7. Corrections - Approve / Reject
      .patch('/corrections/:id', ...canApproveCorrection, async (req, res) => {
        const id = z.string().uuid().safeParse(req.params.id);
        if (!id.success) {
          throw new HttpError(
            404,
            'NOT_FOUND',
            'Correction request not found.',
          );
        }
        const input = parse(reviewCorrectionSchema, req.body);
        const updated = await attendance.reviewCorrection(
          access(res),
          id.data,
          input,
          req.ip,
        );
        res.json({ data: updated });
      })

      // 7b. Corrections - Cancel
      .post(
        '/corrections/:id/cancel',
        ...canRequestCorrection,
        async (req, res) => {
          const id = z.string().uuid().safeParse(req.params.id);
          if (!id.success) {
            throw new HttpError(
              404,
              'NOT_FOUND',
              'Correction request not found.',
            );
          }
          const cancelled = await attendance.cancelCorrection(
            access(res),
            id.data,
          );
          res.json({ data: cancelled });
        },
      )

      // 8. Attendance Policy Settings
      .get('/settings', ...canRead, async (_req, res) => {
        res.json({ data: await attendance.getSettings() });
      })
      .put('/settings', ...canManageSettings, async (req, res) => {
        const input = parse(attendanceSettingsSchema, req.body);
        const updated = await attendance.updateSettings(
          access(res),
          input,
          req.ip,
        );
        res.json({ data: updated });
      })

      // 9. Biometric Machine Sync (Machine Webhook / Terminal Push)
      .post('/biometric/sync', authenticateMachineOrUser, async (req, res) => {
        const input = parse(biometricSyncPayloadSchema, req.body);
        const result = await attendance.syncBiometricPunches(
          input,
          req.get('x-device-id') || input.deviceId,
          // Set only for a signed-in person, whose punches are audited.
          res.locals.auth ? { access: access(res), ip: req.ip } : undefined,
        );
        res.status(200).json({ data: result });
      })

      // 10. Biometric CSV / Log File Import (eSSL, ZKTeco logs)
      .post('/biometric/import', ...canRecord, async (req, res) => {
        const input = parse(biometricImportPayloadSchema, req.body);
        const result = await attendance.importBiometricRows(
          access(res),
          input,
          req.ip,
        );
        res.status(200).json({ data: result });
      })

      // 11. Biometric Sync Statistics
      .get('/biometric/stats', ...canRecord, async (_req, res) => {
        const stats = await attendance.getBiometricStats();
        res.json({ data: stats });
      })

      // 12. The machines this server accepts, and when each was last heard from
      .get('/biometric/devices', ...canRecord, async (_req, res) => {
        const devices = await attendance.getBiometricDevices([
          ...parseAllowedSerials(allowedSerials),
        ]);
        res.json({ data: devices });
      })
  );
}
