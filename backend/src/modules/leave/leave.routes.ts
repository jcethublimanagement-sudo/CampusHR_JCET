import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import {
  approveSchema,
  balanceQuerySchema,
  leaveApplySchema,
  leaveListSchema,
  leaveTypeInputSchema,
  leaveTypeUpdateSchema,
  rejectSchema,
  rolloverExecuteSchema,
  rolloverQuerySchema,
} from './leave.schema.js';
import type { LeaveService } from './leave.service.js';

const access = (res: Response) => res.locals.access as Access;
const requestId = (req: Request) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) {
    throw new HttpError(404, 'NOT_FOUND', 'Leave request not found.');
  }
  return id.data;
};
const typeId = (req: Request) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success)
    throw new HttpError(404, 'NOT_FOUND', 'Leave type not found.');
  return id.data;
};

// Android apps installed before December 2026 send an HOD's approval to the
// last two. Remove them once MIN_MOBILE_VERSION shuts those apps out.
const APPROVE_PATHS = ['approve', 'recommend', 'recommend_coverage'].map(
  (action) => `/requests/:id/${action}`,
);

/**
 * Android app 1.1.3 and older refuse a whole list if one request has 0 days,
 * so every app is sent this instead; newer ones read it as 0. Browsers get 0.
 * Remove it once MIN_MOBILE_VERSION shuts those apps out.
 */
const APP_ZERO_DAYS = 0.01;
const forClient = <T extends { days: number }>(req: Request, request: T): T =>
  request.days === 0 && !req.get('user-agent')?.startsWith('Mozilla/')
    ? { ...request, days: APP_ZERO_DAYS }
    : request;

// Thin handlers: validation here, rules in the service.
export function createLeaveRouter(auth: AuthService, leave: LeaveService) {
  const canRead = requirePermission(auth, 'leave.read');
  const canApply = requirePermission(auth, 'leave.apply');
  const canCancel = requirePermission(auth, 'leave.cancel');
  const canApprove = requirePermission(auth, 'leave.approve');
  const canManageTypes = requirePermission(auth, 'leave_type.manage');
  return Router()
    .get('/types', ...canRead, async (_req, res) => {
      res.json({ data: await leave.types() });
    })
    .post('/types', ...canManageTypes, async (req, res) => {
      const input = parse(leaveTypeInputSchema, req.body);
      res
        .status(201)
        .json({ data: await leave.createType(access(res), input, req.ip) });
    })
    .patch('/types/:id', ...canManageTypes, async (req, res) => {
      const input = parse(leaveTypeUpdateSchema, req.body);
      res.json({
        data: await leave.updateType(access(res), typeId(req), input, req.ip),
      });
    })
    .get('/balances', ...canRead, async (req, res) => {
      const query = parse(balanceQuerySchema, req.query);
      res.json({ data: await leave.balances(access(res), query) });
    })
    .get('/calendar', ...canRead, async (_req, res) => {
      res.json({ data: await leave.calendarOptions(access(res)) });
    })
    .get('/preview', ...canApply, async (req, res) => {
      const input = parse(leaveApplySchema, {
        ...req.query,
        leaveTypeId: Number(req.query.leaveTypeId),
      });
      res.json({ data: await leave.preview(access(res), input) });
    })
    .get('/requests', ...canRead, async (req, res) => {
      const query = parse(leaveListSchema, req.query);
      const requests = await leave.list(access(res), query);
      res.json({ data: requests.map((row) => forClient(req, row)) });
    })
    .post('/requests', ...canApply, async (req, res) => {
      const input = parse(leaveApplySchema, req.body);
      res
        .status(201)
        .json({ data: await leave.apply(access(res), input, req.ip) });
    })
    .get('/requests/:id', ...canRead, async (req, res) => {
      const request = await leave.get(access(res), requestId(req));
      res.json({ data: forClient(req, request) });
    })
    .get('/requests/:id/classes', ...canRead, async (req, res) => {
      res.json({
        data: await leave.applicantClasses(access(res), requestId(req)),
      });
    })
    .patch(APPROVE_PATHS, ...canApprove, async (req, res) => {
      const { note } = parse(approveSchema, req.body ?? {});
      const request = await leave.decide(
        access(res),
        requestId(req),
        true,
        note,
        req.ip,
      );
      res.json({ data: forClient(req, request) });
    })
    .patch('/requests/:id/reject', ...canApprove, async (req, res) => {
      const { note } = parse(rejectSchema, req.body ?? {});
      const request = await leave.decide(
        access(res),
        requestId(req),
        false,
        note,
        req.ip,
      );
      res.json({ data: forClient(req, request) });
    })
    .patch('/requests/:id/cancel', ...canCancel, async (req, res) => {
      const request = await leave.cancel(access(res), requestId(req), req.ip);
      res.json({ data: forClient(req, request) });
    })
    .get('/rollover/preview', ...canRead, async (req, res) => {
      const query = parse(rolloverQuerySchema, req.query);
      res.json({ data: await leave.previewRollover(access(res), query) });
    })
    .post('/rollover/execute', ...canManageTypes, async (req, res) => {
      const input = parse(rolloverExecuteSchema, req.body);
      res.json({
        data: await leave.executeRollover(access(res), input, req.ip),
      });
    })
    .get('/rollover/export', ...canRead, async (req, res) => {
      const query = parse(rolloverQuerySchema, req.query);
      const csv = await leave.exportRolloverCsv(access(res), query);
      const fromYear = query.year;
      const toYear = query.targetYear ?? fromYear + 1;
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="JCET_Leave_Rollover_${fromYear}_${toYear}.csv"`,
      );
      res.send(csv);
    });
}
