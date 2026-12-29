// Controller: department endpoints.
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as departmentService from '../services/department.service.js';

export async function list(req, res, next) {
  try {
    const departments = await departmentService.listDepartments();
    sendSuccess(res, { data: { departments } });
  } catch (err) {
    next(err);
  }
}

export async function getOne(req, res, next) {
  try {
    const department = await departmentService.getDepartment(req.params.id);
    sendSuccess(res, { data: { department } });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const department = await departmentService.createDepartment(req.body, req.user, { ip: req.ip });
    sendCreated(res, { department }, 'Department created.');
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const department = await departmentService.updateDepartment(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: { department }, message: 'Department updated.' });
  } catch (err) {
    next(err);
  }
}
