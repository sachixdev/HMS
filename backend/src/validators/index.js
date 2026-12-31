// Request validation chains (express-validator). Route files attach these chains
// and the `validate` middleware. Length limits match the database columns.
import { body, param, query } from 'express-validator';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PHONE_RE = /^\+?[0-9][0-9\-\s]{6,19}$/;
const NAME_RE = /^[A-Za-z][A-Za-z .'\-]{1,119}$/;

const GENDERS = ['MALE', 'FEMALE', 'OTHER'];
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'UNKNOWN'];
const RECORD_TYPES = ['CONSULTATION_NOTE', 'DIAGNOSIS', 'PRESCRIPTION', 'LAB_RESULT', 'VITALS'];
const APPOINTMENT_STATUSES = ['PENDING', 'BOOKED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];
const STAFF_ROLES = ['ADMIN'];
const ALL_ROLES = ['ADMIN', 'PATIENT'];

const validDate = (value) => {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

// express-validator treats a returned string as SUCCESS; custom validators must
// throw (or return a rejected promise) to report an error. These helpers throw.
const dateCustom = (message) => (value) => {
  if (!validDate(value)) throw new Error(message);
  return true;
};
const dobCustom = (value) => {
  const today = new Date().toISOString().slice(0, 10);
  if (!(value >= '1900-01-01' && value <= today)) throw new Error('dateOfBirth must be between 1900-01-01 and today.');
  return true;
};

export const intParam = (name = 'id', label = 'id', max = 2147483647) =>
  param(name).isInt({ min: 1, max }).withMessage(`${label} must be a positive integer.`).toInt();

export const paginationRules = [
  query('page').optional().isInt({ min: 1, max: 100000 }).withMessage('page must be a positive integer.').toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be between 1 and 100.').toInt(),
];

export const dateRangeRules = [
  query('dateFrom').optional({ values: 'falsy' }).matches(DATE_RE).withMessage('dateFrom must use YYYY-MM-DD.').bail().custom(dateCustom('dateFrom is not a valid date.')),
  query('dateTo').optional({ values: 'falsy' }).matches(DATE_RE).withMessage('dateTo must use YYYY-MM-DD.').bail().custom(dateCustom('dateTo is not a valid date.')),
];

const passwordRule = (field) =>
  body(field)
    .isString()
    .withMessage(`${field} must be a string.`)
    .bail()
    .isLength({ min: 8, max: 72 })
    .withMessage(`${field} must be 8 to 72 characters long.`)
    .bail()
    .matches(/[A-Za-z]/)
    .withMessage(`${field} must contain at least one letter.`)
    .bail()
    .matches(/[0-9]/)
    .withMessage(`${field} must contain at least one digit.`);

const nameRule = (field, max = 120) =>
  body(field)
    .isString()
    .withMessage(`${field} is required.`)
    .bail()
    .trim()
    .isLength({ min: 2, max })
    .withMessage(`${field} must be 2 to ${max} characters.`)
    .matches(NAME_RE)
    .withMessage(`${field} may contain letters, spaces, dots, apostrophes and hyphens only.`);

const emailRule = (field = 'email', optional = false) => {
  let chain = body(field);
  chain = optional ? chain.optional({ values: 'falsy' }) : chain;
  return chain.isString().withMessage(`${field} must be a string.`).bail().trim().isLength({ max: 120 }).withMessage(`${field} is too long.`).bail().isEmail().withMessage(`${field} must be a valid e-mail address.`).normalizeEmail({ gmail_remove_dots: false });
};

// ------------------------------------------------------------------- auth
export const authRules = {
  login: [
    body('email').isString().withMessage('email is required.').bail().trim().isLength({ min: 3, max: 120 }).withMessage('email is invalid.').bail().isEmail().withMessage('Enter a valid e-mail address.'),
    body('password').isString().withMessage('password is required.').bail().isLength({ min: 8, max: 200 }).withMessage('password must be at least 8 characters.'),
  ],
  register: [
    nameRule('fullName', 100),
    emailRule('email', false),
    body('dateOfBirth').isString().withMessage('dateOfBirth is required.').bail().matches(DATE_RE).withMessage('dateOfBirth must use YYYY-MM-DD.').bail().custom(dateCustom('dateOfBirth is not a valid date.')).bail().custom(dobCustom),
    body('gender').isIn(GENDERS).withMessage(`gender must be one of ${GENDERS.join(', ')}.`),
    body('phone').isString().withMessage('phone is required.').bail().trim().matches(PHONE_RE).withMessage('phone must be 7 to 20 digits; +, spaces and hyphens are allowed.'),
    body('address').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 255 }).withMessage('address must be at most 255 characters.'),
    body('bloodGroup').optional({ values: 'falsy' }).isIn(BLOOD_GROUPS).withMessage(`bloodGroup must be one of ${BLOOD_GROUPS.join(', ')}.`),
    body('emergencyContactName').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 100 }).withMessage('emergencyContactName must be at most 100 characters.'),
    body('emergencyContactPhone').optional({ values: 'falsy' }).isString().bail().trim().matches(PHONE_RE).withMessage('emergencyContactPhone has an invalid format.'),
    passwordRule('password'),
    body('confirmPassword')
      .isString()
      .withMessage('confirmPassword is required.')
      .bail()
      .custom((value, { req }) => {
        if (value !== req.body.password) throw new Error('Passwords do not match.');
        return true;
      }),
  ],
  profile: [
    body('fullName').optional().isString().bail().trim().isLength({ min: 2, max: 100 }).withMessage('fullName must be 2 to 100 characters.').matches(NAME_RE).withMessage('fullName contains invalid characters.'),
    body('phone').optional({ nullable: true, values: 'falsy' }).isString().bail().trim().matches(PHONE_RE).withMessage('phone has an invalid format.'),
  ],
  changePassword: [
    body('currentPassword').isString().withMessage('currentPassword is required.').bail().isLength({ min: 1, max: 200 }),
    passwordRule('newPassword'),
    body('confirmPassword').isString().bail().custom((v, { req }) => {
      if (v !== req.body.newPassword) throw new Error('Passwords do not match.');
      return true;
    }),
  ],
  preferences: [
    body('appointmentUpdates').optional().isBoolean().toBoolean(),
    body('tokenAlerts').optional().isBoolean().toBoolean(),
    body('announcements').optional().isBoolean().toBoolean(),
  ],
};

// ---------------------------------------------------------------- patients
const patientFieldRules = (optional) => {
  const opt = optional ? { values: 'falsy' } : undefined;
  const req = (chain, msg) => (optional ? chain.optional(opt) : chain.exists({ values: 'falsy' }).withMessage(msg));
  return [
    optional
      ? body('fullName').optional().isString().bail().trim().isLength({ min: 2, max: 120 }).withMessage('fullName must be 2 to 120 characters.').matches(NAME_RE).withMessage('fullName contains invalid characters.')
      : nameRule('fullName', 120),
    req(body('dateOfBirth'), 'dateOfBirth is required.').isString().withMessage('dateOfBirth must be YYYY-MM-DD.').bail().matches(DATE_RE).withMessage('dateOfBirth must use YYYY-MM-DD.').bail().custom(dateCustom('dateOfBirth is not a valid date.')).bail().custom(dobCustom),
    req(body('gender'), 'gender is required.').isIn(GENDERS).withMessage(`gender must be one of ${GENDERS.join(', ')}.`),
    req(body('phone'), 'phone is required.').isString().withMessage('phone must be a string.').bail().trim().matches(PHONE_RE).withMessage('phone must be 7 to 20 digits; +, spaces and hyphens are allowed.'),
    emailRule('email', true),
    body('address').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 255 }).withMessage('address must be at most 255 characters.'),
    body('bloodGroup').optional({ values: 'falsy' }).isIn(BLOOD_GROUPS).withMessage(`bloodGroup must be one of ${BLOOD_GROUPS.join(', ')}.`),
    body('emergencyContactName').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 100 }).withMessage('emergencyContactName must be at most 100 characters.'),
    body('emergencyContactPhone').optional({ values: 'falsy' }).isString().bail().trim().matches(PHONE_RE).withMessage('emergencyContactPhone has an invalid format.'),
  ];
};

export const patientRules = {
  list: [
    query('search').optional({ values: 'falsy' }).isString().trim().isLength({ max: 100 }).withMessage('search must be at most 100 characters.'),
    query('gender').optional({ values: 'falsy' }).isIn(GENDERS).withMessage('gender filter is invalid.'),
    query('bloodGroup').optional({ values: 'falsy' }).isIn(BLOOD_GROUPS).withMessage('bloodGroup filter is invalid.'),
    ...paginationRules,
  ],
  create: patientFieldRules(false),
  update: patientFieldRules(true),
  history: [...paginationRules],
};

// ------------------------------------------------------------- departments
export const departmentRules = {
  create: [
    body('code').isString().withMessage('code is required.').bail().trim().isLength({ min: 2, max: 8 }).withMessage('code must be 2 to 8 letters.').matches(/^[A-Za-z]{2,8}$/).withMessage('code must contain letters only.'),
    nameRule('name', 80),
    body('description').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 255 }).withMessage('description must be at most 255 characters.'),
    body('location').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 120 }).withMessage('location must be at most 120 characters.'),
  ],
  update: [
    body('name').optional().isString().bail().trim().isLength({ min: 2, max: 80 }).withMessage('name must be 2 to 80 characters.').matches(NAME_RE).withMessage('name contains invalid characters.'),
    body('description').optional({ nullable: true }).isString().bail().trim().isLength({ max: 255 }).withMessage('description must be at most 255 characters.'),
    body('location').optional({ nullable: true }).isString().bail().trim().isLength({ max: 120 }).withMessage('location must be at most 120 characters.'),
    body('isActive').optional().isBoolean({ strict: true }).withMessage('isActive must be true or false.').toBoolean(),
  ],
};

// ----------------------------------------------------------------- doctors
const timeRule = (field, optional = false) => {
  let chain = body(field);
  chain = optional ? chain.optional({ values: 'falsy' }) : chain;
  return chain.isString().withMessage(`${field} must be HH:MM.`).bail().matches(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/).withMessage(`${field} must use 24-hour HH:MM.`);
};

export const doctorRules = {
  list: [
    query('departmentId').optional({ values: 'falsy' }).isInt({ min: 1, max: 65535 }).withMessage('departmentId must be a positive integer.').toInt(),
    query('available').optional({ values: 'falsy' }).isIn(['true', 'false', '1', '0']).withMessage('available must be true or false.'),
    query('search').optional({ values: 'falsy' }).isString().trim().isLength({ max: 100 }).withMessage('search must be at most 100 characters.'),
    ...paginationRules,
  ],
  create: [
    nameRule('fullName', 100),
    emailRule('email', true),
    body('phone').optional({ values: 'falsy' }).isString().bail().trim().matches(PHONE_RE).withMessage('phone has an invalid format.'),
    body('departmentId').isInt({ min: 1, max: 65535 }).withMessage('departmentId must be a positive integer.').toInt(),
    body('specialization').isString().withMessage('specialization is required.').bail().trim().isLength({ min: 2, max: 120 }).withMessage('specialization must be 2 to 120 characters.'),
    body('licenseNumber').isString().withMessage('licenseNumber is required.').bail().trim().isLength({ min: 2, max: 40 }).withMessage('licenseNumber must be 2 to 40 characters.'),
    body('roomNumber').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 16 }).withMessage('roomNumber must be at most 16 characters.'),
    body('isAvailable').optional().isBoolean({ strict: true }).withMessage('isAvailable must be true or false.').toBoolean(),
  ],
  update: [
    body('fullName').optional().isString().bail().trim().isLength({ min: 2, max: 100 }).withMessage('fullName must be 2 to 100 characters.').matches(NAME_RE).withMessage('fullName contains invalid characters.'),
    emailRule('email', true),
    body('phone').optional({ nullable: true, values: 'falsy' }).isString().bail().trim().matches(PHONE_RE).withMessage('phone has an invalid format.'),
    body('departmentId').optional().isInt({ min: 1, max: 65535 }).withMessage('departmentId must be a positive integer.').toInt(),
    body('specialization').optional().isString().bail().trim().isLength({ min: 2, max: 120 }).withMessage('specialization must be 2 to 120 characters.'),
    body('licenseNumber').optional().isString().bail().trim().isLength({ min: 2, max: 40 }).withMessage('licenseNumber must be 2 to 40 characters.'),
    body('roomNumber').optional({ nullable: true }).isString().bail().trim().isLength({ max: 16 }).withMessage('roomNumber must be at most 16 characters.'),
    body('isAvailable').optional().isBoolean({ strict: true }).withMessage('isAvailable must be true or false.').toBoolean(),
    body('isActive').optional().isBoolean({ strict: true }).withMessage('isActive must be true or false.').toBoolean(),
  ],
  schedules: [
    body('schedules').isArray({ max: 21 }).withMessage('schedules must be an array of at most 21 windows.'),
    body('schedules.*.dayOfWeek').isInt({ min: 1, max: 7 }).withMessage('dayOfWeek must be 1 (Monday) to 7 (Sunday).').toInt(),
    body('schedules.*.startTime').matches(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/).withMessage('startTime must use 24-hour HH:MM.'),
    body('schedules.*.endTime').matches(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/).withMessage('endTime must use 24-hour HH:MM.'),
    body('schedules.*.slotMinutes').optional().isInt({ min: 5, max: 240 }).withMessage('slotMinutes must be between 5 and 240.').toInt(),
    body('schedules.*.isActive').optional().isBoolean({ strict: true }).withMessage('isActive must be true or false.').toBoolean(),
  ],
  slots: [query('date').isString().matches(DATE_RE).withMessage('date must use YYYY-MM-DD.').bail().custom(dateCustom('date is not a valid date.'))],
};

// ------------------------------------------------------------- appointments
export const appointmentRules = {
  list: [
    query('date').optional({ values: 'falsy' }).matches(DATE_RE).withMessage('date must use YYYY-MM-DD.').bail().custom(dateCustom('date is not a valid date.')),
    query('doctorId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('doctorId must be a positive integer.').toInt(),
    query('patientId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('patientId must be a positive integer.').toInt(),
    query('status').optional({ values: 'falsy' }).isIn(APPOINTMENT_STATUSES).withMessage('status filter is invalid.'),
    query('search').optional({ values: 'falsy' }).isString().trim().isLength({ max: 100 }).withMessage('search must be at most 100 characters.'),
    ...paginationRules,
  ],
  book: [
    body('patientId').isInt({ min: 1 }).withMessage('patientId must be a positive integer.').toInt(),
    body('doctorId').isInt({ min: 1 }).withMessage('doctorId must be a positive integer.').toInt(),
    body('date').isString().matches(DATE_RE).withMessage('date must use YYYY-MM-DD.').bail().custom(dateCustom('date is not a valid date.')),
    body('time').isString().matches(TIME_RE).withMessage('time must use 24-hour HH:MM.'),
    body('durationMinutes').optional({ values: 'falsy' }).isInt({ min: 5, max: 120 }).withMessage('durationMinutes must be between 5 and 120.').toInt(),
    body('reason').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 255 }).withMessage('reason must be at most 255 characters.'),
  ],
  reschedule: [
    body('date').isString().matches(DATE_RE).withMessage('date must use YYYY-MM-DD.').bail().custom(dateCustom('date is not a valid date.')),
    body('time').isString().matches(TIME_RE).withMessage('time must use 24-hour HH:MM.'),
    body('durationMinutes').optional({ values: 'falsy' }).isInt({ min: 5, max: 120 }).withMessage('durationMinutes must be between 5 and 120.').toInt(),
    body('reason').isString().withMessage('reason is required.').bail().trim().isLength({ min: 3, max: 255 }).withMessage('reason must be 3 to 255 characters.'),
  ],
  cancel: [body('reason').isString().withMessage('reason is required.').bail().trim().isLength({ min: 3, max: 255 }).withMessage('reason must be 3 to 255 characters.')],
  checkIn: [body('departmentId').optional({ values: 'falsy' }).isInt({ min: 1, max: 65535 }).withMessage('departmentId must be a positive integer.').toInt()],
};

// ------------------------------------------------------------------ visits
export const visitRules = {
  list: [
    query('status').optional({ values: 'falsy' }).isIn(['OPEN', 'CLOSED']).withMessage('status filter is invalid.'),
    query('date').optional({ values: 'falsy' }).matches(DATE_RE).withMessage('date must use YYYY-MM-DD.').bail().custom(dateCustom('date is not a valid date.')),
    query('patientId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('patientId must be a positive integer.').toInt(),
    ...paginationRules,
  ],
  create: [
    body('patientId').isInt({ min: 1 }).withMessage('patientId must be a positive integer.').toInt(),
    body('chiefComplaint').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 500 }).withMessage('chiefComplaint must be at most 500 characters.'),
  ],
};

// ------------------------------------------------------------------- queue
export const queueRules = {
  entryByToken: [
    param('tokenId').isString().trim().isLength({ min: 1, max: 24 }).withMessage('tokenId must be 1 to 24 characters.'),
  ],
  checkIn: [
    body('departmentId').isInt({ min: 1, max: 65535 }).withMessage('departmentId must be a positive integer.').toInt(),
    body('visitId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('visitId must be a positive integer.').toInt(),
    body('appointmentId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('appointmentId must be a positive integer.').toInt(),
    body('patientId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('patientId must be a positive integer.').toInt(),
    body('chiefComplaint').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 500 }).withMessage('chiefComplaint must be at most 500 characters.'),
    body().custom((_, { req }) => {
      if (!req.body.visitId && !req.body.appointmentId && !req.body.patientId) {
        throw new Error('Provide visitId, appointmentId or patientId.');
      }
      return true;
    }),
  ],
  callNext: [body('doctorId').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('doctorId must be a positive integer.').toInt()],
  priority: [
    body('priorityLevel').isInt({ min: 1, max: 5 }).withMessage('priorityLevel must be an integer from 1 (Routine) to 5 (Critical).').toInt(),
    body('reason').isString().withMessage('A reason is required.').bail().trim().isLength({ min: 5, max: 255 }).withMessage('reason must be 5 to 255 characters.'),
    body('clinicalAuthorizer').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 120 }).withMessage('clinicalAuthorizer must be at most 120 characters.'),
    body('isDemoScenario').optional().isBoolean().toBoolean(),
  ],
  complete: [
    body('notes').optional({ values: 'falsy' }).isString().withMessage('notes must be a string.').bail().trim().isLength({ max: 4000 }).withMessage('notes must be at most 4000 characters.'),
  ],
  transfer: [
    body('toDepartmentId').isInt({ min: 1, max: 65535 }).withMessage('toDepartmentId must be a positive integer.').toInt(),
    body('reason').isString().withMessage('A reason is required.').bail().trim().isLength({ min: 5, max: 255 }).withMessage('reason must be 5 to 255 characters.'),
  ],
  cancel: [body('reason').isString().withMessage('A reason is required.').bail().trim().isLength({ min: 3, max: 255 }).withMessage('reason must be 3 to 255 characters.')],
};

// ---------------------------------------------------------- medical records
const vitalRules = (optional) => {
  const pick = (chain) => (optional ? chain.optional({ values: 'falsy' }) : chain.optional({ values: 'falsy' }));
  return [
    pick(body('bloodPressure')).isString().bail().trim().isLength({ max: 20 }).withMessage('bloodPressure must be at most 20 characters.'),
    pick(body('temperatureC')).isFloat({ min: 25, max: 45 }).withMessage('temperatureC must be between 25.0 and 45.0.').toFloat(),
    pick(body('pulseBpm')).isInt({ min: 20, max: 260 }).withMessage('pulseBpm must be between 20 and 260.').toInt(),
    pick(body('weightKg')).isFloat({ min: 0.5, max: 400 }).withMessage('weightKg must be between 0.5 and 400.').toFloat(),
    pick(body('heightCm')).isFloat({ min: 20, max: 260 }).withMessage('heightCm must be between 20 and 260.').toFloat(),
  ];
};

export const recordRules = {
  list: [
    query('visitId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('visitId must be a positive integer.').toInt(),
    query('patientId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('patientId must be a positive integer.').toInt(),
    query('recordType').optional({ values: 'falsy' }).isIn(RECORD_TYPES).withMessage('recordType filter is invalid.'),
    ...paginationRules,
  ],
  create: [
    body('visitId').isInt({ min: 1 }).withMessage('visitId must be a positive integer.').toInt(),
    body('doctorId').optional({ values: 'falsy', nullable: true }).isInt({ min: 1 }).toInt(),
    body('recordType').isIn(RECORD_TYPES).withMessage(`recordType must be one of ${RECORD_TYPES.join(', ')}.`),
    body('title').isString().withMessage('title is required.').bail().trim().isLength({ min: 2, max: 150 }).withMessage('title must be 2 to 150 characters.'),
    body('content').isString().withMessage('content is required.').bail().trim().isLength({ min: 2, max: 10000 }).withMessage('content must be 2 to 10000 characters.'),
    body('clinicalAuthorizer').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 120 }),
    body('isReleased').optional().isBoolean().toBoolean(),
    body('isClinicalLocked').optional().isBoolean().toBoolean(),
    ...vitalRules(false),
  ],
  update: [
    body('recordType').optional().isIn(RECORD_TYPES).withMessage('recordType is invalid.'),
    body('title').optional().isString().bail().trim().isLength({ min: 2, max: 150 }).withMessage('title must be 2 to 150 characters.'),
    body('content').optional().isString().bail().trim().isLength({ min: 2, max: 10000 }).withMessage('content must be 2 to 10000 characters.'),
    body('clinicalAuthorizer').optional({ values: 'falsy', nullable: true }).isString().bail().trim().isLength({ max: 120 }),
    body('isReleased').optional().isBoolean().toBoolean(),
    body('isClinicalLocked').optional().isBoolean().toBoolean(),
    ...vitalRules(true),
  ],
};

// --------------------------------------------------- analytics and reports
export const analyticsRules = {
  range: [...dateRangeRules],
  trends: [query('days').optional({ values: 'falsy' }).isInt({ min: 1, max: 90 }).withMessage('days must be between 1 and 90.').toInt()],
};

export const reportRules = {
  export: [
    param('type').matches(/^(patients|appointments|queue-history|analytics-summary)\.csv$/).withMessage('Report type must be one of patients.csv, appointments.csv, queue-history.csv, analytics-summary.csv.'),
    ...dateRangeRules,
  ],
};

// -------------------------------------------------------- staff and audit
export const userRules = {
  list: [
    query('role').optional({ values: 'falsy' }).isIn(ALL_ROLES).withMessage('role filter is invalid.'),
    query('isActive').optional({ values: 'falsy' }).isIn(['true', 'false', '1', '0']).withMessage('isActive must be true or false.'),
    query('search').optional({ values: 'falsy' }).isString().trim().isLength({ max: 100 }).withMessage('search must be at most 100 characters.'),
    ...paginationRules,
  ],
  create: [
    nameRule('fullName', 100),
    emailRule('email', false),
    passwordRule('password'),
    body('role').isIn(ALL_ROLES).withMessage('role must be ADMIN or PATIENT.'),
    body('phone').optional({ values: 'falsy' }).isString().bail().trim().matches(PHONE_RE).withMessage('phone has an invalid format.'),
  ],
  update: [
    body('fullName').optional().isString().bail().trim().isLength({ min: 2, max: 100 }).withMessage('fullName must be 2 to 100 characters.').matches(NAME_RE).withMessage('fullName contains invalid characters.'),
    body('phone').optional({ nullable: true }).isString().bail().trim().isLength({ max: 20 }).withMessage('phone must be at most 20 characters.'),
    body('role').optional().isIn(STAFF_ROLES).withMessage('role is invalid.'),
    body('isActive').optional().isBoolean({ strict: true }).withMessage('isActive must be true or false.').toBoolean(),
  ],
  resetPassword: [passwordRule('password')],
};

export const auditRules = {
  list: [
    query('action').optional({ values: 'falsy' }).isString().trim().isLength({ max: 60 }).withMessage('action must be at most 60 characters.'),
    query('entityType').optional({ values: 'falsy' }).isString().trim().isLength({ max: 40 }).withMessage('entityType must be at most 40 characters.'),
    query('userId').optional({ values: 'falsy' }).isInt({ min: 1 }).withMessage('userId must be a positive integer.').toInt(),
    ...dateRangeRules,
    ...paginationRules,
  ],
};
