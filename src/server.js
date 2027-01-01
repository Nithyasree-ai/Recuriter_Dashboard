/**
 * Zero-dependency local HTTP server for the Swynex Technologies Recruiter Dashboard.
 * Serves both the REST API (/api/*) and static frontend assets from ./public.
 * Binds strictly to 127.0.0.1 for local/sandbox execution.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RecruiterStore } from './store.js';
import {
  ALLOWED_REVIEWER_ROLES,
  validateApplicationRecord,
  validateDataset,
} from './validator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
});

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB limit

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"
  );
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
  });
  res.end(body);
}

function sendText(res, statusCode, contentType, text, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text, 'utf8'),
    ...extraHeaders,
  });
  res.end(text);
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        const err = new Error('Request payload exceeds 1 MB limit.');
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Request body contains malformed JSON.');
        err.statusCode = 400;
        err.code = 'MALFORMED_JSON';
        reject(err);
      }
    });

    req.on('error', reject);
  });
}

function extractActorRoleHeader(req) {
  const raw = req.headers['x-reviewer-role'];
  if (raw === undefined) return null;
  const val = Array.isArray(raw) ? raw[0] : String(raw);
  return val.trim();
}

export function createAppServer(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const publicDir = options.publicDir || path.join(rootDir, 'public');
  const store = options.store || new RecruiterStore({ rootDir, ...options.storeOptions });

  const server = http.createServer(async (req, res) => {
    setSecurityHeaders(res);

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);
    const method = (req.method || 'GET').toUpperCase();

    try {
      // --- API Routes ---
      if (pathname === '/api/health' && method === 'GET') {
        return sendJson(res, 200, {
          status: 'ok',
          service: 'swynex-recruiter-dashboard',
          synthetic_only: true,
          records_loaded: store.items.length,
          reconciliation_matched: Boolean(store.reconciliation?.matched),
          timestamp: new Date().toISOString(),
        });
      }

      if (pathname === '/api/meta' && method === 'GET') {
        return sendJson(res, 200, store.getMeta());
      }

      if (pathname === '/api/reconcile' && method === 'GET') {
        return sendJson(res, 200, store.reconciliation);
      }

      if (pathname === '/api/applications' && method === 'GET') {
        const query = Object.fromEntries(parsedUrl.searchParams.entries());
        const result = store.listApplications(query);
        return sendJson(res, result.httpStatus, result);
      }

      // Single application review submission: POST/PATCH /api/applications/:id/review
      const reviewMatch = /^\/api\/applications\/([^/]+)\/review$/.exec(pathname);
      if (reviewMatch && (method === 'POST' || method === 'PATCH')) {
        const appId = reviewMatch[1];
        const headerRole = extractActorRoleHeader(req);
        const body = await readJsonBody(req);
        const result = store.submitReview(appId, body, headerRole);
        return sendJson(res, result.httpStatus, result);
      }

      // Single application lookup: GET /api/applications/:id
      const singleMatch = /^\/api\/applications\/([^/]+)$/.exec(pathname);
      if (singleMatch && method === 'GET') {
        const appId = singleMatch[1];
        const result = store.getApplication(appId);
        return sendJson(res, result.httpStatus, result);
      }

      // Live validation sandbox endpoint (never mutates working store)
      if (pathname === '/api/validate' && method === 'POST') {
        const body = await readJsonBody(req);
        if (Object.prototype.hasOwnProperty.call(body, 'records')) {
          const report = validateDataset(body.records);
          return sendJson(res, report.valid ? 200 : 422, report);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'record')) {
          const recReport = validateApplicationRecord(body.record, 0);
          return sendJson(res, recReport.valid ? 200 : 422, {
            valid: recReport.valid,
            code: recReport.valid ? 'VALID_RECORD' : 'VALIDATION_FAILED',
            message: recReport.valid
              ? 'Record passed all 5-field strict schema checks.'
              : `Record failed with ${recReport.errors.length} validation error(s).`,
            result: recReport,
            errors: recReport.errors,
            warnings: recReport.warnings,
          });
        }
        if (Array.isArray(body)) {
          const report = validateDataset(body);
          return sendJson(res, report.valid ? 200 : 422, report);
        }
        return sendJson(res, 400, {
          valid: false,
          code: 'INVALID_VALIDATE_REQUEST',
          message: 'Provide either { "records": [...] } for dataset validation or { "record": {...} } for single-record validation.',
          errors: [
            {
              field: '$body',
              code: 'INVALID_VALIDATE_REQUEST',
              message: 'Expected "records" array or "record" object in JSON payload.',
            },
          ],
        });
      }

      // Export download endpoints (read-only)
      if (pathname === '/api/export/json' && method === 'GET') {
        const payload = store.buildWorkingOutputPayload();
        return sendText(
          res,
          200,
          'application/json; charset=utf-8',
          `${JSON.stringify(payload, null, 2)}\n`,
          { 'Content-Disposition': 'attachment; filename="working-output.json"' }
        );
      }

      if (pathname === '/api/export/csv' && method === 'GET') {
        const csv = store.buildWorkingCsv();
        return sendText(res, 200, 'text/csv; charset=utf-8', csv, {
          'Content-Disposition': 'attachment; filename="working-output.csv"',
        });
      }

      // Persist working output to disk (recruiter only)
      if (pathname === '/api/export' && method === 'POST') {
        const headerRole = extractActorRoleHeader(req);
        const body = await readJsonBody(req);
        const actorRole = headerRole || body.actor_role;
        if (!actorRole || !ALLOWED_REVIEWER_ROLES.includes(actorRole)) {
          return sendJson(res, 400, {
            ok: false,
            code: 'INVALID_ACTOR_ROLE',
            errors: [
              {
                field: 'actor_role',
                code: 'INVALID_ACTOR_ROLE',
                message: 'Specify actor_role (recruiter or viewer) via x-reviewer-role header or body.',
              },
            ],
          });
        }
        if (actorRole === 'viewer') {
          return sendJson(res, 403, {
            ok: false,
            code: 'READ_ONLY_ROLE',
            errors: [
              {
                field: 'actor_role',
                code: 'READ_ONLY_ROLE',
                message: 'Viewer role cannot overwrite saved working-output files on disk. Use download buttons or switch to recruiter.',
              },
            ],
          });
        }
        const exported = store.exportWorkingOutputs();
        return sendJson(res, 200, exported);
      }

      // Reset working copy back to untouched mock-input.json (recruiter only)
      if (pathname === '/api/reset' && method === 'POST') {
        const headerRole = extractActorRoleHeader(req);
        const body = await readJsonBody(req);
        const actorRole = headerRole || body.actor_role;
        if (actorRole !== 'recruiter') {
          return sendJson(res, 403, {
            ok: false,
            code: 'READ_ONLY_ROLE',
            errors: [
              {
                field: 'actor_role',
                code: 'READ_ONLY_ROLE',
                message: 'Only the recruiter role can reset the working copy.',
              },
            ],
          });
        }
        const result = store.resetWorkingCopy();
        return sendJson(res, 200, result);
      }

      // Unknown API endpoint
      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, {
          ok: false,
          code: 'ENDPOINT_NOT_FOUND',
          message: `No API route matches ${method} ${pathname}.`,
        });
      }

      // --- Static Frontend Serving ---
      if (method !== 'GET' && method !== 'HEAD') {
        return sendJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' });
      }

      const relativeTarget = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const resolvedPath = path.resolve(publicDir, relativeTarget);
      const safePrefix = path.resolve(publicDir) + path.sep;
      if (resolvedPath !== path.resolve(publicDir) && !resolvedPath.startsWith(safePrefix)) {
        return sendJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Path traversal blocked.' });
      }

      if (!fs.existsSync(resolvedPath) || fs.statSync(resolvedPath).isDirectory()) {
        return sendText(res, 404, 'text/plain; charset=utf-8', 'Not Found');
      }

      const ext = path.extname(resolvedPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const content = fs.readFileSync(resolvedPath);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
        'Content-Length': content.length,
      });
      if (method === 'HEAD') {
        res.end();
      } else {
        res.end(content);
      }
    } catch (err) {
      const status = err.statusCode || 500;
      return sendJson(res, status, {
        ok: false,
        code: err.code || 'INTERNAL_SERVER_ERROR',
        message: err.message || 'An unexpected error occurred.',
      });
    }
  });

  return { server, store };
}

// Direct CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const host = '127.0.0.1';
  const { server, store } = createAppServer();

  // Ensure initial working output files exist without modifying originals
  if (!fs.existsSync(store.workingJsonPath) || !fs.existsSync(store.workingCsvPath)) {
    store.exportWorkingOutputs();
  }

  server.listen(port, host, () => {
    console.log('==============================================================');
    console.log('  Swynex Technologies — Recruiter Dashboard (Task 03)');
    console.log('  MODE: SYNTHETIC PRACTICE DATA (Local Sandbox Only)');
    console.log(`  URL : http://${host}:${port}`);
    console.log(`  Data: ${store.items.length} records loaded (reconciled: ${store.reconciliation?.matched})`);
    console.log('==============================================================');
  });
}
