import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import { requirePermission } from '../../middleware/auth.js';
import type { AuthService } from '../auth/auth.service.js';
import {
  approveSchema,
  hodDecisionSchema,
  hodLinkSchema,
  rejectSchema,
  signupSchema,
  switchSchema,
  verifySchema,
} from './signup.schema.js';
import type { SignupService } from './signup.service.js';

/** Public: the Create account page. */
export function createSignupRouter(signup: SignupService, origin: string) {
  return (
    Router()
      .use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('origin') && req.get('origin') !== new URL(origin).origin)
          throw new HttpError(
            403,
            'FORBIDDEN_ORIGIN',
            'Request origin not allowed.',
          );
        next();
      })
      .get('/options', async (_req, res) => {
        res.json({ data: await signup.options() });
      })
      // The token comes in the body, so it stays out of the server's logs.
      .post('/hod-options', async (req, res) => {
        const { token } = parse(hodLinkSchema, req.body);
        res.json({ data: await signup.options(token) });
      })
      .post('/request', async (req, res) => {
        const input = parse(signupSchema, req.body);
        res
          .status(202)
          .json({ data: await signup.request(input, req.ip || 'unknown') });
      })
      .post('/verify', async (req, res) => {
        const { requestId, code } = parse(verifySchema, req.body);
        await signup.verify(requestId, code, req.ip || 'unknown');
        res.json({ data: { waitingForApproval: true } });
      })
  );
}

const requestId = (req: Request) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success)
    throw new HttpError(404, 'NOT_FOUND', 'Account request not found.');
  return id.data;
};

/** Principal and Super Admin only: deciding who gets a login. */
export function createAccountRequestRouter(
  auth: AuthService,
  signup: SignupService,
) {
  const fullAccessOnly: RequestHandler = (_req, res, next) => {
    signup.requireFullAccess(res.locals.access.role);
    next();
  };
  return Router()
    .use(...requirePermission(auth, 'user.manage'), fullAccessOnly)
    .get('/', async (_req, res) => {
      res.json({ data: await signup.list() });
    })
    .get('/signup', async (_req, res) => {
      res.json({ data: await signup.readSwitch() });
    })
    .put('/signup', async (req, res) => {
      const { open } = parse(switchSchema, req.body);
      res.json({
        data: await signup.setSwitch(res.locals.access.userId, open, req.ip),
      });
    })
    .get('/hod-link', async (_req, res) => {
      res.json({ data: await signup.hodLink.read() });
    })
    .post('/hod-link', async (req, res) => {
      res.status(201).json({
        data: await signup.createHodLink(res.locals.access.userId, req.ip),
      });
    })
    .delete('/hod-link', async (req, res) => {
      await signup.hodLink.turnOff(res.locals.access.userId, req.ip);
      res.status(204).end();
    })
    .post('/:id/approve', async (req, res) => {
      const id = requestId(req);
      const { asHod, hodDepartmentId, replacesHodId, ...details } =
        req.body ?? {};
      res.status(201).json({
        data: await signup.approve(
          res.locals.access.userId,
          id,
          // Empty for someone already in the staff list.
          Object.keys(details).length > 0
            ? parse(approveSchema, details)
            : undefined,
          parse(hodDecisionSchema, { asHod, hodDepartmentId, replacesHodId }),
          req.ip,
        ),
      });
    })
    .post('/:id/reject', async (req, res) => {
      const id = requestId(req);
      const { reason } = parse(rejectSchema, req.body);
      await signup.reject(res.locals.access.userId, id, reason, req.ip);
      res.status(204).end();
    });
}
