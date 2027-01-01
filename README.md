# Swynex Technologies — Recruiter Dashboard (Curriculum V2 / Task 03)

> **SYNTHETIC PRACTICE DATA ONLY** — This is a fictional recruitment portal project built strictly with synthetic data for local/sandbox execution. No real personal information (PII), credentials, API keys, or external production systems are used.

---

## 1. Overview & Features

Full-stack local web application implementing **status filters**, a **recruiter review screen**, **strict 5-field validation without silent imputation**, **role awareness (`recruiter` vs `viewer`)**, **source reconciliation**, and **reproducible working-output exports**:

- **Backend API (`src/server.js`, `src/store.js`, `src/validator.js`)**
  - Zero external npm dependencies (native Node.js HTTP server + ES modules).
  - Binds strictly to `127.0.0.1` (default port `3000`).
  - Loads the 24 synthetic records from `mock-input.json` (read-only) and reconciles verbatim against `practice-data.csv`.
  - Strict validation on queries, IDs, enums, calendar dates, review payloads, and duplicate keys — never silently replaces or imputes missing/malformed values.
  - Role-aware mutation gating: acting `viewer` receives HTTP `403 READ_ONLY_ROLE` on writes; records assigned `reviewer_role="viewer"` require explicit recruiter confirmation (`override_viewer_assignment: true`).
  - Immutable original snapshot preserved inside every working record alongside audit history.
- **Frontend Dashboard (`public/index.html`, `public/styles.css`, `public/app.js`)**
  - Prominent **SYNTHETIC PRACTICE DATA** warning banner.
  - **Acting Role Switcher** (`Recruiter` / `Viewer`) demonstrating read-only gating live.
  - **5 Interactive KPI Cards**: Total (`24`), Open (`9`), Pending (`10`), Closed (`5`), Missing / Flagged (`0`).
  - **Interactive Filters**: Status pills (`All`, `Open`, `Pending`, `Closed`), `application_id` search, `role`, `reviewer_role`, and `submitted_date` format dropdowns, plus sortable columns.
  - **Recruiter Review Screen (Slide-Over Drawer)**: displays all 5 exact input fields, missing-value badges, original-vs-working comparison, role-gated review controls (`status`, `reviewer_role`, `decision`, `notes`), and timestamped audit trail.
  - **Validation Lab Tab**: interactive tester calling `POST /api/validate` live with one-click presets for `T01`–`T03`.
  - **Data Dictionary & Lineage Tab**: renders `data-dictionary.csv`, SHA-256 source checksums, and `mock-input.json` ↔ `practice-data.csv` reconciliation status.
  - Clean export controls: Save Working Output (`data/working-output.json` & `data/working-output.csv`), Download JSON/CSV, and Reset Working Copy.

---

## 2. Tools & Tech Stack

| Layer | Technology | Rationale |
|---|---|---|
| Runtime | Node.js `>= 18` (verified on `v24.19.0`) | Built-in `node:http`, `node:test`, `node:assert`, `node:crypto`, `node:fs` |
| Backend | Vanilla ES Modules (`src/*.js`) | Zero external dependencies — instant offline reproducibility |
| Frontend | HTML5 + CSS3 + Vanilla ES Module (`public/*`) | Zero build step, zero external CDNs, accessible responsive UI |
| Testing | `node:test` + `node:assert/strict` | Reproducible automated tests with zero dev dependencies |
| Data Formats | JSON (`.json`) & RFC-4180 CSV (`.csv`) | Matches supplied task inputs directly |

---

## 3. Project Structure

```text
dashboard/
├── mock-input.json              # UNTOUCHED original synthetic input (24 records, 5 fields)
├── practice-data.csv            # UNTOUCHED original synthetic CSV input (24 records, 5 fields)
├── task-brief.pdf               # UNTOUCHED task brief
├── learning-guide.pdf           # UNTOUCHED learning guide
├── submission-checklist.pdf     # UNTOUCHED submission checklist
├── data-dictionary.csv          # Documented 5-field schema, allowed values, formats & missing rules
├── validation-template.csv      # Populated test results (T01–T06) with observed evidence refs
├── package.json                 # npm scripts (zero dependencies)
├── README.md                    # Documentation, lineage, assumptions, setup & run steps
├── src/
│   ├── server.js                # Local HTTP server (127.0.0.1) + REST API + static file server
│   ├── store.js                 # Immutable original loader, working-copy state, audit trail, atomic exports
│   ├── validator.js             # Strict schema validator, ISO/synthetic date classifier, CSV parser, reconciler
│   ├── cli-export.js            # CLI script to regenerate clean data/working-output.{json,csv}
│   ├── capture-evidence.js      # Script capturing live HTTP sample outputs into evidence/
│   └── check-secrets.js         # Local hygiene scanner for credentials, API keys & PII
├── public/
│   ├── index.html               # Dashboard UI, Validation Lab, Data Dictionary & Review Drawer
│   ├── styles.css               # Responsive executive SaaS stylesheet
│   └── app.js                   # Frontend state, filters, KPIs, drawer, exports, live validation
├── data/
│   ├── working-output.json      # Generated working output (originals + review metadata + lineage)
│   └── working-output.csv       # Generated flat CSV working output
├── tests/
│   └── run-tests.js             # Automated test suite (T01–T06)
└── evidence/
    ├── test-results.log         # Real captured output from `npm test`
    ├── validation-report.json   # Structured validation summary, reconciliation & SHA-256 checksums
    └── api-samples.json         # Real captured HTTP API responses for T01–T05
```

---

## 4. Setup & Run Instructions (Reproducible Offline)

No `npm install` is required because this project uses zero third-party packages.

```powershell
# 1. Start the Recruiter Dashboard locally (http://127.0.0.1:3000)
npm start
# (Optional custom port: $env:PORT=3001; npm start)

# 2. Run the automated validation & API test suite (T01–T06)
npm test

# 3. Regenerate clean working outputs (data/working-output.json & .csv)
npm run export

# 4. Run the local hygiene / secret scanner
npm run check:secrets

# 5. Re-capture live HTTP API evidence samples into evidence/
node src/capture-evidence.js
```

### API Endpoints

| Method | Endpoint | Role / Notes |
|---|---|---|
| `GET` | `/api/health` | Service status, synthetic flag, record count, reconciliation flag |
| `GET` | `/api/meta` | Schema rules, checksums, reconciliation, `data-dictionary.csv`, KPIs |
| `GET` | `/api/reconcile` | Detailed `mock-input.json` vs `practice-data.csv` comparison |
| `GET` | `/api/applications` | Query filters: `status`, `role`, `reviewer_role`, `date_format`, `flagged`, `search`, `sort_by`, `sort_dir` |
| `GET` | `/api/applications/:id` | Single application with original snapshot, validation status & history |
| `POST` / `PATCH` | `/api/applications/:id/review` | Submit review (`status`, `reviewer_role`, `decision`, `notes`, `override_viewer_assignment`); `x-reviewer-role: recruiter` required |
| `POST` | `/api/validate` | Read-only schema check for `{ "records": [...] }` or `{ "record": {...} }` (returns `200` or `422`) |
| `GET` | `/api/export/json` | Download current working output as JSON |
| `GET` | `/api/export/csv` | Download current working output as CSV |
| `POST` | `/api/export` | Atomically write `data/working-output.json` & `.csv` (`recruiter` only) |
| `POST` | `/api/reset` | Restore working copy verbatim from `mock-input.json` (`recruiter` only) |

---

## 5. Data Lineage (Original → Working Output)

```text
mock-input.json (24 records, read-only)   ──┐
                                            ├──> Reconcile & Strict Validate ──> Working Copy (in memory + audit trail)
practice-data.csv (24 records, read-only) ──┘                                          │
                                                                                       ▼
                                                                      data/working-output.json & .csv
```

- **Exact Baseline Reconciliation**: `mock-input.json` and `practice-data.csv` match 100% identically (`24/24` records, `0` field mismatches, identical header order).
- **Verified Baseline Counts**:
  - Total: `24`
  - `status`: `open: 9`, `pending: 10`, `closed: 5`
  - `role`: `owner: 10`, `agent: 8`, `requester: 6`
  - `reviewer_role`: `recruiter: 15`, `viewer: 9`
  - `submitted_date`: `"Submitted Date 1": 5`, `"Submitted Date 2": 5`, `"Submitted Date 3": 5`, `"Submitted Date 4": 5`, `"Submitted Date 5": 4`
- **Original Input Checksums (SHA-256 — Verified Untouched)**:
  - `mock-input.json`: `670ba7a426fe8141962693cb09b616ac2f6df7a5e280b127a30ec2adddbcf46d`
  - `practice-data.csv`: `8471d7e6664c4f8782a28e4456694e560be44a4e4ca811487232a41ea36b3344`
- **Explanation of Changes**:
  - None of the 5 original input fields in `mock-input.json` or `practice-data.csv` were modified, renamed, or imputed.
  - `data/working-output.json` wraps the 24 records with lineage metadata (`source_checksums`, `original_status`, `original_reviewer_role`, `date_format`, `validation_valid`, `has_missing_fields`, `missing_fields`, `review`, `history`).
  - `data/working-output.csv` preserves the exact 5 original columns first, followed by lineage/validation/review columns.
  - Starter skeleton files `data-dictionary.csv` (originally 3 columns: `field,example,meaning_or_unit`) and `validation-template.csv` (originally blank `T01`–`T03` rows) were expanded and populated with documented schema rules and real observed test results.

---

## 6. Assumptions

1. **Non-ISO `submitted_date` Strings**: The supplied `mock-input.json` and `practice-data.csv` contain placeholder labels (`"Submitted Date 1"`–`"Submitted Date 5"`). Per task rules, these are **not** converted or fabricated into calendar dates; they are preserved verbatim and tagged with `date_format: "synthetic_label"` plus an informational `NON_ISO_SYNTHETIC_LABEL` warning. Strict ISO-8601 dates (`YYYY-MM-DD`) and datetimes (`YYYY-MM-DDTHH:mm(:ss)?(Z|±HH:MM)`) are also supported, with real calendar-date checking (e.g., `2027-02-30` and non-leap `2027-02-29` are rejected).
2. **Missing-Value Policy**: Missing, `null`, `undefined`, or whitespace-only fields are flagged explicitly (`MISSING_FIELD` in API, crimson `MISSING` badge in UI). They are never replaced with defaults.
3. **Immutable Input Fields During Review**: During recruiter review, only `status`, `reviewer_role`, `decision`, and `notes` are editable; attempting to overwrite `application_id`, `role`, or `submitted_date` returns HTTP `400 IMMUTABLE_FIELD_EDIT`.
4. **Role Awareness**: In addition to the acting session role (`recruiter` vs `viewer`, strictly enforced via `x-reviewer-role` / `actor_role`), records whose own `reviewer_role` is `"viewer"` (9 of 24 records) are protected as read-only by default unless an acting `recruiter` explicitly checks/passes `override_viewer_assignment: true`. That override is logged transparently in the record's audit history.
5. **Localhost Sandbox Only**: Authentication is simulated via role header/toggle for educational practice only; this is not production auth.

---

## 7. Limitations

- In-memory working state persists across restarts only after clicking **Save Working Output** (`POST /api/export`) or running `npm run export`.
- Designed for small/medium synthetic datasets (e.g., 24–1,000 records) rather than paginated database-scale workloads.
- No real authentication/JWT/SSO, database server, or external email/notification integration (intentionally omitted for local sandbox hygiene).
- `evidence/` captures automated HTTP responses and test logs; visual screenshots for final submission should be captured manually in your browser (see Section 8).

---

## 8. Inspecting Test Logs & Manual Screenshot Steps

### Existing Automated Evidence
- `evidence/test-results.log` — full output of `node --test --test-reporter=spec tests/run-tests.js` (6/6 passing).
- `evidence/validation-report.json` — checksums, reconciliation result, original dataset validation, and observed HTTP status codes.
- `evidence/api-samples.json` — real JSON payloads returned for `T01` (reconcile, filter, review), `T02` (empty array, missing fields), `T03` (invalid enums, malformed ID, invalid calendar date), `T04` (viewer `403`), and `T05` (ISO date accepted).
- `validation-template.csv` — structured test summary referencing the logs above.

### Recommended Manual Screenshots for Final Submission
Start the app with `npm start`, open `http://127.0.0.1:3000` in your browser, and capture readable screenshots of:
1. **Main Dashboard (KPIs + Status Filters + Table)** — showing the `SYNTHETIC PRACTICE DATA` banner, KPI cards (`24 / 9 / 10 / 5 / 0`), `JSON ↔ CSV Matched (24/24)` pill, and applications table.
2. **Filtered View** — click `Open` status pill (or filter by `role=owner` / `search=APPLICATION-0001`) showing filtered count.
3. **Recruiter Review Drawer (`APPLICATION-0001`)** — open a record, submit a test status change/note, and capture the updated drawer + audit trail (click **Reset Copy** afterwards if you want a pristine working file).
4. **Viewer Read-Only Mode** — toggle **Acting Role → Viewer** showing the read-only banner and disabled review controls.
5. **Validation Lab (T02 / T03)** — open the **Validation Lab** tab, click `T02b: Missing Required Field` and `T03a: Invalid Enum`, and capture the live HTTP `422` response.
6. **Data Dictionary & Lineage Tab** — showing the workflow lineage, SHA-256 checksums, and documented 5-field table.
