import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/auth.js';
import type { AuthService } from '../auth/auth.service.js';
import { createEmployeeBulkImportHandler } from './employee-bulk-import.js';
import { createEmployeeController } from './employee.controller.js';
import type { EmployeeService } from './employee.service.js';
import { createPersonalImportHandler } from './personal-details-import.js';
import { createPersonalDetailsRouter } from './personal-details.routes.js';

export function createEmployeeRouter(
  auth: AuthService,
  employees: EmployeeService,
  prisma?: PrismaClient,
) {
  const controller = createEmployeeController(employees);
  const router = Router()
    .get('/', ...requirePermission(auth, 'employee.read'), controller.list)
    .get(
      '/next-code',
      ...requirePermission(auth, 'employee.create'),
      controller.nextCode,
    );

  if (prisma) {
    router.post(
      '/bulk-import',
      ...requirePermission(auth, 'employee.create'),
      createEmployeeBulkImportHandler(prisma),
    );
    router.post(
      '/personal-import',
      ...requirePermission(auth, 'employee.read_sensitive'),
      createPersonalImportHandler(auth, prisma),
    );
    router.use('/:id/personal', createPersonalDetailsRouter(auth, prisma));
  }

  return router
    .post('/', ...requirePermission(auth, 'employee.create'), controller.create)
    .get('/:id', ...requirePermission(auth, 'employee.read'), controller.get)
    .patch(
      '/:id',
      ...requirePermission(auth, 'employee.update'),
      controller.update,
    )
    .delete(
      '/:id',
      ...requirePermission(auth, 'employee.archive'),
      controller.archive,
    )
    .post(
      '/:id/delete-account',
      ...requirePermission(auth, 'employee.archive'),
      controller.deleteAccount,
    )
    .get(
      '/:id/service-history',
      ...requirePermission(auth, 'employee.read'),
      controller.history,
    )
    .post(
      '/:id/service-history',
      ...requirePermission(auth, 'employee.update'),
      controller.addHistory,
    )
    .delete(
      '/:id/service-history/:eventId',
      ...requirePermission(auth, 'employee.update'),
      controller.removeHistory,
    );
}
