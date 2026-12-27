import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import type { Access } from '../auth/auth.service.js';
import {
  employeeCreateSchema,
  employeeListSchema,
  employeeUpdateSchema,
  serviceHistorySchema,
} from './employee.schema.js';
import type { EmployeeService } from './employee.service.js';

export const idParam = (req: Request) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new HttpError(404, 'NOT_FOUND', 'Employee not found.');
  return id.data;
};

const access = (res: { locals: Record<string, unknown> }) =>
  res.locals.access as Access;

export function createEmployeeController(employees: EmployeeService) {
  const list: RequestHandler = async (req, res) => {
    res.json(
      await employees.list(access(res), parse(employeeListSchema, req.query)),
    );
  };

  const get: RequestHandler = async (req, res) => {
    res.json({ data: await employees.get(access(res), idParam(req)) });
  };

  const nextCode: RequestHandler = async (req, res) => {
    const departmentId = parse(
      z.coerce.number().int().positive(),
      req.query.departmentId,
    );
    res.json({
      data: { employeeCode: await employees.nextCode(departmentId) },
    });
  };

  const create: RequestHandler = async (req, res) => {
    const input = parse(employeeCreateSchema, req.body);
    res
      .status(201)
      .json({ data: await employees.create(access(res), input, req.ip) });
  };

  const update: RequestHandler = async (req, res) => {
    const input = parse(employeeUpdateSchema, req.body);
    res.json({
      data: await employees.update(access(res), idParam(req), input, req.ip),
    });
  };

  const deleteAccount: RequestHandler = async (req, res) => {
    res.json({
      data: await employees.deleteAccount(access(res), idParam(req), req.ip),
    });
  };

  const archive: RequestHandler = async (req, res) => {
    res.json({
      data: await employees.archive(access(res), idParam(req), req.ip),
    });
  };

  const history: RequestHandler = async (req, res) => {
    res.json({ data: await employees.history(access(res), idParam(req)) });
  };

  const addHistory: RequestHandler = async (req, res) => {
    const input = parse(serviceHistorySchema, req.body);
    res.status(201).json({
      data: await employees.addHistory(
        access(res),
        idParam(req),
        input,
        req.ip,
      ),
    });
  };

  const removeHistory: RequestHandler = async (req, res) => {
    const eventId = z.coerce
      .number()
      .int()
      .positive()
      .safeParse(req.params.eventId);
    if (!eventId.success) {
      throw new HttpError(404, 'NOT_FOUND', 'Service history entry not found.');
    }
    res.json({
      data: await employees.removeHistory(
        access(res),
        idParam(req),
        eventId.data,
        req.ip,
      ),
    });
  };

  return {
    list,
    get,
    nextCode,
    create,
    update,
    archive,
    deleteAccount,
    history,
    addHistory,
    removeHistory,
  };
}
