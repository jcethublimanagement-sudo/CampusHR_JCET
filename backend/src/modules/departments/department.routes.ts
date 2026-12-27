import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import type { DepartmentService } from './department.service.js';

const singleSpaced = (text: string) => text.replace(/\s+/g, ' ');

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,10}$/, 'Use 2–10 letters or digits, e.g. CSE.'),
  name: z.string().trim().min(2).max(120),
});
const updateSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    hodEmployeeId: z.uuid().nullable().optional(),
  })
  .strict();

const designationSchema = z
  .object({
    // Bulk import matches the whole name, so stray double spaces are removed.
    name: z.string().trim().min(2).max(120).transform(singleSpaced),
    category: z.enum(['TEACHING', 'NON_TEACHING']),
    // 1 is the most senior.
    level: z.number().int().min(1).max(10),
  })
  .strict();

const idParam = (req: Request, what = 'Department') => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) throw new HttpError(404, 'NOT_FOUND', `${what} not found.`);
  return id.data;
};
const access = (res: Response) => res.locals.access as Access;

// Thin handlers: validation here, rules in the service.
export function createDepartmentRouter(
  auth: AuthService,
  departments: DepartmentService,
) {
  const canRead = requirePermission(auth, 'department.read');
  const canManage = requirePermission(auth, 'department.manage');
  return Router()
    .get('/', ...canRead, async (_req, res) => {
      res.json({ data: await departments.list() });
    })
    .post('/', ...canManage, async (req, res) => {
      const input = parse(createSchema, req.body);
      res
        .status(201)
        .json({ data: await departments.create(access(res), input, req.ip) });
    })
    .get('/:id', ...canRead, async (req, res) => {
      res.json({ data: await departments.get(idParam(req)) });
    })
    .patch('/:id', ...canManage, async (req, res) => {
      const input = parse(updateSchema, req.body);
      res.json({
        data: await departments.update(
          access(res),
          idParam(req),
          input,
          req.ip,
        ),
      });
    });
}

export function createDesignationRouter(
  auth: AuthService,
  departments: DepartmentService,
) {
  const canRead = requirePermission(auth, 'department.read');
  const canManage = requirePermission(auth, 'department.manage');
  return Router()
    .get('/', ...canRead, async (_req, res) => {
      res.json({ data: await departments.designations() });
    })
    .post('/', ...canManage, async (req, res) => {
      const input = parse(designationSchema, req.body);
      res.status(201).json({
        data: await departments.createDesignation(access(res), input, req.ip),
      });
    })
    .patch('/:id', ...canManage, async (req, res) => {
      const input = parse(designationSchema.partial(), req.body);
      res.json({
        data: await departments.updateDesignation(
          access(res),
          idParam(req, 'Job title'),
          input,
          req.ip,
        ),
      });
    });
}
