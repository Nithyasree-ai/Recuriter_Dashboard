/**
 * Strict schema validation, date classification, CSV parsing, and reconciliation
 * for the Swynex Technologies simulated recruitment portal (Curriculum V2 / Task 03).
 *
 * Design rule: NEVER silently replace, coerce, or impute missing/malformed values.
 */

export const REQUIRED_FIELDS = Object.freeze([
  'application_id',
  'role',
  'status',
  'submitted_date',
  'reviewer_role',
]);

export const REVIEW_MUTABLE_FIELDS = Object.freeze([
  'status',
  'reviewer_role',
  'decision',
  'notes',
  'actor_role',
  'override_viewer_assignment',
]);

export const IMMUTABLE_INPUT_FIELDS = Object.freeze([
  'application_id',
  'role',
  'submitted_date',
]);

export const ALLOWED_ROLES = Object.freeze(['owner', 'agent', 'requester']);
export const ALLOWED_STATUSES = Object.freeze(['open', 'pending', 'closed']);
export const ALLOWED_REVIEWER_ROLES = Object.freeze(['recruiter', 'viewer']);
export const ALLOWED_REVIEW_DECISIONS = Object.freeze([
  'approved',
  'needs_info',
  'rejected',
  'hold',
  'no_change',
]);

export const APPLICATION_ID_REGEX = /^APPLICATION-\d{4,}$/;
export const SYNTHETIC_DATE_LABEL_REGEX = /^Submitted Date [1-9]\d*$/;
export const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
export const ISO_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

export const MAX_NOTES_LENGTH = 1000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isMissingValue(value) {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '')
  );
}

function isValidCalendarDate(yearStr, monthStr, dayStr) {
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function isValidTime(hourStr, minStr, secStr) {
  const hour = Number(hourStr);
  const min = Number(minStr);
  const sec = secStr === undefined ? 0 : Number(secStr);
  return hour >= 0 && hour <= 23 && min >= 0 && min <= 59 && sec >= 0 && sec <= 59;
}

/**
 * Classifies submitted_date without altering or fabricating the raw value.
 * Supports:
 *   - Synthetic placeholder labels from mock-input.json ("Submitted Date 1" .. "Submitted Date N")
 *   - Strict ISO-8601 date ("YYYY-MM-DD") or datetime ("YYYY-MM-DDTHH:mm(:ss)?(Z|±HH:mm)")
 */
export function classifySubmittedDate(value) {
  if (isMissingValue(value)) {
    return { format: 'missing', valid: false, reason: 'submitted_date is missing or empty.' };
  }
  if (typeof value !== 'string') {
    return { format: 'malformed', valid: false, reason: `Expected string, received ${typeof value}.` };
  }
  if (value !== value.trim()) {
    return {
      format: 'malformed',
      valid: false,
      reason: 'submitted_date contains leading or trailing whitespace.',
    };
  }
  if (SYNTHETIC_DATE_LABEL_REGEX.test(value)) {
    return { format: 'synthetic_label', valid: true, reason: null };
  }
  const dateOnlyMatch = ISO_DATE_ONLY_REGEX.exec(value);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch;
    if (isValidCalendarDate(y, m, d)) {
      return { format: 'iso_date', valid: true, reason: null };
    }
    return { format: 'malformed', valid: false, reason: `Calendar date "${value}" does not exist.` };
  }
  const dateTimeMatch = ISO_DATETIME_REGEX.exec(value);
  if (dateTimeMatch) {
    const [, y, m, d, hh, mm, ss, tz] = dateTimeMatch;
    if (!isValidCalendarDate(y, m, d)) {
      return { format: 'malformed', valid: false, reason: `Calendar date in "${value}" does not exist.` };
    }
    if (!isValidTime(hh, mm, ss)) {
      return { format: 'malformed', valid: false, reason: `Time portion in "${value}" is out of range.` };
    }
    if (tz !== 'Z') {
      const [tzH, tzM] = tz.slice(1).split(':').map(Number);
      if (tzH > 23 || tzM > 59) {
        return { format: 'malformed', valid: false, reason: `Timezone offset "${tz}" is invalid.` };
      }
    }
    return { format: 'iso_datetime', valid: true, reason: null };
  }
  return {
    format: 'malformed',
    valid: false,
    reason:
      'Must match synthetic label "Submitted Date <N>" (e.g. "Submitted Date 1") or ISO-8601 date/datetime (e.g. "2027-01-01").',
  };
}

export function validateApplicationId(value) {
  if (isMissingValue(value)) {
    return { valid: false, code: 'MISSING_FIELD', message: 'application_id is required and cannot be empty.' };
  }
  if (typeof value !== 'string') {
    return { valid: false, code: 'INVALID_TYPE', message: `application_id must be a string, received ${typeof value}.` };
  }
  if (!APPLICATION_ID_REGEX.test(value)) {
    return {
      valid: false,
      code: 'INVALID_APPLICATION_ID',
      message: `application_id "${value}" must match pattern APPLICATION-0001 (uppercase prefix + hyphen + at least 4 digits).`,
    };
  }
  return { valid: true, code: null, message: null };
}

/**
 * Validates a single application record strictly against all 5 required fields.
 * Never mutates the input record.
 */
export function validateApplicationRecord(record, index = 0) {
  const errors = [];
  const warnings = [];
  const missingFields = [];
  const fieldStatus = {};

  if (!isPlainObject(record)) {
    return {
      index,
      application_id: null,
      valid: false,
      has_missing: true,
      date_format: 'missing',
      missing_fields: [...REQUIRED_FIELDS],
      errors: [
        {
          index,
          field: '$record',
          code: 'INVALID_RECORD_TYPE',
          message: `Record at index ${index} must be a JSON object.`,
          received: record === null ? null : typeof record,
        },
      ],
      warnings: [],
      field_status: Object.fromEntries(
        REQUIRED_FIELDS.map((field) => [
          field,
          { present: false, valid: false, value: null, code: 'INVALID_RECORD_TYPE' },
        ])
      ),
    };
  }

  // 1. application_id
  const idCheck = validateApplicationId(record.application_id);
  const idPresent = Object.prototype.hasOwnProperty.call(record, 'application_id') && !isMissingValue(record.application_id);
  if (!idPresent) missingFields.push('application_id');
  fieldStatus.application_id = {
    present: idPresent,
    valid: idCheck.valid,
    value: Object.prototype.hasOwnProperty.call(record, 'application_id') ? record.application_id : undefined,
    code: idCheck.code,
  };
  if (!idCheck.valid) {
    errors.push({
      index,
      field: 'application_id',
      code: idCheck.code,
      message: idCheck.message,
      received: record.application_id ?? null,
    });
  }

  // 2. role
  const roleVal = record.role;
  const rolePresent = Object.prototype.hasOwnProperty.call(record, 'role') && !isMissingValue(roleVal);
  if (!rolePresent) {
    missingFields.push('role');
    fieldStatus.role = { present: false, valid: false, value: roleVal, code: 'MISSING_FIELD' };
    errors.push({
      index,
      field: 'role',
      code: 'MISSING_FIELD',
      message: 'role is required and cannot be empty.',
      received: roleVal ?? null,
      allowed: [...ALLOWED_ROLES],
    });
  } else if (typeof roleVal !== 'string') {
    fieldStatus.role = { present: true, valid: false, value: roleVal, code: 'INVALID_TYPE' };
    errors.push({
      index,
      field: 'role',
      code: 'INVALID_TYPE',
      message: `role must be a string, received ${typeof roleVal}.`,
      received: roleVal,
      allowed: [...ALLOWED_ROLES],
    });
  } else if (!ALLOWED_ROLES.includes(roleVal)) {
    fieldStatus.role = { present: true, valid: false, value: roleVal, code: 'INVALID_ENUM_ROLE' };
    errors.push({
      index,
      field: 'role',
      code: 'INVALID_ENUM_ROLE',
      message: `role "${roleVal}" is not allowed. Expected one of: ${ALLOWED_ROLES.join(', ')}.`,
      received: roleVal,
      allowed: [...ALLOWED_ROLES],
    });
  } else {
    fieldStatus.role = { present: true, valid: true, value: roleVal, code: null };
  }

  // 3. status
  const statusVal = record.status;
  const statusPresent = Object.prototype.hasOwnProperty.call(record, 'status') && !isMissingValue(statusVal);
  if (!statusPresent) {
    missingFields.push('status');
    fieldStatus.status = { present: false, valid: false, value: statusVal, code: 'MISSING_FIELD' };
    errors.push({
      index,
      field: 'status',
      code: 'MISSING_FIELD',
      message: 'status is required and cannot be empty.',
      received: statusVal ?? null,
      allowed: [...ALLOWED_STATUSES],
    });
  } else if (typeof statusVal !== 'string') {
    fieldStatus.status = { present: true, valid: false, value: statusVal, code: 'INVALID_TYPE' };
    errors.push({
      index,
      field: 'status',
      code: 'INVALID_TYPE',
      message: `status must be a string, received ${typeof statusVal}.`,
      received: statusVal,
      allowed: [...ALLOWED_STATUSES],
    });
  } else if (!ALLOWED_STATUSES.includes(statusVal)) {
    fieldStatus.status = { present: true, valid: false, value: statusVal, code: 'INVALID_ENUM_STATUS' };
    errors.push({
      index,
      field: 'status',
      code: 'INVALID_ENUM_STATUS',
      message: `status "${statusVal}" is not allowed. Expected one of: ${ALLOWED_STATUSES.join(', ')}.`,
      received: statusVal,
      allowed: [...ALLOWED_STATUSES],
    });
  } else {
    fieldStatus.status = { present: true, valid: true, value: statusVal, code: null };
  }

  // 4. submitted_date
  const dateVal = record.submitted_date;
  const datePresent = Object.prototype.hasOwnProperty.call(record, 'submitted_date') && !isMissingValue(dateVal);
  const dateCheck = classifySubmittedDate(dateVal);
  if (!datePresent) {
    missingFields.push('submitted_date');
    fieldStatus.submitted_date = {
      present: false,
      valid: false,
      value: dateVal,
      format: 'missing',
      code: 'MISSING_FIELD',
    };
    errors.push({
      index,
      field: 'submitted_date',
      code: 'MISSING_FIELD',
      message: 'submitted_date is required and cannot be empty.',
      received: dateVal ?? null,
    });
  } else if (typeof dateVal !== 'string') {
    fieldStatus.submitted_date = {
      present: true,
      valid: false,
      value: dateVal,
      format: 'malformed',
      code: 'INVALID_TYPE',
    };
    errors.push({
      index,
      field: 'submitted_date',
      code: 'INVALID_TYPE',
      message: `submitted_date must be a string, received ${typeof dateVal}.`,
      received: dateVal,
    });
  } else if (!dateCheck.valid) {
    fieldStatus.submitted_date = {
      present: true,
      valid: false,
      value: dateVal,
      format: dateCheck.format,
      code: 'INVALID_SUBMITTED_DATE',
    };
    errors.push({
      index,
      field: 'submitted_date',
      code: 'INVALID_SUBMITTED_DATE',
      message: dateCheck.reason,
      received: dateVal,
    });
  } else {
    fieldStatus.submitted_date = {
      present: true,
      valid: true,
      value: dateVal,
      format: dateCheck.format,
      code: null,
    };
    if (dateCheck.format === 'synthetic_label') {
      warnings.push({
        index,
        field: 'submitted_date',
        code: 'NON_ISO_SYNTHETIC_LABEL',
        message: `Preserved synthetic non-ISO date label "${dateVal}" verbatim without mutation.`,
      });
    }
  }

  // 5. reviewer_role
  const revVal = record.reviewer_role;
  const revPresent = Object.prototype.hasOwnProperty.call(record, 'reviewer_role') && !isMissingValue(revVal);
  if (!revPresent) {
    missingFields.push('reviewer_role');
    fieldStatus.reviewer_role = { present: false, valid: false, value: revVal, code: 'MISSING_FIELD' };
    errors.push({
      index,
      field: 'reviewer_role',
      code: 'MISSING_FIELD',
      message: 'reviewer_role is required and cannot be empty.',
      received: revVal ?? null,
      allowed: [...ALLOWED_REVIEWER_ROLES],
    });
  } else if (typeof revVal !== 'string') {
    fieldStatus.reviewer_role = { present: true, valid: false, value: revVal, code: 'INVALID_TYPE' };
    errors.push({
      index,
      field: 'reviewer_role',
      code: 'INVALID_TYPE',
      message: `reviewer_role must be a string, received ${typeof revVal}.`,
      received: revVal,
      allowed: [...ALLOWED_REVIEWER_ROLES],
    });
  } else if (!ALLOWED_REVIEWER_ROLES.includes(revVal)) {
    fieldStatus.reviewer_role = { present: true, valid: false, value: revVal, code: 'INVALID_ENUM_REVIEWER_ROLE' };
    errors.push({
      index,
      field: 'reviewer_role',
      code: 'INVALID_ENUM_REVIEWER_ROLE',
      message: `reviewer_role "${revVal}" is not allowed. Expected one of: ${ALLOWED_REVIEWER_ROLES.join(', ')}.`,
      received: revVal,
      allowed: [...ALLOWED_REVIEWER_ROLES],
    });
  } else {
    fieldStatus.reviewer_role = { present: true, valid: true, value: revVal, code: null };
  }

  // Warn on unexpected extra keys
  for (const key of Object.keys(record)) {
    if (!REQUIRED_FIELDS.includes(key)) {
      warnings.push({
        index,
        field: key,
        code: 'UNKNOWN_FIELD',
        message: `Unexpected field "${key}" is outside the 5 documented input fields.`,
      });
    }
  }

  return {
    index,
    application_id: typeof record.application_id === 'string' ? record.application_id : null,
    valid: errors.length === 0,
    has_missing: missingFields.length > 0,
    date_format: dateCheck.format,
    missing_fields: missingFields,
    errors,
    warnings,
    field_status: fieldStatus,
  };
}

/**
 * Validates an entire dataset (array of records).
 * Empty datasets are explicitly flagged as invalid with EMPTY_DATASET.
 */
export function validateDataset(records) {
  if (!Array.isArray(records)) {
    return {
      valid: false,
      empty: false,
      code: 'INVALID_DATASET_TYPE',
      message: 'Dataset must be a JSON array of application records.',
      errors: [
        {
          index: null,
          field: '$dataset',
          code: 'INVALID_DATASET_TYPE',
          message: `Expected array, received ${records === null ? 'null' : typeof records}.`,
        },
      ],
      warnings: [],
      results: [],
      summary: {
        total: 0,
        valid_records: 0,
        invalid_records: 0,
        missing_field_records: 0,
        duplicate_ids: [],
        open: 0,
        pending: 0,
        closed: 0,
      },
    };
  }

  if (records.length === 0) {
    return {
      valid: false,
      empty: true,
      code: 'EMPTY_DATASET',
      message: 'Dataset is empty (0 records). No values were fabricated or imputed.',
      errors: [
        {
          index: null,
          field: '$dataset',
          code: 'EMPTY_DATASET',
          message: 'At least 1 application record is required; received an empty array [].',
        },
      ],
      warnings: [],
      results: [],
      summary: {
        total: 0,
        valid_records: 0,
        invalid_records: 0,
        missing_field_records: 0,
        duplicate_ids: [],
        open: 0,
        pending: 0,
        closed: 0,
      },
    };
  }

  const seenIds = new Map();
  const duplicateIds = [];
  const allErrors = [];
  const allWarnings = [];
  const results = [];

  let validCount = 0;
  let missingCount = 0;
  let open = 0;
  let pending = 0;
  let closed = 0;

  records.forEach((record, index) => {
    const res = validateApplicationRecord(record, index);

    if (res.application_id && APPLICATION_ID_REGEX.test(res.application_id)) {
      if (seenIds.has(res.application_id)) {
        duplicateIds.push(res.application_id);
        const dupError = {
          index,
          field: 'application_id',
          code: 'DUPLICATE_APPLICATION_ID',
          message: `Duplicate application_id "${res.application_id}" also seen at index ${seenIds.get(res.application_id)}.`,
          received: res.application_id,
        };
        res.errors.push(dupError);
        res.valid = false;
      } else {
        seenIds.set(res.application_id, index);
      }
    }

    if (res.valid) validCount += 1;
    if (res.has_missing) missingCount += 1;
    if (isPlainObject(record)) {
      if (record.status === 'open') open += 1;
      else if (record.status === 'pending') pending += 1;
      else if (record.status === 'closed') closed += 1;
    }

    allErrors.push(...res.errors);
    allWarnings.push(...res.warnings);
    results.push(res);
  });

  const invalidCount = records.length - validCount;

  return {
    valid: allErrors.length === 0,
    empty: false,
    code: allErrors.length === 0 ? 'VALID_DATASET' : 'VALIDATION_FAILED',
    message:
      allErrors.length === 0
        ? `All ${records.length} records passed strict schema validation.`
        : `Validation failed with ${allErrors.length} error(s) across ${invalidCount} record(s).`,
    errors: allErrors,
    warnings: allWarnings,
    results,
    summary: {
      total: records.length,
      valid_records: validCount,
      invalid_records: invalidCount,
      missing_field_records: missingCount,
      duplicate_ids: [...new Set(duplicateIds)],
      open,
      pending,
      closed,
    },
  };
}

/**
 * Validates a recruiter review submission payload.
 */
export function validateReviewPayload(payload, headerRole = null) {
  const errors = [];

  if (!isPlainObject(payload)) {
    return {
      valid: false,
      httpStatus: 400,
      code: 'INVALID_BODY',
      errors: [{ field: '$body', code: 'INVALID_BODY', message: 'Request body must be a JSON object.' }],
    };
  }

  // Reject attempts to overwrite immutable input fields
  for (const field of IMMUTABLE_INPUT_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      errors.push({
        field,
        code: 'IMMUTABLE_FIELD_EDIT',
        message: `Field "${field}" is immutable during recruiter review and cannot be overwritten.`,
      });
    }
  }

  // Determine & verify actor_role
  const bodyRole = payload.actor_role;
  if (headerRole && bodyRole && headerRole !== bodyRole) {
    errors.push({
      field: 'actor_role',
      code: 'ROLE_HEADER_MISMATCH',
      message: `x-reviewer-role header ("${headerRole}") does not match body actor_role ("${bodyRole}").`,
    });
  }
  const actorRole = headerRole || bodyRole;
  if (isMissingValue(actorRole)) {
    errors.push({
      field: 'actor_role',
      code: 'MISSING_ACTOR_ROLE',
      message: 'actor_role (or x-reviewer-role header) is required. Allowed: recruiter, viewer.',
      allowed: [...ALLOWED_REVIEWER_ROLES],
    });
  } else if (!ALLOWED_REVIEWER_ROLES.includes(actorRole)) {
    errors.push({
      field: 'actor_role',
      code: 'INVALID_ENUM_REVIEWER_ROLE',
      message: `actor_role "${actorRole}" is invalid. Allowed: ${ALLOWED_REVIEWER_ROLES.join(', ')}.`,
      allowed: [...ALLOWED_REVIEWER_ROLES],
    });
  }

  // Optional status update
  if (Object.prototype.hasOwnProperty.call(payload, 'status') && payload.status !== undefined) {
    if (isMissingValue(payload.status) || typeof payload.status !== 'string') {
      errors.push({
        field: 'status',
        code: 'INVALID_ENUM_STATUS',
        message: `status must be one of: ${ALLOWED_STATUSES.join(', ')}.`,
        allowed: [...ALLOWED_STATUSES],
      });
    } else if (!ALLOWED_STATUSES.includes(payload.status)) {
      errors.push({
        field: 'status',
        code: 'INVALID_ENUM_STATUS',
        message: `status "${payload.status}" is not allowed. Expected one of: ${ALLOWED_STATUSES.join(', ')}.`,
        allowed: [...ALLOWED_STATUSES],
      });
    }
  }

  // Optional reviewer_role reassignment
  if (
    Object.prototype.hasOwnProperty.call(payload, 'reviewer_role') &&
    payload.reviewer_role !== undefined
  ) {
    if (isMissingValue(payload.reviewer_role) || typeof payload.reviewer_role !== 'string') {
      errors.push({
        field: 'reviewer_role',
        code: 'INVALID_ENUM_REVIEWER_ROLE',
        message: `reviewer_role must be one of: ${ALLOWED_REVIEWER_ROLES.join(', ')}.`,
        allowed: [...ALLOWED_REVIEWER_ROLES],
      });
    } else if (!ALLOWED_REVIEWER_ROLES.includes(payload.reviewer_role)) {
      errors.push({
        field: 'reviewer_role',
        code: 'INVALID_ENUM_REVIEWER_ROLE',
        message: `reviewer_role "${payload.reviewer_role}" is not allowed. Expected one of: ${ALLOWED_REVIEWER_ROLES.join(', ')}.`,
        allowed: [...ALLOWED_REVIEWER_ROLES],
      });
    }
  }

  // Optional decision
  if (Object.prototype.hasOwnProperty.call(payload, 'decision') && payload.decision !== undefined && payload.decision !== null && payload.decision !== '') {
    if (typeof payload.decision !== 'string' || !ALLOWED_REVIEW_DECISIONS.includes(payload.decision)) {
      errors.push({
        field: 'decision',
        code: 'INVALID_REVIEW_DECISION',
        message: `decision "${payload.decision}" is not allowed. Expected one of: ${ALLOWED_REVIEW_DECISIONS.join(', ')}.`,
        allowed: [...ALLOWED_REVIEW_DECISIONS],
      });
    }
  }

  // Optional notes
  if (Object.prototype.hasOwnProperty.call(payload, 'notes') && payload.notes !== undefined && payload.notes !== null) {
    if (typeof payload.notes !== 'string') {
      errors.push({
        field: 'notes',
        code: 'INVALID_TYPE',
        message: `notes must be a string, received ${typeof payload.notes}.`,
      });
    } else if (payload.notes.length > MAX_NOTES_LENGTH) {
      errors.push({
        field: 'notes',
        code: 'NOTES_TOO_LONG',
        message: `notes exceeds maximum length of ${MAX_NOTES_LENGTH} characters.`,
      });
    }
  }

  if (
    Object.prototype.hasOwnProperty.call(payload, 'override_viewer_assignment') &&
    typeof payload.override_viewer_assignment !== 'boolean'
  ) {
    errors.push({
      field: 'override_viewer_assignment',
      code: 'INVALID_TYPE',
      message: 'override_viewer_assignment must be a boolean.',
    });
  }

  // Require at least one review action field
  const hasAction =
    payload.status !== undefined ||
    payload.reviewer_role !== undefined ||
    (payload.decision !== undefined && payload.decision !== null && payload.decision !== '') ||
    (typeof payload.notes === 'string' && payload.notes.trim().length > 0);

  if (errors.length === 0 && !hasAction) {
    errors.push({
      field: '$body',
      code: 'EMPTY_REVIEW_SUBMISSION',
      message: 'Provide at least one update: status, reviewer_role, decision, or notes.',
    });
  }

  if (errors.length > 0) {
    return { valid: false, httpStatus: 400, code: 'VALIDATION_ERROR', errors };
  }

  // Enforce RBAC after schema check
  if (actorRole === 'viewer') {
    return {
      valid: false,
      httpStatus: 403,
      code: 'READ_ONLY_ROLE',
      errors: [
        {
          field: 'actor_role',
          code: 'READ_ONLY_ROLE',
          message: 'Viewer role is read-only. Switch acting role to "recruiter" to submit review decisions.',
        },
      ],
    };
  }

  return {
    valid: true,
    httpStatus: 200,
    code: 'OK',
    actorRole,
    sanitized: {
      status: payload.status,
      reviewer_role: payload.reviewer_role,
      decision: payload.decision || null,
      notes: typeof payload.notes === 'string' ? payload.notes.trim() : null,
      override_viewer_assignment: Boolean(payload.override_viewer_assignment),
    },
    errors: [],
  };
}

/**
 * RFC-4180 CSV parser preserving empty cells as "" (never imputing defaults).
 */
export function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  // Drop trailing completely empty line caused by final newline
  while (rows.length > 0 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
    rows.pop();
  }

  if (rows.length === 0) {
    return { headers: [], records: [] };
  }

  const headers = rows[0].map((h) => h.trim());
  const records = rows.slice(1).map((vals) => {
    const obj = {};
    headers.forEach((header, idx) => {
      obj[header] = idx < vals.length ? vals[idx] : '';
    });
    return obj;
  });

  return { headers, records };
}

export function escapeCsvCell(value) {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Reconciles mock-input.json records against practice-data.csv records verbatim.
 */
export function reconcileSources(jsonRecords, csvHeaders, csvRecords) {
  const expectedHeaders = [...REQUIRED_FIELDS];
  const headerMatch =
    csvHeaders.length === expectedHeaders.length &&
    expectedHeaders.every((h, idx) => csvHeaders[idx] === h);

  const jsonById = new Map();
  jsonRecords.forEach((r, idx) => {
    if (r && typeof r.application_id === 'string') {
      jsonById.set(r.application_id, { record: r, index: idx });
    }
  });

  const csvById = new Map();
  csvRecords.forEach((r, idx) => {
    if (r && typeof r.application_id === 'string') {
      csvById.set(r.application_id, { record: r, index: idx });
    }
  });

  const missingInCsv = [];
  const missingInJson = [];
  const fieldMismatches = [];

  for (const [id, { record: jr }] of jsonById.entries()) {
    if (!csvById.has(id)) {
      missingInCsv.push(id);
      continue;
    }
    const cr = csvById.get(id).record;
    for (const field of REQUIRED_FIELDS) {
      const jv = jr[field];
      const cv = cr[field];
      if (jv !== cv) {
        fieldMismatches.push({
          application_id: id,
          field,
          json_value: jv ?? null,
          csv_value: cv ?? null,
        });
      }
    }
  }

  for (const id of csvById.keys()) {
    if (!jsonById.has(id)) {
      missingInJson.push(id);
    }
  }

  const matched =
    headerMatch &&
    jsonRecords.length === csvRecords.length &&
    missingInCsv.length === 0 &&
    missingInJson.length === 0 &&
    fieldMismatches.length === 0;

  return {
    matched,
    header_match: headerMatch,
    csv_headers: csvHeaders,
    expected_headers: expectedHeaders,
    json_count: jsonRecords.length,
    csv_count: csvRecords.length,
    missing_in_csv: missingInCsv,
    missing_in_json: missingInJson,
    field_mismatches: fieldMismatches,
    checked_at: new Date().toISOString(),
  };
}
