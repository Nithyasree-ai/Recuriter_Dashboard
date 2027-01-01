/**
 * Frontend controller for the Swynex Technologies Recruiter Dashboard.
 * Pure vanilla ES module — zero build step, zero external CDNs.
 */

const VALIDATION_PRESETS = {
  valid_synthetic: {
    records: [
      {
        application_id: 'APPLICATION-0001',
        role: 'owner',
        status: 'pending',
        submitted_date: 'Submitted Date 1',
        reviewer_role: 'recruiter',
      },
    ],
  },
  valid_iso: {
    records: [
      {
        application_id: 'APPLICATION-0099',
        role: 'agent',
        status: 'open',
        submitted_date: '2027-01-01T10:30:00Z',
        reviewer_role: 'recruiter',
      },
    ],
  },
  empty_dataset: {
    records: [],
  },
  missing_field: {
    records: [
      {
        application_id: 'APPLICATION-0050',
        role: 'owner',
        status: '',
        submitted_date: 'Submitted Date 2',
        reviewer_role: 'recruiter',
      },
    ],
  },
  invalid_enum: {
    records: [
      {
        application_id: 'APPLICATION-0051',
        role: 'superadmin',
        status: 'archived',
        submitted_date: 'Submitted Date 3',
        reviewer_role: 'guest',
      },
    ],
  },
  bad_id: {
    records: [
      {
        application_id: 'APP-1',
        role: 'requester',
        status: 'open',
        submitted_date: 'Submitted Date 4',
        reviewer_role: 'viewer',
      },
    ],
  },
  bad_date: {
    records: [
      {
        application_id: 'APPLICATION-0052',
        role: 'agent',
        status: 'pending',
        submitted_date: '2027-02-30',
        reviewer_role: 'recruiter',
      },
    ],
  },
};

const state = {
  actorRole: 'recruiter',
  activeTab: 'applications',
  filters: {
    status: 'all',
    role: 'all',
    reviewer_role: 'all',
    date_format: 'all',
    flagged: 'all',
    search: '',
    sort_by: 'application_id',
    sort_dir: 'asc',
  },
  meta: null,
  kpis: null,
  records: [],
  selectedId: null,
  selectedRecord: null,
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, kind = 'ok') {
  const stack = document.getElementById('toastStack');
  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.textContent = message;
  stack.appendChild(el);
  window.setTimeout(() => el.remove(), 4200);
}

function setGlobalError(message) {
  const el = document.getElementById('globalError');
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.textContent = message;
    el.classList.remove('hidden');
  }
}

async function apiFetch(url, options = {}) {
  const headers = {
    'x-reviewer-role': state.actorRole,
    ...(options.headers || {}),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, ok: res.ok, data };
}

function formatDateBadge(fmt) {
  if (fmt === 'synthetic_label') {
    return '<span class="badge badge--neutral badge--tiny" title="Synthetic non-ISO placeholder string preserved verbatim">non-ISO label</span>';
  }
  if (fmt === 'iso_date' || fmt === 'iso_datetime') {
    return '<span class="badge badge--info badge--tiny">ISO-8601</span>';
  }
  if (fmt === 'missing') {
    return '<span class="badge badge--danger badge--tiny">MISSING</span>';
  }
  return '<span class="badge badge--danger badge--tiny">MALFORMED</span>';
}

function renderStatusBadge(status) {
  if (!status || String(status).trim() === '') {
    return '<span class="badge badge--danger">MISSING</span>';
  }
  if (status === 'open') return '<span class="badge badge--open">open</span>';
  if (status === 'pending') return '<span class="badge badge--pending">pending</span>';
  if (status === 'closed') return '<span class="badge badge--closed">closed</span>';
  return `<span class="badge badge--danger">INVALID: ${escapeHtml(status)}</span>`;
}

function renderFieldValue(val, isMissing) {
  if (isMissing) {
    return '<span class="badge badge--danger">MISSING</span>';
  }
  return escapeHtml(val);
}

function renderKpis(kpis) {
  if (!kpis) return;
  document.getElementById('kpiTotal').textContent = kpis.total;
  document.getElementById('kpiOpen').textContent = kpis.open;
  document.getElementById('kpiPending').textContent = kpis.pending;
  document.getElementById('kpiClosed').textContent = kpis.closed;
  document.getElementById('kpiFlagged').textContent = kpis.flagged;
  document.getElementById('kpiReviewedMeta').textContent = `${kpis.reviewed} reviewed · ${kpis.unreviewed} unreviewed`;
  document.getElementById('kpiFlaggedMeta').textContent =
    kpis.flagged === 0 ? 'All 5 fields valid' : `${kpis.missing_field_records} missing · ${kpis.invalid_records} invalid`;

  const flaggedCard = document.querySelector('[data-kpi-filter="flagged"]');
  flaggedCard.classList.toggle('has-issues', kpis.flagged > 0);

  document.getElementById('countAll').textContent = kpis.total;
  document.getElementById('countOpen').textContent = kpis.open;
  document.getElementById('countPending').textContent = kpis.pending;
  document.getElementById('countClosed').textContent = kpis.closed;
  document.getElementById('tabAppCount').textContent = kpis.total;
}

function renderSortArrows() {
  document.querySelectorAll('.sort-btn').forEach((btn) => {
    const arrow = btn.querySelector('.sort-arrow');
    if (btn.dataset.sort === state.filters.sort_by) {
      arrow.textContent = state.filters.sort_dir === 'asc' ? '▲' : '▼';
    } else {
      arrow.textContent = '';
    }
  });
}

function renderStatusPills() {
  document.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.status === state.filters.status && state.filters.flagged === 'all');
  });
}

function renderTable(records, totalCount) {
  const tbody = document.getElementById('applicationsBody');
  const summary = document.getElementById('resultsSummary');
  summary.textContent = `Showing ${records.length} of ${totalCount} synthetic application(s)`;

  if (records.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="empty-cell">
          No applications match the active filters. Click <strong>Clear Filters</strong> to view all records.
        </td>
      </tr>
    `;
    return;
  }

  const isViewer = state.actorRole === 'viewer';
  tbody.innerHTML = records
    .map((rec) => {
      const fs = rec.validation?.field_status || {};
      const flagged = !rec.validation?.valid || rec.validation?.has_missing;
      const missingCount = rec.validation?.missing_fields?.length || 0;
      const integrityBadge = flagged
        ? `<span class="badge badge--danger">${missingCount > 0 ? `MISSING (${missingCount})` : 'INVALID'}</span>`
        : '<span class="badge badge--open">Valid</span>';

      const reviewBadge =
        rec.review?.state === 'reviewed'
          ? `<span class="badge badge--info">${escapeHtml(rec.review.decision || 'reviewed')}</span>`
          : '<span class="badge badge--neutral">Unreviewed</span>';

      const actionLabel = isViewer ? 'Inspect' : rec.reviewer_role === 'viewer' ? 'View / Override' : 'Review';

      return `
        <tr class="app-row ${flagged ? 'is-flagged' : ''}" data-id="${escapeHtml(rec.application_id)}">
          <td><span class="app-id">${renderFieldValue(rec.application_id, !fs.application_id?.present)}</span></td>
          <td>${renderFieldValue(rec.role, !fs.role?.present)}</td>
          <td>${renderStatusBadge(rec.status)}</td>
          <td>
            <div class="date-cell">
              <span>${renderFieldValue(rec.submitted_date, !fs.submitted_date?.present)}</span>
              ${formatDateBadge(rec.validation?.date_format)}
            </div>
          </td>
          <td>
            ${
              !fs.reviewer_role?.present
                ? '<span class="badge badge--danger">MISSING</span>'
                : `<span class="badge ${rec.reviewer_role === 'recruiter' ? 'badge--info' : 'badge--neutral'}">${escapeHtml(rec.reviewer_role)}</span>`
            }
          </td>
          <td>${integrityBadge}</td>
          <td>${reviewBadge}</td>
          <td class="col-action">
            <button type="button" class="btn btn--secondary btn--sm open-review-btn" data-id="${escapeHtml(rec.application_id)}">
              ${actionLabel}
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderRoleModeUI() {
  const isViewer = state.actorRole === 'viewer';
  document.getElementById('roleRecruiterBtn').classList.toggle('is-active', !isViewer);
  document.getElementById('roleViewerBtn').classList.toggle('is-active', isViewer);
  document.getElementById('viewerModeNotice').classList.toggle('hidden', !isViewer);
  document.getElementById('btnSaveWorking').disabled = isViewer;
  document.getElementById('btnResetWorking').disabled = isViewer;
  renderTable(state.records, state.kpis?.total || 0);
  if (state.selectedRecord) {
    renderDrawer(state.selectedRecord);
  }
}

function renderMeta(meta) {
  state.meta = meta;
  const badge = document.getElementById('reconcileBadge');
  if (meta.reconciliation?.matched) {
    badge.className = 'status-pill status-pill--ok';
    badge.innerHTML = `<span class="dot"></span><span>JSON ↔ CSV Matched (${meta.reconciliation.json_count}/${meta.reconciliation.csv_count})</span>`;
  } else {
    badge.className = 'status-pill status-pill--warn';
    badge.innerHTML = '<span class="dot"></span><span>Source Mismatch Detected</span>';
  }

  const exportMeta = document.getElementById('exportMeta');
  if (meta.last_exported_at) {
    exportMeta.textContent = `Last saved output: ${new Date(meta.last_exported_at).toLocaleString()}`;
  } else {
    exportMeta.textContent = 'Output target: data/working-output.{json,csv}';
  }

  // Reconciliation panel
  const r = meta.reconciliation || {};
  const checksums = meta.lineage?.source_checksums || {};
  const checksumItems = Object.entries(checksums)
    .map(([file, hash]) => `<li><code>${escapeHtml(file)}</code> — <code>${escapeHtml(hash)}</code></li>`)
    .join('');

  document.getElementById('reconciliationPanel').innerHTML = `
    <div>
      <strong>Source Reconciliation:</strong>
      ${r.matched ? '<span class="badge badge--open">EXACT MATCH</span>' : '<span class="badge badge--danger">DISCREPANCY</span>'}
      <span class="muted">
        · mock-input.json: <strong>${r.json_count ?? 0}</strong> records · practice-data.csv: <strong>${r.csv_count ?? 0}</strong> records · Field mismatches: <strong>${r.field_mismatches?.length ?? 0}</strong>
      </span>
    </div>
    <ul class="checksum-list">${checksumItems}</ul>
  `;

  // Data dictionary table
  const dictBody = document.getElementById('dictionaryBody');
  const rows = meta.data_dictionary || [];
  if (rows.length === 0) {
    dictBody.innerHTML = '<tr><td colspan="7" class="empty-cell">No rows found in data-dictionary.csv</td></tr>';
  } else {
    dictBody.innerHTML = rows
      .map(
        (row) => `
          <tr>
            <td><code>${escapeHtml(row.field)}</code></td>
            <td>${escapeHtml(row.data_type || 'string')}</td>
            <td>${escapeHtml(row.required || 'yes')}</td>
            <td>${escapeHtml(row.allowed_values || '—')}</td>
            <td>${escapeHtml(row.format_or_pattern || row.meaning_or_unit || '—')}</td>
            <td>${escapeHtml(row.missing_value_rule || 'Flag explicitly; do not impute')}</td>
            <td><code>${escapeHtml(row.example || '—')}</code></td>
          </tr>
        `
      )
      .join('');
  }
}

async function loadMeta() {
  const res = await apiFetch('/api/meta');
  if (res.ok && res.data) {
    renderMeta(res.data);
  }
}

async function loadApplications() {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(state.filters)) {
    if (v && v !== 'all') params.set(k, v);
  }
  const res = await apiFetch(`/api/applications?${params.toString()}`);
  if (!res.ok) {
    const msg = res.data?.errors?.map((e) => `${e.code}: ${e.message}`).join(' | ') || 'Failed to load applications.';
    setGlobalError(msg);
    return;
  }
  setGlobalError('');
  state.records = res.data.records;
  state.kpis = res.data.kpis;
  renderKpis(res.data.kpis);
  renderStatusPills();
  renderSortArrows();
  renderTable(res.data.records, res.data.kpis.total);
}

function openDrawer(record) {
  state.selectedId = record.application_id;
  state.selectedRecord = record;
  renderDrawer(record);
  document.getElementById('drawerBackdrop').classList.remove('hidden');
  document.getElementById('reviewDrawer').classList.remove('hidden');
}

function closeDrawer() {
  state.selectedId = null;
  state.selectedRecord = null;
  document.getElementById('drawerBackdrop').classList.add('hidden');
  document.getElementById('reviewDrawer').classList.add('hidden');
  document.getElementById('drawerError').classList.add('hidden');
}

function renderDrawer(rec) {
  document.getElementById('drawerTitle').textContent = rec.application_id || 'MISSING ID';

  const isViewerActor = state.actorRole === 'viewer';
  const isViewerAssigned = rec.reviewer_role === 'viewer';
  const flagged = !rec.validation?.valid || rec.validation?.has_missing;

  const badges = [
    renderStatusBadge(rec.status),
    `<span class="badge ${rec.reviewer_role === 'recruiter' ? 'badge--info' : 'badge--neutral'}">reviewer_role: ${escapeHtml(rec.reviewer_role ?? 'MISSING')}</span>`,
    flagged
      ? '<span class="badge badge--danger">Flagged / Missing Fields</span>'
      : '<span class="badge badge--open">Schema Valid</span>',
    rec.review?.state === 'reviewed'
      ? `<span class="badge badge--info">Reviewed (rev ${rec.review.revision})</span>`
      : '<span class="badge badge--neutral">Unreviewed</span>',
  ];
  document.getElementById('drawerBadges').innerHTML = badges.join('');

  // Render exact 5 input fields + original value comparison
  const fields = ['application_id', 'role', 'status', 'submitted_date', 'reviewer_role'];
  const fs = rec.validation?.field_status || {};
  document.getElementById('drawerFieldsList').innerHTML = fields
    .map((f) => {
      const info = fs[f] || {};
      const origVal = rec.original_record?.[f];
      const curVal = rec[f];
      const changed = origVal !== curVal;
      let statusPill = '<span class="badge badge--open badge--tiny">valid</span>';
      if (!info.present) statusPill = '<span class="badge badge--danger badge--tiny">MISSING</span>';
      else if (!info.valid) statusPill = `<span class="badge badge--danger badge--tiny">${escapeHtml(info.code)}</span>`;
      else if (f === 'submitted_date') statusPill = formatDateBadge(rec.validation.date_format);

      return `
        <div class="inspect-row">
          <span class="inspect-key">${f}</span>
          <div class="inspect-val">
            ${info.present ? escapeHtml(curVal) : '<span class="badge badge--danger">MISSING</span>'}
            ${changed ? `<span class="inspect-diff">Original input: <code>${escapeHtml(origVal ?? 'MISSING')}</code></span>` : ''}
          </div>
          <div>${statusPill}</div>
        </div>
      `;
    })
    .join('');

  // Populate form
  const statusEl = document.getElementById('reviewStatus');
  const reviewerRoleEl = document.getElementById('reviewReviewerRole');
  const decisionEl = document.getElementById('reviewDecision');
  const notesEl = document.getElementById('reviewNotes');
  const overrideWrap = document.getElementById('overrideWrap');
  const overrideCb = document.getElementById('reviewOverride');
  const readOnlyAlert = document.getElementById('drawerReadOnlyAlert');
  const submitBtn = document.getElementById('btnSubmitReview');

  statusEl.value = rec.status || 'pending';
  reviewerRoleEl.value = rec.reviewer_role || 'recruiter';
  decisionEl.value = rec.review?.decision || '';
  notesEl.value = rec.review?.notes || '';
  document.getElementById('notesCounter').textContent = `${notesEl.value.length} / 1000`;
  overrideCb.checked = false;

  if (isViewerActor) {
    readOnlyAlert.innerHTML =
      '<strong>Viewer mode (read-only):</strong> You can inspect this application, but review updates are gated behind the <code>recruiter</code> role.';
    readOnlyAlert.classList.remove('hidden');
    overrideWrap.classList.add('hidden');
    statusEl.disabled = true;
    reviewerRoleEl.disabled = true;
    decisionEl.disabled = true;
    notesEl.disabled = true;
    submitBtn.disabled = true;
  } else {
    readOnlyAlert.classList.add('hidden');
    statusEl.disabled = false;
    reviewerRoleEl.disabled = false;
    decisionEl.disabled = false;
    notesEl.disabled = false;
    submitBtn.disabled = false;
    overrideWrap.classList.toggle('hidden', !isViewerAssigned);
  }

  // History
  const histEl = document.getElementById('drawerHistory');
  const history = rec.history || [];
  if (history.length === 0) {
    histEl.innerHTML = '<p class="muted small">No review changes logged on this record yet.</p>';
  } else {
    histEl.innerHTML = history
      .map((entry) => {
        const diffs = Object.entries(entry.changes || {})
          .map(([k, v]) => `<code>${escapeHtml(k)}</code>: ${escapeHtml(v.from ?? 'null')} → <strong>${escapeHtml(v.to ?? 'null')}</strong>`)
          .join(' · ');
        return `
          <div class="history-item">
            <div class="history-item__top">
              <span>Rev #${entry.revision} · ${escapeHtml(entry.actor_role)}${entry.override_viewer_assignment ? ' (override)' : ''}</span>
              <span class="muted">${new Date(entry.timestamp).toLocaleString()}</span>
            </div>
            <div>${diffs || 'No field value changed (metadata/notes updated)'}</div>
            ${entry.notes ? `<div class="muted" style="margin-top:4px;">Note: ${escapeHtml(entry.notes)}</div>` : ''}
          </div>
        `;
      })
      .join('');
  }
}

async function handleOpenApplication(id) {
  const res = await apiFetch(`/api/applications/${encodeURIComponent(id)}`);
  if (!res.ok) {
    showToast(res.data?.errors?.[0]?.message || 'Could not load application.', 'error');
    return;
  }
  openDrawer(res.data.record);
}

async function handleReviewSubmit(e) {
  e.preventDefault();
  if (!state.selectedId) return;
  const errBox = document.getElementById('drawerError');
  errBox.classList.add('hidden');

  const payload = {
    actor_role: state.actorRole,
    status: document.getElementById('reviewStatus').value,
    reviewer_role: document.getElementById('reviewReviewerRole').value,
    decision: document.getElementById('reviewDecision').value || null,
    notes: document.getElementById('reviewNotes').value,
    override_viewer_assignment: document.getElementById('reviewOverride').checked,
  };

  const res = await apiFetch(`/api/applications/${encodeURIComponent(state.selectedId)}/review`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const msgs = res.data?.errors?.map((err) => `${err.code}: ${err.message}`).join(' | ') || 'Validation failed.';
    errBox.textContent = msgs;
    errBox.classList.remove('hidden');
    showToast(`Rejected (${res.status}): ${res.data?.code || 'ERROR'}`, 'error');
    return;
  }

  state.selectedRecord = res.data.record;
  renderDrawer(res.data.record);
  await loadApplications();
  showToast(res.data.message || 'Review decision saved.', 'ok');
}

async function handleSaveWorkingOutput() {
  const res = await apiFetch('/api/export', {
    method: 'POST',
    body: JSON.stringify({ actor_role: state.actorRole }),
  });
  if (!res.ok) {
    showToast(res.data?.errors?.[0]?.message || 'Failed to save working output.', 'error');
    return;
  }
  await loadMeta();
  showToast('Saved data/working-output.json and data/working-output.csv (originals untouched).', 'ok');
}

async function handleResetWorkingCopy() {
  const confirmed = window.confirm(
    'Reset working copy back to the untouched 24 records from mock-input.json? All unsaved or saved review edits will be cleared.'
  );
  if (!confirmed) return;
  const res = await apiFetch('/api/reset', {
    method: 'POST',
    body: JSON.stringify({ actor_role: state.actorRole }),
  });
  if (!res.ok) {
    showToast(res.data?.errors?.[0]?.message || 'Reset failed.', 'error');
    return;
  }
  closeDrawer();
  await loadMeta();
  await loadApplications();
  showToast('Working copy restored from untouched mock-input.json.', 'ok');
}

async function runLiveValidation() {
  const raw = document.getElementById('validatePayload').value;
  const badge = document.getElementById('validateHttpBadge');
  const findings = document.getElementById('validateFindings');
  const out = document.getElementById('validateRawOutput');

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    badge.className = 'badge badge--danger';
    badge.textContent = 'Client JSON Parse Error';
    findings.className = 'findings-box is-error';
    findings.textContent = `Invalid JSON syntax: ${err.message}`;
    out.textContent = '{}';
    return;
  }

  const res = await apiFetch('/api/validate', {
    method: 'POST',
    body: JSON.stringify(parsed),
  });

  badge.className = `badge ${res.ok ? 'badge--open' : 'badge--danger'}`;
  badge.textContent = `HTTP ${res.status} · ${res.data?.code || ''}`;
  out.textContent = JSON.stringify(res.data, null, 2);

  const errors = res.data?.errors || [];
  const warnings = res.data?.warnings || [];
  if (errors.length === 0) {
    findings.className = 'findings-box is-ok';
    findings.innerHTML = `<strong>PASS:</strong> ${escapeHtml(res.data?.message || 'Valid payload.')}` +
      (warnings.length > 0
        ? `<ul class="findings-list">${warnings.map((w) => `<li><em>${escapeHtml(w.code)}</em>: ${escapeHtml(w.message)}</li>`).join('')}</ul>`
        : '');
  } else {
    findings.className = 'findings-box is-error';
    findings.innerHTML =
      `<strong>REJECTED (${errors.length} error(s)):</strong> ${escapeHtml(res.data?.message || '')}` +
      `<ul class="findings-list">${errors.map((e) => `<li><code>${escapeHtml(e.code)}</code> (${escapeHtml(e.field)}): ${escapeHtml(e.message)}</li>`).join('')}</ul>`;
  }
}

function wireEvents() {
  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('is-active', p.id === `tab-${btn.dataset.tab}`));
    });
  });

  // Acting role switcher
  document.querySelectorAll('.role-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.actorRole = btn.dataset.actorRole;
      renderRoleModeUI();
      showToast(`Switched acting role to ${state.actorRole}.`, 'ok');
    });
  });

  // KPI click filters
  document.querySelectorAll('.kpi-card').forEach((card) => {
    card.addEventListener('click', () => {
      const target = card.dataset.kpiFilter;
      if (target === 'flagged') {
        state.filters.status = 'all';
        state.filters.flagged = state.filters.flagged === 'true' ? 'all' : 'true';
      } else {
        state.filters.flagged = 'all';
        state.filters.status = target;
      }
      loadApplications();
    });
  });

  // Status pills
  document.querySelectorAll('.filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      state.filters.flagged = 'all';
      state.filters.status = pill.dataset.status;
      loadApplications();
    });
  });

  // Search (debounced)
  let searchTimer = null;
  document.getElementById('searchInput').addEventListener('input', (e) => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.filters.search = e.target.value.trim();
      loadApplications();
    }, 180);
  });

  // Secondary selects
  document.getElementById('roleFilter').addEventListener('change', (e) => {
    state.filters.role = e.target.value;
    loadApplications();
  });
  document.getElementById('reviewerRoleFilter').addEventListener('change', (e) => {
    state.filters.reviewer_role = e.target.value;
    loadApplications();
  });
  document.getElementById('dateFormatFilter').addEventListener('change', (e) => {
    state.filters.date_format = e.target.value;
    loadApplications();
  });

  document.getElementById('btnClearFilters').addEventListener('click', () => {
    state.filters = {
      status: 'all',
      role: 'all',
      reviewer_role: 'all',
      date_format: 'all',
      flagged: 'all',
      search: '',
      sort_by: 'application_id',
      sort_dir: 'asc',
    };
    document.getElementById('searchInput').value = '';
    document.getElementById('roleFilter').value = 'all';
    document.getElementById('reviewerRoleFilter').value = 'all';
    document.getElementById('dateFormatFilter').value = 'all';
    loadApplications();
  });

  // Sorting
  document.querySelectorAll('.sort-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const col = btn.dataset.sort;
      if (state.filters.sort_by === col) {
        state.filters.sort_dir = state.filters.sort_dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.filters.sort_by = col;
        state.filters.sort_dir = 'asc';
      }
      loadApplications();
    });
  });

  // Table row click delegation
  document.getElementById('applicationsBody').addEventListener('click', (e) => {
    const row = e.target.closest('tr.app-row');
    if (row && row.dataset.id) {
      handleOpenApplication(row.dataset.id);
    }
  });

  // Export & Reset buttons
  document.getElementById('btnDownloadJson').addEventListener('click', () => {
    window.location.href = '/api/export/json';
  });
  document.getElementById('btnDownloadCsv').addEventListener('click', () => {
    window.location.href = '/api/export/csv';
  });
  document.getElementById('btnSaveWorking').addEventListener('click', handleSaveWorkingOutput);
  document.getElementById('btnResetWorking').addEventListener('click', handleResetWorkingCopy);

  // Drawer controls
  document.getElementById('btnCloseDrawer').addEventListener('click', closeDrawer);
  document.getElementById('btnCancelDrawer').addEventListener('click', closeDrawer);
  document.getElementById('drawerBackdrop').addEventListener('click', closeDrawer);
  document.getElementById('reviewForm').addEventListener('submit', handleReviewSubmit);
  document.getElementById('reviewNotes').addEventListener('input', (e) => {
    document.getElementById('notesCounter').textContent = `${e.target.value.length} / 1000`;
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.selectedId) closeDrawer();
  });

  // Validation lab
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = VALIDATION_PRESETS[btn.dataset.preset];
      if (preset) {
        document.getElementById('validatePayload').value = JSON.stringify(preset, null, 2);
        runLiveValidation();
      }
    });
  });
  document.getElementById('btnRunValidate').addEventListener('click', runLiveValidation);
}

async function init() {
  wireEvents();
  document.getElementById('validatePayload').value = JSON.stringify(VALIDATION_PRESETS.valid_synthetic, null, 2);
  await loadMeta();
  await loadApplications();
}

init().catch((err) => {
  setGlobalError(`Initialization error: ${err.message}`);
});
