/**
 * Read-only original loader + mutable working-copy store + atomic JSON/CSV exporter.
 * Guarantees mock-input.json and practice-data.csv are never modified.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  REQUIRED_FIELDS,
  ALLOWED_ROLES,
  ALLOWED_STATUSES,
  ALLOWED_REVIEWER_ROLES,
  ALLOWED_REVIEW_DECISIONS,
  validateApplicationId,
  validateApplicationRecord,
  validateDataset,
  validateReviewPayload,
  parseCsv,
  escapeCsvCell,
  reconcileSources,
} from './validator.js';

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeFileAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createWorkingItem(rawRecord, index) {
  const originalRecord = {};
  for (const field of REQUIRED_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(rawRecord || {}, field)) {
      originalRecord[field] = rawRecord[field];
    }
  }
  const validation = validateApplicationRecord(rawRecord, index);

  return {
    application_id: rawRecord?.application_id ?? null,
    role: rawRecord?.role ?? null,
    status: rawRecord?.status ?? null,
    submitted_date: rawRecord?.submitted_date ?? null,
    reviewer_role: rawRecord?.reviewer_role ?? null,
    // Preserve raw original keys verbatim so lineage and missing values remain inspectable
    _raw_fields_present: Object.keys(rawRecord || {}),
    original_record: deepClone(rawRecord),
    validation,
    original_validation: deepClone(validation),
    review: {
      state: 'unreviewed',
      decision: null,
      notes: '',
      reviewed_by_role: null,
      reviewed_at: null,
      override_viewer_assignment: false,
      revision: 0,
    },
    history: [],
  };
}

export function computeKpis(items) {
  const roleCounts = { owner: 0, agent: 0, requester: 0, other_or_missing: 0 };
  const reviewerRoleCounts = { recruiter: 0, viewer: 0, other_or_missing: 0 };
  const dateFormatCounts = {
    synthetic_label: 0,
    iso_date: 0,
    iso_datetime: 0,
    missing: 0,
    malformed: 0,
  };

  let open = 0;
  let pending = 0;
  let closed = 0;
  let flagged = 0;
  let missingFieldRecords = 0;
  let invalidRecords = 0;
  let reviewedCount = 0;

  for (const item of items) {
    if (item.status === 'open') open += 1;
    else if (item.status === 'pending') pending += 1;
    else if (item.status === 'closed') closed += 1;

    if (ALLOWED_ROLES.includes(item.role)) roleCounts[item.role] += 1;
    else roleCounts.other_or_missing += 1;

    if (ALLOWED_REVIEWER_ROLES.includes(item.reviewer_role)) {
      reviewerRoleCounts[item.reviewer_role] += 1;
    } else {
      reviewerRoleCounts.other_or_missing += 1;
    }

    const fmt = item.validation?.date_format || 'missing';
    if (Object.prototype.hasOwnProperty.call(dateFormatCounts, fmt)) {
      dateFormatCounts[fmt] += 1;
    }

    if (!item.validation?.valid) invalidRecords += 1;
    if (item.validation?.has_missing) missingFieldRecords += 1;
    if (!item.validation?.valid || item.validation?.has_missing) flagged += 1;
    if (item.review?.state === 'reviewed') reviewedCount += 1;
  }

  return {
    total: items.length,
    open,
    pending,
    closed,
    flagged,
    missing_field_records: missingFieldRecords,
    invalid_records: invalidRecords,
    reviewed: reviewedCount,
    unreviewed: items.length - reviewedCount,
    role_counts: roleCounts,
    reviewer_role_counts: reviewerRoleCounts,
    date_format_counts: dateFormatCounts,
  };
}

export class RecruiterStore {
  constructor(options = {}) {
    this.rootDir = options.rootDir || process.cwd();
    this.mockInputPath = options.mockInputPath || path.join(this.rootDir, 'mock-input.json');
    this.practiceCsvPath = options.practiceCsvPath || path.join(this.rootDir, 'practice-data.csv');
    this.dataDictionaryPath = options.dataDictionaryPath || path.join(this.rootDir, 'data-dictionary.csv');
    this.outputDir = options.outputDir || path.join(this.rootDir, 'data');
    this.workingJsonPath = path.join(this.outputDir, 'working-output.json');
    this.workingCsvPath = path.join(this.outputDir, 'working-output.csv');
    this.lastExportedAt = null;
    this.loadedAt = new Date().toISOString();
    this.originalRecords = [];
    this.originalDatasetValidation = null;
    this.reconciliation = null;
    this.sourceChecksums = {};
    this.dataDictionary = [];
    this.items = [];
    this.loadSources();
    if (options.hydrateFromWorking !== false && fs.existsSync(this.workingJsonPath)) {
      this.tryHydrateWorkingCopy();
    }
  }

  loadSources() {
    if (!fs.existsSync(this.mockInputPath)) {
      throw new Error(`Required input file not found: ${this.mockInputPath}`);
    }
    const rawJsonText = fs.readFileSync(this.mockInputPath, 'utf8');
    const parsedJson = JSON.parse(rawJsonText);
    if (!Array.isArray(parsedJson)) {
      throw new Error('mock-input.json must contain a JSON array.');
    }

    this.originalRecords = deepClone(parsedJson);
    this.originalDatasetValidation = validateDataset(this.originalRecords);
    this.sourceChecksums['mock-input.json'] = sha256File(this.mockInputPath);

    if (fs.existsSync(this.practiceCsvPath)) {
      const csvText = fs.readFileSync(this.practiceCsvPath, 'utf8');
      const { headers, records } = parseCsv(csvText);
      this.reconciliation = reconcileSources(this.originalRecords, headers, records);
      this.sourceChecksums['practice-data.csv'] = sha256File(this.practiceCsvPath);
    } else {
      this.reconciliation = {
        matched: false,
        note: 'practice-data.csv not found in workspace.',
        checked_at: new Date().toISOString(),
      };
    }

    if (fs.existsSync(this.dataDictionaryPath)) {
      const dictText = fs.readFileSync(this.dataDictionaryPath, 'utf8');
      const { records } = parseCsv(dictText);
      this.dataDictionary = records;
      this.sourceChecksums['data-dictionary.csv'] = sha256File(this.dataDictionaryPath);
    }

    this.items = this.originalRecords.map((rec, idx) => createWorkingItem(rec, idx));
  }

  tryHydrateWorkingCopy() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.workingJsonPath, 'utf8'));
      if (
        saved &&
        Array.isArray(saved.records) &&
        saved.source_checksums?.['mock-input.json'] === this.sourceChecksums['mock-input.json'] &&
        saved.records.length === this.originalRecords.length
      ) {
        const byId = new Map(saved.records.map((r) => [r.application_id, r]));
        this.items = this.originalRecords.map((raw, idx) => {
          const fresh = createWorkingItem(raw, idx);
          const match = byId.get(fresh.application_id);
          if (!match) return fresh;
          if (ALLOWED_STATUSES.includes(match.status)) fresh.status = match.status;
          if (ALLOWED_REVIEWER_ROLES.includes(match.reviewer_role)) {
            fresh.reviewer_role = match.reviewer_role;
          }
          fresh.validation = validateApplicationRecord(
            {
              application_id: fresh.application_id,
              role: fresh.role,
              status: fresh.status,
              submitted_date: fresh.submitted_date,
              reviewer_role: fresh.reviewer_role,
            },
            idx
          );
          if (match.review && typeof match.review === 'object') {
            fresh.review = {
              state: match.review.state === 'reviewed' ? 'reviewed' : 'unreviewed',
              decision: ALLOWED_REVIEW_DECISIONS.includes(match.review.decision)
                ? match.review.decision
                : null,
              notes: typeof match.review.notes === 'string' ? match.review.notes : '',
              reviewed_by_role: match.review.reviewed_by_role || null,
              reviewed_at: match.review.reviewed_at || null,
              override_viewer_assignment: Boolean(match.review.override_viewer_assignment),
              revision: Number.isInteger(match.review.revision) ? match.review.revision : 0,
            };
          }
          if (Array.isArray(match.history)) {
            fresh.history = match.history;
          }
          return fresh;
        });
        this.lastExportedAt = saved.exported_at || null;
      }
    } catch {
      // If working file is corrupted, keep safe original-derived copy in memory
    }
  }

  getMeta() {
    return {
      app_name: 'Swynex Technologies — Recruiter Dashboard',
      curriculum: 'Curriculum V2 / Task 03',
      synthetic_only: true,
      banner_text: 'SYNTHETIC PRACTICE DATA — Fictional recruitment portal sandbox. Do not enter real PII or credentials.',
      loaded_at: this.loadedAt,
      last_exported_at: this.lastExportedAt,
      schema: {
        required_fields: [...REQUIRED_FIELDS],
        allowed_roles: [...ALLOWED_ROLES],
        allowed_statuses: [...ALLOWED_STATUSES],
        allowed_reviewer_roles: [...ALLOWED_REVIEWER_ROLES],
        allowed_review_decisions: [...ALLOWED_REVIEW_DECISIONS],
        application_id_pattern: '^APPLICATION-\\d{4,}$',
        submitted_date_formats: [
          'Synthetic label: "Submitted Date <N>" (e.g., "Submitted Date 1")',
          'ISO-8601 date: "YYYY-MM-DD"',
          'ISO-8601 datetime: "YYYY-MM-DDTHH:mm(:ss)?(Z|±HH:MM)"',
        ],
      },
      data_dictionary: this.dataDictionary,
      lineage: {
        original_inputs: ['mock-input.json', 'practice-data.csv'],
        working_outputs: [
          path.relative(this.rootDir, this.workingJsonPath).replace(/\\/g, '/'),
          path.relative(this.rootDir, this.workingCsvPath).replace(/\\/g, '/'),
        ],
        source_checksums: this.sourceChecksums,
        originals_modified: false,
      },
      reconciliation: this.reconciliation,
      dataset_validation: {
        valid: this.originalDatasetValidation.valid,
        code: this.originalDatasetValidation.code,
        message: this.originalDatasetValidation.message,
        error_count: this.originalDatasetValidation.errors.length,
        warning_count: this.originalDatasetValidation.warnings.length,
      },
      kpis: computeKpis(this.items),
    };
  }

  listApplications(query = {}) {
    const errors = [];
    const statusFilter = (query.status || '').trim();
    const roleFilter = (query.role || '').trim();
    const reviewerRoleFilter = (query.reviewer_role || '').trim();
    const dateFormatFilter = (query.date_format || '').trim();
    const flaggedFilter = (query.flagged || '').trim();
    const search = (query.search || '').trim();
    const sortBy = (query.sort_by || 'application_id').trim();
    const sortDir = (query.sort_dir || 'asc').trim().toLowerCase();

    if (statusFilter && statusFilter !== 'all' && statusFilter !== '__missing__' && !ALLOWED_STATUSES.includes(statusFilter)) {
      errors.push({
        field: 'status',
        code: 'INVALID_FILTER_STATUS',
        message: `Query filter status="${statusFilter}" is invalid. Allowed: all, ${ALLOWED_STATUSES.join(', ')}, __missing__.`,
      });
    }
    if (roleFilter && roleFilter !== 'all' && roleFilter !== '__missing__' && !ALLOWED_ROLES.includes(roleFilter)) {
      errors.push({
        field: 'role',
        code: 'INVALID_FILTER_ROLE',
        message: `Query filter role="${roleFilter}" is invalid. Allowed: all, ${ALLOWED_ROLES.join(', ')}, __missing__.`,
      });
    }
    if (
      reviewerRoleFilter &&
      reviewerRoleFilter !== 'all' &&
      reviewerRoleFilter !== '__missing__' &&
      !ALLOWED_REVIEWER_ROLES.includes(reviewerRoleFilter)
    ) {
      errors.push({
        field: 'reviewer_role',
        code: 'INVALID_FILTER_REVIEWER_ROLE',
        message: `Query filter reviewer_role="${reviewerRoleFilter}" is invalid. Allowed: all, ${ALLOWED_REVIEWER_ROLES.join(', ')}, __missing__.`,
      });
    }
    const allowedDateFormats = ['all', 'synthetic_label', 'iso_date', 'iso_datetime', 'iso', 'missing', 'malformed'];
    if (dateFormatFilter && !allowedDateFormats.includes(dateFormatFilter)) {
      errors.push({
        field: 'date_format',
        code: 'INVALID_FILTER_DATE_FORMAT',
        message: `Query filter date_format="${dateFormatFilter}" is invalid. Allowed: ${allowedDateFormats.join(', ')}.`,
      });
    }
    const allowedSortFields = ['application_id', 'role', 'status', 'submitted_date', 'reviewer_role', 'review_state'];
    if (sortBy && !allowedSortFields.includes(sortBy)) {
      errors.push({
        field: 'sort_by',
        code: 'INVALID_SORT_FIELD',
        message: `sort_by="${sortBy}" is invalid. Allowed: ${allowedSortFields.join(', ')}.`,
      });
    }
    if (sortDir !== 'asc' && sortDir !== 'desc') {
      errors.push({
        field: 'sort_dir',
        code: 'INVALID_SORT_DIR',
        message: `sort_dir="${sortDir}" is invalid. Allowed: asc, desc.`,
      });
    }

    if (errors.length > 0) {
      return { ok: false, httpStatus: 400, code: 'INVALID_QUERY_PARAM', errors };
    }

    let filtered = this.items.filter((item) => {
      if (statusFilter && statusFilter !== 'all') {
        if (statusFilter === '__missing__') {
          if (item.validation.field_status.status?.present) return false;
        } else if (item.status !== statusFilter) {
          return false;
        }
      }
      if (roleFilter && roleFilter !== 'all') {
        if (roleFilter === '__missing__') {
          if (item.validation.field_status.role?.present) return false;
        } else if (item.role !== roleFilter) {
          return false;
        }
      }
      if (reviewerRoleFilter && reviewerRoleFilter !== 'all') {
        if (reviewerRoleFilter === '__missing__') {
          if (item.validation.field_status.reviewer_role?.present) return false;
        } else if (item.reviewer_role !== reviewerRoleFilter) {
          return false;
        }
      }
      if (dateFormatFilter && dateFormatFilter !== 'all') {
        const fmt = item.validation.date_format;
        if (dateFormatFilter === 'iso') {
          if (fmt !== 'iso_date' && fmt !== 'iso_datetime') return false;
        } else if (fmt !== dateFormatFilter) {
          return false;
        }
      }
      if (flaggedFilter === 'true' || flaggedFilter === '1') {
        if (item.validation.valid && !item.validation.has_missing) return false;
      } else if (flaggedFilter === 'false' || flaggedFilter === '0') {
        if (!item.validation.valid || item.validation.has_missing) return false;
      }
      if (search) {
        const hay = String(item.application_id || '').toLowerCase();
        if (!hay.includes(search.toLowerCase())) return false;
      }
      return true;
    });

    filtered = [...filtered].sort((a, b) => {
      const av = sortBy === 'review_state' ? a.review.state : String(a[sortBy] ?? '');
      const bv = sortBy === 'review_state' ? b.review.state : String(b[sortBy] ?? '');
      const cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
      return sortDir === 'desc' ? -cmp : cmp;
    });

    return {
      ok: true,
      httpStatus: 200,
      filters_applied: {
        status: statusFilter || 'all',
        role: roleFilter || 'all',
        reviewer_role: reviewerRoleFilter || 'all',
        date_format: dateFormatFilter || 'all',
        flagged: flaggedFilter || 'all',
        search,
        sort_by: sortBy,
        sort_dir: sortDir,
      },
      count: filtered.length,
      kpis: computeKpis(this.items),
      filtered_kpis: computeKpis(filtered),
      records: filtered,
    };
  }

  getApplication(applicationId) {
    const idCheck = validateApplicationId(applicationId);
    if (!idCheck.valid) {
      return {
        ok: false,
        httpStatus: 400,
        code: idCheck.code,
        errors: [{ field: 'application_id', code: idCheck.code, message: idCheck.message }],
      };
    }

    const found = this.items.find((item) => item.application_id === applicationId);
    if (!found) {
      return {
        ok: false,
        httpStatus: 404,
        code: 'APPLICATION_NOT_FOUND',
        errors: [
          {
            field: 'application_id',
            code: 'APPLICATION_NOT_FOUND',
            message: `No application found with application_id "${applicationId}".`,
          },
        ],
      };
    }

    return { ok: true, httpStatus: 200, record: found };
  }

  submitReview(applicationId, payload, headerRole = null) {
    const target = this.getApplication(applicationId);
    if (!target.ok) return target;

    const validation = validateReviewPayload(payload, headerRole);
    if (!validation.valid) {
      return {
        ok: false,
        httpStatus: validation.httpStatus,
        code: validation.code,
        errors: validation.errors,
      };
    }

    const item = target.record;
    const { sanitized, actorRole } = validation;

    // Record-level role awareness: records assigned to "viewer" are read-only by default
    if (item.reviewer_role === 'viewer' && !sanitized.override_viewer_assignment) {
      return {
        ok: false,
        httpStatus: 403,
        code: 'VIEWER_ASSIGNED_RECORD',
        errors: [
          {
            field: 'reviewer_role',
            code: 'VIEWER_ASSIGNED_RECORD',
            message: `${applicationId} is assigned to reviewer_role="viewer" (read-only by default). Confirm override_viewer_assignment=true as a recruiter to apply a review change.`,
          },
        ],
      };
    }

    const changes = {};
    if (sanitized.status !== undefined && sanitized.status !== item.status) {
      changes.status = { from: item.status, to: sanitized.status };
      item.status = sanitized.status;
    }
    if (sanitized.reviewer_role !== undefined && sanitized.reviewer_role !== item.reviewer_role) {
      changes.reviewer_role = { from: item.reviewer_role, to: sanitized.reviewer_role };
      item.reviewer_role = sanitized.reviewer_role;
    }
    if (sanitized.decision && sanitized.decision !== item.review.decision) {
      changes.decision = { from: item.review.decision, to: sanitized.decision };
      item.review.decision = sanitized.decision;
    }
    if (sanitized.notes !== null && sanitized.notes !== item.review.notes) {
      changes.notes = { from: item.review.notes, to: sanitized.notes };
      item.review.notes = sanitized.notes;
    }

    const timestamp = new Date().toISOString();
    item.review.state = 'reviewed';
    item.review.reviewed_by_role = actorRole;
    item.review.reviewed_at = timestamp;
    item.review.override_viewer_assignment = sanitized.override_viewer_assignment;
    item.review.revision += 1;

    const index = this.items.indexOf(item);
    item.validation = validateApplicationRecord(
      {
        application_id: item.application_id,
        role: item.role,
        status: item.status,
        submitted_date: item.submitted_date,
        reviewer_role: item.reviewer_role,
      },
      index
    );

    const historyEntry = {
      revision: item.review.revision,
      timestamp,
      actor_role: actorRole,
      action: 'review_submitted',
      override_viewer_assignment: sanitized.override_viewer_assignment,
      decision: item.review.decision,
      notes: item.review.notes,
      changes,
    };
    item.history.unshift(historyEntry);

    return {
      ok: true,
      httpStatus: 200,
      message: `Review saved for ${applicationId} (revision ${item.review.revision}).`,
      record: item,
      kpis: computeKpis(this.items),
    };
  }

  buildWorkingOutputPayload() {
    const exportedAt = new Date().toISOString();
    const modifiedCount = this.items.filter(
      (i) =>
        i.status !== i.original_record.status ||
        i.reviewer_role !== i.original_record.reviewer_role ||
        i.review.state === 'reviewed'
    ).length;

    return {
      schema_version: '1.0.0',
      project: 'Swynex Technologies — Recruiter Dashboard (Curriculum V2 / Task 03)',
      synthetic_only: true,
      exported_at: exportedAt,
      source_files: ['mock-input.json', 'practice-data.csv'],
      source_checksums: this.sourceChecksums,
      lineage_note:
        'Original input files (mock-input.json and practice-data.csv) remain untouched. This working output preserves all 5 original input fields verbatim inside original_record alongside any recruiter review decisions, validation flags, and audit history.',
      change_summary: {
        total_records: this.items.length,
        modified_or_reviewed_records: modifiedCount,
        original_inputs_modified: false,
      },
      reconciliation: this.reconciliation,
      kpis: computeKpis(this.items),
      records: this.items.map((item) => ({
        application_id: item.application_id,
        role: item.role,
        status: item.status,
        submitted_date: item.submitted_date,
        reviewer_role: item.reviewer_role,
        original_status: item.original_record.status,
        original_reviewer_role: item.original_record.reviewer_role,
        date_format: item.validation.date_format,
        validation_valid: item.validation.valid,
        has_missing_fields: item.validation.has_missing,
        missing_fields: item.validation.missing_fields,
        review: item.review,
        history: item.history,
      })),
    };
  }

  buildWorkingCsv() {
    const headers = [
      'application_id',
      'role',
      'status',
      'submitted_date',
      'reviewer_role',
      'original_status',
      'original_reviewer_role',
      'date_format',
      'validation_valid',
      'missing_fields',
      'review_state',
      'review_decision',
      'review_notes',
      'reviewed_by_role',
      'reviewed_at',
    ];

    const lines = [headers.join(',')];
    for (const item of this.items) {
      const row = [
        item.application_id,
        item.role,
        item.status,
        item.submitted_date,
        item.reviewer_role,
        item.original_record.status,
        item.original_record.reviewer_role,
        item.validation.date_format,
        item.validation.valid,
        item.validation.missing_fields.join('; '),
        item.review.state,
        item.review.decision || '',
        item.review.notes || '',
        item.review.reviewed_by_role || '',
        item.review.reviewed_at || '',
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    }
    return `${lines.join('\n')}\n`;
  }

  exportWorkingOutputs() {
    const payload = this.buildWorkingOutputPayload();
    const jsonContent = `${JSON.stringify(payload, null, 2)}\n`;
    const csvContent = this.buildWorkingCsv();

    writeFileAtomic(this.workingJsonPath, jsonContent);
    writeFileAtomic(this.workingCsvPath, csvContent);
    this.lastExportedAt = payload.exported_at;

    return {
      ok: true,
      exported_at: payload.exported_at,
      change_summary: payload.change_summary,
      files: [
        {
          path: path.relative(this.rootDir, this.workingJsonPath).replace(/\\/g, '/'),
          bytes: Buffer.byteLength(jsonContent, 'utf8'),
          sha256: sha256File(this.workingJsonPath),
        },
        {
          path: path.relative(this.rootDir, this.workingCsvPath).replace(/\\/g, '/'),
          bytes: Buffer.byteLength(csvContent, 'utf8'),
          sha256: sha256File(this.workingCsvPath),
        },
      ],
    };
  }

  resetWorkingCopy() {
    this.items = this.originalRecords.map((rec, idx) => createWorkingItem(rec, idx));
    const exportResult = this.exportWorkingOutputs();
    return {
      ok: true,
      message: 'Working copy restored verbatim from untouched mock-input.json.',
      kpis: computeKpis(this.items),
      export: exportResult,
    };
  }
}
