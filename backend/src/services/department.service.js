// Service: departments. Safe deactivation blocks while the department still has
// active queue entries or upcoming appointments. Departments are never hard-deleted
// because visits, queue entries and appointments reference them.
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { mapDepartmentWithCounts, mapDepartment } from '../utils/mappers.js';
import * as departmentRepo from '../repositories/department.repo.js';
import * as auditService from './audit.service.js';

export async function listDepartments() {
  const rows = await departmentRepo.listWithCounts({ includeInactive: true });
  return rows.map(mapDepartmentWithCounts);
}

export async function getDepartment(id) {
  const row = await departmentRepo.findById(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
  return mapDepartment(row);
}

export async function createDepartment(input, actor, meta = {}) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim().replace(/\s+/g, ' ');
  const id = await withTransaction(async (conn) => {
    if (await departmentRepo.codeExists(code)) {
      throw new ApiError(409, 'DUPLICATE_RECORD', `A department with code "${code}" already exists.`);
    }
    if (await departmentRepo.nameExists(name)) {
      throw new ApiError(409, 'DUPLICATE_RECORD', `A department named "${name}" already exists.`);
    }
    const newId = await departmentRepo.create(conn, {
      code,
      name,
      description: input.description ? input.description.trim() : null,
      location: input.location ? input.location.trim() : null,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'DEPARTMENT_CREATED',
      entityType: 'DEPARTMENT',
      entityId: String(newId),
      description: `Created department ${code} (${name})`,
      metadata: { code, name },
      ipAddress: meta.ip,
    });
    return newId;
  });
  return getDepartment(id);
}

export async function updateDepartment(id, input, actor, meta = {}) {
  const fields = {};
  if (input.name !== undefined) fields.name = input.name.trim().replace(/\s+/g, ' ');
  if (input.description !== undefined) fields.description = input.description ? input.description.trim() : null;
  if (input.location !== undefined) fields.location = input.location ? input.location.trim() : null;
  if (input.isActive !== undefined) fields.isActive = input.isActive ? 1 : 0;
  if (Object.keys(fields).length === 0) throw ApiError.badRequest('No updatable fields were supplied.');

  await withTransaction(async (conn) => {
    const current = await departmentRepo.findByIdForUpdate(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');

    if (fields.name !== undefined && fields.name !== current.name) {
      if (await departmentRepo.nameExists(fields.name, id)) {
        throw new ApiError(409, 'DUPLICATE_RECORD', `A department named "${fields.name}" already exists.`);
      }
    }

    const deactivating = fields.isActive === 0 && Boolean(current.is_active);
    if (deactivating) {
      const activeEntries = await departmentRepo.countActiveQueueEntries(conn, id);
      if (activeEntries > 0) {
        throw new ApiError(
          409,
          'RECORD_IN_USE',
          `Department cannot be deactivated while ${activeEntries} active queue entr${activeEntries === 1 ? 'y exists' : 'ies exist'}. Complete, cancel or transfer them first.`,
          { activeQueueEntries: activeEntries }
        );
      }
      const upcoming = await departmentRepo.countUpcomingAppointments(conn, id);
      if (upcoming > 0) {
        throw new ApiError(
          409,
          'RECORD_IN_USE',
          `Department cannot be deactivated while ${upcoming} upcoming appointment${upcoming === 1 ? '' : 's'} exist for its doctors.`,
          { upcomingAppointments: upcoming }
        );
      }
    }

    await departmentRepo.update(conn, id, fields);
    const action = deactivating ? 'DEPARTMENT_DEACTIVATED' : fields.isActive === 1 && !current.is_active ? 'DEPARTMENT_REACTIVATED' : 'DEPARTMENT_UPDATED';
    await auditService.record(conn, {
      userId: actor.id,
      action,
      entityType: 'DEPARTMENT',
      entityId: String(id),
      description: `${action === 'DEPARTMENT_UPDATED' ? 'Updated' : action === 'DEPARTMENT_DEACTIVATED' ? 'Deactivated' : 'Reactivated'} department ${current.code}`,
      metadata: { fields: Object.keys(fields), isActive: fields.isActive },
      ipAddress: meta.ip,
    });
  });

  return getDepartment(id);
}
