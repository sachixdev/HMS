// Controller: public live token display (no login, sanitised data only).
import { sendSuccess } from '../utils/response.js';
import * as queueService from '../services/queue.service.js';
import * as departmentRepo from '../repositories/department.repo.js';

export async function display(req, res, next) {
  try {
    sendSuccess(res, { data: await queueService.getPublicDisplay() });
  } catch (err) {
    next(err);
  }
}

export async function department(req, res, next) {
  try {
    sendSuccess(res, { data: await queueService.getPublicDepartment(req.params.code) });
  } catch (err) {
    next(err);
  }
}

export async function departments(req, res, next) {
  try {
    const rows = await departmentRepo.listActive();
    sendSuccess(res, {
      data: {
        departments: rows.map((d) => ({
          id: Number(d.id),
          code: d.code,
          name: d.name,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
}
