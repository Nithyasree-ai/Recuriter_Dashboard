import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createAppServer } from '../src/server.js';
import { classifySubmittedDate, validateDataset } from '../src/validator.js';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');

const ORIGINAL_HASHES = {
  'mock-input.json': '670ba7a426fe8141962693cb09b616ac2f6df7a5e280b127a30ec2adddbcf46d',
  'practice-data.csv': '8471d7e6664c4f8782a28e4456694e560be44a4e4ca811487232a41ea36b3344',
};

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function startTempServer() {
  const tempOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swynex-task03-test-'));
  const { server, store } = createAppServer({
    rootDir,
    storeOptions: { outputDir: tempOutputDir, hydrateFromWorking: false },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempOutputDir, { recursive: true, force: true });
  };
  return { server, store, baseUrl, tempOutputDir, close };
}

test('T01 — Normal case: reconcile 24 records, filter endpoints, review flow & working export', async () => {
  const ctx = await startTempServer();
  try {
    // Health & meta
    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.records_loaded, 24);
    assert.equal(health.reconciliation_matched, true);
    assert.equal(health.synthetic_only, true);

    // Full listing & exact KPIs
    const listRes = await fetch(`${ctx.baseUrl}/api/applications`);
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.equal(list.count, 24);
    assert.deepEqual(
      {
        total: list.kpis.total,
        open: list.kpis.open,
        pending: list.kpis.pending,
        closed: list.kpis.closed,
        flagged: list.kpis.flagged,
      },
      { total: 24, open: 9, pending: 10, closed: 5, flagged: 0 }
    );

    // Status, role, reviewer_role, and search filters
    const openData = await (await fetch(`${ctx.baseUrl}/api/applications?status=open`)).json();
    assert.equal(openData.count, 9);
    const pendingData = await (await fetch(`${ctx.baseUrl}/api/applications?status=pending`)).json();
    assert.equal(pendingData.count, 10);
    const closedData = await (await fetch(`${ctx.baseUrl}/api/applications?status=closed`)).json();
    assert.equal(closedData.count, 5);
    const ownerData = await (await fetch(`${ctx.baseUrl}/api/applications?role=owner`)).json();
    assert.equal(ownerData.count, 10);
    const viewerData = await (await fetch(`${ctx.baseUrl}/api/applications?reviewer_role=viewer`)).json();
    assert.equal(viewerData.count, 9);
    const searchData = await (await fetch(`${ctx.baseUrl}/api/applications?search=APPLICATION-0001`)).json();
    assert.equal(searchData.count, 1);
    assert.equal(searchData.records[0].application_id, 'APPLICATION-0001');

    // Review flow on recruiter-assigned record APPLICATION-0001
    const reviewRes = await fetch(`${ctx.baseUrl}/api/applications/APPLICATION-0001/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-reviewer-role': 'recruiter',
      },
      body: JSON.stringify({
        status: 'open',
        decision: 'approved',
        notes: 'Synthetic practice review verified.',
      }),
    });
    assert.equal(reviewRes.status, 200);
    const reviewed = await reviewRes.json();
    assert.equal(reviewed.record.status, 'open');
    assert.equal(reviewed.record.original_record.status, 'pending'); // Original snapshot preserved
    assert.equal(reviewed.record.review.state, 'reviewed');
    assert.equal(reviewed.record.review.decision, 'approved');
    assert.equal(reviewed.record.history.length, 1);
    assert.equal(reviewed.kpis.open, 10);
    assert.equal(reviewed.kpis.pending, 9);

    // Export working copy to temp directory
    const exportRes = await fetch(`${ctx.baseUrl}/api/export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-reviewer-role': 'recruiter',
      },
      body: JSON.stringify({ actor_role: 'recruiter' }),
    });
    assert.equal(exportRes.status, 200);
    const exp = await exportRes.json();
    assert.equal(exp.files.length, 2);
    assert.equal(exp.change_summary.modified_or_reviewed_records, 1);
    assert.equal(fs.existsSync(path.join(ctx.tempOutputDir, 'working-output.json')), true);
    assert.equal(fs.existsSync(path.join(ctx.tempOutputDir, 'working-output.csv')), true);

    // Download CSV & JSON endpoints
    const csvRes = await fetch(`${ctx.baseUrl}/api/export/csv`);
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.startsWith('application_id,role,status,submitted_date,reviewer_role'));
    assert.ok(csvText.includes('APPLICATION-0001,owner,open,Submitted Date 1,recruiter,pending,recruiter'));
  } finally {
    await ctx.close();
  }
});

test('T02 — Empty / missing-input case: flags empty datasets and missing fields without imputation', async () => {
  const ctx = await startTempServer();
  try {
    // Empty dataset []
    const emptyRes = await fetch(`${ctx.baseUrl}/api/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: [] }),
    });
    assert.equal(emptyRes.status, 422);
    const emptyData = await emptyRes.json();
    assert.equal(emptyData.valid, false);
    assert.equal(emptyData.empty, true);
    assert.equal(emptyData.code, 'EMPTY_DATASET');

    // Missing / blank / null fields
    const missingRes = await fetch(`${ctx.baseUrl}/api/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        records: [
          {
            application_id: 'APPLICATION-0050',
            status: '',
            submitted_date: null,
            reviewer_role: 'recruiter',
          },
        ],
      }),
    });
    assert.equal(missingRes.status, 422);
    const missingData = await missingRes.json();
    assert.equal(missingData.valid, false);
    assert.equal(missingData.summary.missing_field_records, 1);
    const missingFields = missingData.results[0].missing_fields;
    assert.deepEqual(missingFields, ['role', 'status', 'submitted_date']);
    assert.equal(missingData.results[0].field_status.status.value, ''); // Not silently mutated
    assert.equal(missingData.results[0].field_status.submitted_date.value, null);
    assert.ok(missingData.errors.every((e) => e.code === 'MISSING_FIELD'));
  } finally {
    await ctx.close();
  }
});

test('T03 — Constraint violations: invalid enums, malformed ID, invalid calendar date, duplicate ID, bad filters', async () => {
  const ctx = await startTempServer();
  try {
    // Invalid enums
    const enumRes = await fetch(`${ctx.baseUrl}/api/validate`, {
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
    });
    assert.equal(enumRes.status, 422);
    const enumData = await enumRes.json();
    const enumCodes = enumData.errors.map((e) => e.code).sort();
    assert.deepEqual(enumCodes, [
      'INVALID_ENUM_REVIEWER_ROLE',
      'INVALID_ENUM_ROLE',
      'INVALID_ENUM_STATUS',
    ]);

    // Malformed application_id + impossible ISO date
    const idDateRes = await fetch(`${ctx.baseUrl}/api/validate`, {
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
    });
    assert.equal(idDateRes.status, 422);
    const idDateData = await idDateRes.json();
    const codes = idDateData.errors.map((e) => e.code).sort();
    assert.deepEqual(codes, ['INVALID_APPLICATION_ID', 'INVALID_SUBMITTED_DATE']);

    // Duplicate IDs
    const dupCheck = validateDataset([
      {
        application_id: 'APPLICATION-0001',
        role: 'owner',
        status: 'open',
        submitted_date: 'Submitted Date 1',
        reviewer_role: 'recruiter',
      },
      {
        application_id: 'APPLICATION-0001',
        role: 'agent',
        status: 'pending',
        submitted_date: 'Submitted Date 2',
        reviewer_role: 'viewer',
      },
    ]);
    assert.equal(dupCheck.valid, false);
    assert.deepEqual(dupCheck.summary.duplicate_ids, ['APPLICATION-0001']);

    // Invalid query filter
    const badQueryRes = await fetch(`${ctx.baseUrl}/api/applications?status=bogus`);
    assert.equal(badQueryRes.status, 400);
    const badQuery = await badQueryRes.json();
    assert.equal(badQuery.errors[0].code, 'INVALID_FILTER_STATUS');

    // Malformed ID on single lookup
    const badIdRes = await fetch(`${ctx.baseUrl}/api/applications/BAD-ID`);
    assert.equal(badIdRes.status, 400);
    const badId = await badIdRes.json();
    assert.equal(badId.code, 'INVALID_APPLICATION_ID');

    // Attempt to overwrite immutable field during review
    const immutRes = await fetch(`${ctx.baseUrl}/api/applications/APPLICATION-0001/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-reviewer-role': 'recruiter',
      },
      body: JSON.stringify({ role: 'agent', status: 'open' }),
    });
    assert.equal(immutRes.status, 400);
    const immutData = await immutRes.json();
    assert.equal(immutData.errors[0].code, 'IMMUTABLE_FIELD_EDIT');
  } finally {
    await ctx.close();
  }
});

test('T04 — Role awareness & RBAC gating: viewer is read-only; viewer-assigned records require explicit override', async () => {
  const ctx = await startTempServer();
  try {
    // Acting viewer cannot review
    const viewerReview = await fetch(`${ctx.baseUrl}/api/applications/APPLICATION-0001/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-reviewer-role': 'viewer' },
      body: JSON.stringify({ status: 'closed', decision: 'rejected' }),
    });
    assert.equal(viewerReview.status, 403);
    assert.equal((await viewerReview.json()).code, 'READ_ONLY_ROLE');

    // Acting viewer cannot overwrite saved working files or reset
    const viewerExport = await fetch(`${ctx.baseUrl}/api/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-reviewer-role': 'viewer' },
      body: JSON.stringify({ actor_role: 'viewer' }),
    });
    assert.equal(viewerExport.status, 403);

    const viewerReset = await fetch(`${ctx.baseUrl}/api/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-reviewer-role': 'viewer' },
      body: JSON.stringify({ actor_role: 'viewer' }),
    });
    assert.equal(viewerReset.status, 403);

    // Header/body mismatch rejected
    const mismatchRes = await fetch(`${ctx.baseUrl}/api/applications/APPLICATION-0001/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-reviewer-role': 'viewer' },
      body: JSON.stringify({ actor_role: 'recruiter', status: 'open' }),
    });
    assert.equal(mismatchRes.status, 400);
    assert.equal((await mismatchRes.json()).errors[0].code, 'ROLE_HEADER_MISMATCH');

    // Record assigned reviewer_role="viewer" requires explicit override
    const blockedOverride = await fetch(`${ctx.baseUrl}/api/applications/APPLICATION-0002/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-reviewer-role': 'recruiter' },
      body: JSON.stringify({ status: 'open', decision: 'needs_info' }),
    });
    assert.equal(blockedOverride.status, 403);
    assert.equal((await blockedOverride.json()).code, 'VIEWER_ASSIGNED_RECORD');

    // Explicit override succeeds and records audit trail
    const allowedOverride = await fetch(`${ctx.baseUrl}/api/applications/APPLICATION-0002/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-reviewer-role': 'recruiter' },
      body: JSON.stringify({
        status: 'open',
        decision: 'needs_info',
        override_viewer_assignment: true,
        notes: 'Override verified for RBAC test.',
      }),
    });
    assert.equal(allowedOverride.status, 200);
    const data = await allowedOverride.json();
    assert.equal(data.record.review.override_viewer_assignment, true);
    assert.equal(data.record.history[0].override_viewer_assignment, true);
  } finally {
    await ctx.close();
  }
});

test('T05 — Date format classification (synthetic labels + ISO-8601) & original file immutability', async () => {
  assert.equal(classifySubmittedDate('Submitted Date 1').format, 'synthetic_label');
  assert.equal(classifySubmittedDate('Submitted Date 5').valid, true);
  assert.equal(classifySubmittedDate('2027-01-01').format, 'iso_date');
  assert.equal(classifySubmittedDate('2027-01-01T10:30:00Z').format, 'iso_datetime');
  assert.equal(classifySubmittedDate('2027-02-29').valid, false); // 2027 is not a leap year
  assert.equal(classifySubmittedDate('2028-02-29').valid, true); // 2028 is a leap year

  // Verify original input files were never touched
  for (const [file, expectedHash] of Object.entries(ORIGINAL_HASHES)) {
    const actualHash = sha256(path.join(rootDir, file));
    assert.equal(actualHash, expectedHash, `${file} checksum changed!`);
  }
});

test('T06 — Static dashboard UI, security headers, and path traversal guard', async () => {
  const ctx = await startTempServer();
  try {
    const home = await fetch(`${ctx.baseUrl}/`);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    const html = await home.text();
    assert.ok(html.includes('SYNTHETIC PRACTICE DATA'));
    assert.ok(html.includes('Recruiter Dashboard'));

    const traversal = await fetch(`${ctx.baseUrl}/../mock-input.json`);
    assert.ok([403, 404].includes(traversal.status));
  } finally {
    await ctx.close();
  }
});
