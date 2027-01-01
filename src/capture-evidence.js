/**
 * Generates clean reproducible evidence snapshots from live local HTTP calls
 * against an isolated temp working copy (never mutating original inputs).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppServer } from './server.js';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const evidenceDir = path.join(rootDir, 'evidence');
fs.mkdirSync(evidenceDir, { recursive: true });

const tempOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swynex-evidence-'));
const { server, store } = createAppServer({
  rootDir,
  storeOptions: { outputDir: tempOutputDir, hydrateFromWorking: false },
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

async function capture(label, url, options = {}) {
  const res = await fetch(url, options);
  const body = await res.json();
  return { label, method: options.method || 'GET', path: url.replace(baseUrl, ''), http_status: res.status, response: body };
}

try {
  const samples = {
    captured_at: new Date().toISOString(),
    synthetic_only: true,
    note: 'Captured from live local sandbox server using isolated temp working directory; mock-input.json and practice-data.csv untouched.',
    cases: {
      T01_reconcile: await capture('Reconciliation check', `${baseUrl}/api/reconcile`),
      T01_filter_open: await capture('Filter status=open', `${baseUrl}/api/applications?status=open`),
      T01_review_success: await capture('Valid recruiter review on APPLICATION-0001', `${baseUrl}/api/applications/APPLICATION-0001/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-reviewer-role': 'recruiter' },
        body: JSON.stringify({ status: 'open', decision: 'approved', notes: 'Synthetic test review.' }),
      }),
      T02_empty_dataset: await capture('Empty dataset validation', `${baseUrl}/api/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records: [] }),
      }),
      T02_missing_fields: await capture('Missing required fields validation', `${baseUrl}/api/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: [
            { application_id: 'APPLICATION-0050', status: '', submitted_date: null, reviewer_role: 'recruiter' },
          ],
        }),
      }),
      T03_invalid_enums: await capture('Invalid enum constraints', `${baseUrl}/api/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: [
            {
              application_id: 'APPLICATION-0051',
              role: 'superadmin',
              status: 'archived',
              submitted_date: 'Submitted Date 3',
              reviewer_role: 'guest',
            },
          ],
        }),
      }),
      T03_bad_id_and_date: await capture('Malformed application_id and impossible date', `${baseUrl}/api/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: [
            {
              application_id: 'APP-1',
              role: 'requester',
              status: 'open',
              submitted_date: '2027-02-30',
              reviewer_role: 'viewer',
            },
          ],
        }),
      }),
      T04_viewer_forbidden: await capture('RBAC viewer read-only enforcement', `${baseUrl}/api/applications/APPLICATION-0001/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-reviewer-role': 'viewer' },
        body: JSON.stringify({ status: 'closed', decision: 'rejected' }),
      }),
      T05_iso_date_valid: await capture('ISO-8601 submitted_date accepted', `${baseUrl}/api/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: [
            {
              application_id: 'APPLICATION-0099',
              role: 'agent',
              status: 'open',
              submitted_date: '2027-01-01T10:30:00Z',
              reviewer_role: 'recruiter',
            },
          ],
        }),
      }),
    },
  };

  // Compact T01_filter_open record list inside evidence summary while keeping full counts
  samples.cases.T01_filter_open.response = {
    ok: samples.cases.T01_filter_open.response.ok,
    filters_applied: samples.cases.T01_filter_open.response.filters_applied,
    count: samples.cases.T01_filter_open.response.count,
    kpis: samples.cases.T01_filter_open.response.kpis,
    application_ids: samples.cases.T01_filter_open.response.records.map((r) => r.application_id),
  };

  fs.writeFileSync(path.join(evidenceDir, 'api-samples.json'), `${JSON.stringify(samples, null, 2)}\n`, 'utf8');

  const report = {
    generated_at: new Date().toISOString(),
    source_checksums: store.sourceChecksums,
    reconciliation: store.reconciliation,
    original_dataset_validation: {
      valid: store.originalDatasetValidation.valid,
      code: store.originalDatasetValidation.code,
      message: store.originalDatasetValidation.message,
      error_count: store.originalDatasetValidation.errors.length,
      warning_count: store.originalDatasetValidation.warnings.length,
    },
    observed_http_statuses: Object.fromEntries(
      Object.entries(samples.cases).map(([k, v]) => [k, { status: v.http_status, code: v.response?.code || (v.response?.ok || v.response?.matched ? 'OK' : 'INFO') }])
    ),
  };
  fs.writeFileSync(path.join(evidenceDir, 'validation-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log('Captured evidence/api-samples.json and evidence/validation-report.json');
  console.log(JSON.stringify(report.observed_http_statuses, null, 2));
} finally {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tempOutputDir, { recursive: true, force: true });
}
