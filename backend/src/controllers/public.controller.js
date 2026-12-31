// Controller: public homepage & live token display (no login, sanitised data only).
import { sendSuccess } from '../utils/response.js';
import * as queueService from '../services/queue.service.js';
import * as departmentRepo from '../repositories/department.repo.js';
import * as doctorService from '../services/doctor.service.js';
import * as settingsService from '../services/settings.service.js';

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
    const rows = await departmentRepo.listWithCounts({ includeInactive: false });
    sendSuccess(res, {
      data: {
        departments: rows.map((d) => ({
          id: Number(d.id),
          code: d.code,
          name: d.name,
          description: d.description ?? null,
          location: d.location ?? null,
          doctorCount: Number(d.doctor_count ?? 0),
          availableDoctorCount: Number(d.available_doctor_count ?? 0),
          waitingCount: Number(d.waiting_count ?? 0),
        })),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function doctors(req, res, next) {
  try {
    const items = await doctorService.listPublicDoctors(req.query);
    sendSuccess(res, { data: { doctors: items } });
  } catch (err) {
    next(err);
  }
}

export async function info(req, res, next) {
  try {
    sendSuccess(res, { data: await settingsService.getPublicSettings() });
  } catch (err) {
    next(err);
  }
}
