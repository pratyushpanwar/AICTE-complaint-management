import { useEffect, useMemo, useState } from 'react';
import api from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

const STATUSES = ['pending', 'under_process', 'transferred', 'escalated', 'disposed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const CATEGORIES = ['Fee Refund', 'Faculty Issues', 'Infrastructure', 'Accreditation', 'Admission', 'Placement', 'Examination', 'Other'];
const TRANSITIONS = {
  pending: ['under_process', 'transferred', 'escalated', 'disposed'],
  under_process: ['pending', 'transferred', 'escalated', 'disposed'],
  transferred: ['under_process', 'escalated', 'disposed'],
  escalated: ['under_process', 'transferred', 'disposed'],
  disposed: [],
};
const blankFilters = { case_id: '', institution_id: '', bureau: '', status: '', category: '', date_from: '', date_to: '' };

function today() {
  return new Date().toISOString().slice(0, 10);
}

function inThirtyDays() {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return date.toISOString().slice(0, 10);
}

function emptyComplaintForm() {
  return {
    institution_id: '', date_of_receipt: today(), category: '', description: '',
    complainant_name: '', complainant_contact: '', assigned_bureau: '', assigned_officer: '',
    priority: 'normal', expected_disposal_date: inThirtyDays(),
  };
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
}

function formatDateTime(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function humanize(value = '') {
  return value.replaceAll('_', ' ');
}

function StatusLabel({ status }) {
  return <span className={`complaint-status status-${status}`}>{humanize(status)}</span>;
}

export default function ComplaintManagement({ notificationTarget, onNotificationOpened }) {
  const { user } = useAuth();
  const canManage = user && user.role !== 'senior_management';
  const [options, setOptions] = useState({ institutions: [], officers: [], bureaus: [], categories: [] });
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [filters, setFilters] = useState(blankFilters);
  const [complaints, setComplaints] = useState([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState('list');
  const [selectedId, setSelectedId] = useState(null);
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [remarkDraft, setRemarkDraft] = useState('');
  const [remarkSaving, setRemarkSaving] = useState(false);
  const [remarkError, setRemarkError] = useState('');
  const [form, setForm] = useState(emptyComplaintForm);
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusDraft, setStatusDraft] = useState('');
  const [statusRemarks, setStatusRemarks] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [overlaps, setOverlaps] = useState([]);
  const [overlapLoading, setOverlapLoading] = useState(false);
  const [overlapError, setOverlapError] = useState('');
  const [overlapNotice, setOverlapNotice] = useState('');
  const [overlapBusy, setOverlapBusy] = useState(false);
  const [overlapReload, setOverlapReload] = useState(0);
  const [overlapDrafts, setOverlapDrafts] = useState({});
  const [coordinatorDrafts, setCoordinatorDrafts] = useState({});

  useEffect(() => {
    const controller = new AbortController();
    setOptionsLoading(true);
    api.get('/complaints/options', { signal: controller.signal })
      .then(({ data }) => { setOptions(data); setOptionsError(''); })
      .catch((error) => {
        if (!controller.signal.aborted) setOptionsError(error.response?.data?.message || 'Form options could not be loaded.');
      })
      .finally(() => { if (!controller.signal.aborted) setOptionsLoading(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const query = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ''));
    const timer = window.setTimeout(async () => {
      setListLoading(true);
      setListError('');
      try {
        const { data } = await api.get('/complaints', { params: query, signal: controller.signal });
        setComplaints(data.complaints);
      } catch (error) {
        if (!controller.signal.aborted) setListError(error.response?.data?.message || 'Complaints could not be loaded.');
      } finally {
        if (!controller.signal.aborted) setListLoading(false);
      }
    }, Object.values(filters).some(Boolean) ? 180 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [filters, reload]);

  useEffect(() => {
    if (page !== 'detail' || !selectedId) return undefined;
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError('');
    Promise.all([
      api.get(`/complaints/${selectedId}`, { signal: controller.signal }),
      api.get(`/complaints/${selectedId}/history`, { signal: controller.signal }),
    ])
      .then(([{ data }, historyResponse]) => {
        setSelectedComplaint(data.complaint);
        setHistory(historyResponse.data.history);
        setHistoryError('');
        setStatusDraft(data.complaint.status);
        setStatusRemarks('');
        setNextAction(data.complaint.next_action || '');
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setDetailError(error.response?.data?.message || 'Complaint details could not be loaded.');
          setHistoryError(error.response?.data?.message || 'Action history could not be loaded.');
        }
      })
      .finally(() => { if (!controller.signal.aborted) { setDetailLoading(false); setHistoryLoading(false); } });
    return () => controller.abort();
  }, [page, selectedId, reload]);

  useEffect(() => {
    if (page !== 'list') return undefined;
    const controller = new AbortController();
    setOverlapLoading(true);
    api.get('/complaints/overlaps', { signal: controller.signal })
      .then(({ data }) => { setOverlaps(data.overlaps); setOverlapError(''); })
      .catch((error) => {
        if (!controller.signal.aborted) setOverlapError(error.response?.data?.message || 'Potential overlaps could not be loaded.');
      })
      .finally(() => { if (!controller.signal.aborted) setOverlapLoading(false); });
    return () => controller.abort();
  }, [page, overlapReload]);

  useEffect(() => {
    setHistoryLoading(page === 'detail' && Boolean(selectedId));
  }, [page, selectedId, reload]);

  useEffect(() => {
    if (!notificationTarget) return;
    setSelectedId(notificationTarget.id);
    setPage('detail');
    setDetailError('');
    setHistoryError('');
    onNotificationOpened?.();
  }, [notificationTarget?.requestId]);

  const availableCategories = useMemo(() => [...new Set([...options.categories, ...CATEGORIES])].sort((a, b) => a.localeCompare(b)), [options.categories]);
  const availableOfficers = useMemo(() => options.officers.filter((officer) => (
    !form.assigned_bureau || officer.bureau_cell === form.assigned_bureau || officer.role === 'admin'
  )), [options.officers, form.assigned_bureau]);

  function updateFilter(event) {
    const { name, value } = event.target;
    setFilters((current) => ({ ...current, [name]: value }));
  }

  function clearFilters() {
    setFilters(blankFilters);
  }

  function beginCreate() {
    setForm(emptyComplaintForm());
    setFormErrors({});
    setFormError('');
    setPage('create');
  }

  function updateForm(event) {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value, ...(name === 'assigned_bureau' ? { assigned_officer: '' } : {}) }));
    setFormErrors((current) => ({ ...current, [name]: undefined }));
    setFormError('');
  }

  async function submitComplaint(event) {
    event.preventDefault();
    setSaving(true);
    setFormErrors({});
    setFormError('');
    try {
      const payload = { ...form, assigned_officer: form.assigned_officer || null };
      const { data } = await api.post('/complaints', payload);
      setSelectedId(data.complaint.id);
      setPage('detail');
      setReload((value) => value + 1);
      setFilters(blankFilters);
    } catch (error) {
      setFormError(error.response?.data?.message || 'Complaint could not be registered.');
      setFormErrors(error.response?.data?.errors || {});
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(event) {
    event.preventDefault();
    if (!selectedComplaint || statusDraft === selectedComplaint.status) return;
    setStatusSaving(true);
    setStatusError('');
    setStatusMessage('');
    try {
      await api.patch(`/complaints/${selectedComplaint.id}/status`, {
        status: statusDraft,
        remarks: statusRemarks,
        next_action: nextAction,
      });
      setStatusMessage('Complaint status updated.');
      setReload((value) => value + 1);
    } catch (error) {
      setStatusError(error.response?.data?.message || 'Status could not be updated.');
    } finally {
      setStatusSaving(false);
    }
  }

  async function addRemark(event) {
    event.preventDefault();
    if (!selectedComplaint || !remarkDraft.trim()) return;
    setRemarkSaving(true);
    setRemarkError('');
    try {
      await api.post(`/complaints/${selectedComplaint.id}/remarks`, { remarks: remarkDraft });
      setRemarkDraft('');
      setReload((value) => value + 1);
    } catch (error) {
      setRemarkError(error.response?.data?.message || 'Remark could not be recorded.');
    } finally {
      setRemarkSaving(false);
    }
  }

  async function scanOverlaps() {
    setOverlapBusy(true);
    setOverlapError('');
    try {
      const { data } = await api.post('/complaints/overlaps/detect');
      setOverlapError('');
      setOverlapNotice(`${data.detected} new potential ${data.detected === 1 ? 'match' : 'matches'} found.`);
      setOverlapReload((value) => value + 1);
    } catch (error) {
      setOverlapError(error.response?.data?.message || 'Overlap scan could not be completed.');
    } finally {
      setOverlapBusy(false);
    }
  }

  async function startOverlapReview(id) {
    setOverlapBusy(true);
    setOverlapError('');
    try {
      await api.post(`/complaints/overlaps/${id}/start-review`);
      setOverlapNotice('Review started.');
      setOverlapReload((value) => value + 1);
    } catch (error) {
      setOverlapError(error.response?.data?.message || 'Review could not be started.');
    } finally {
      setOverlapBusy(false);
    }
  }

  async function assignCoordinator(event, overlap) {
    event.preventDefault();
    const rawId = coordinatorDrafts[overlap.id] ?? String(overlap.coordinating_officer_id || '');
    setOverlapBusy(true);
    setOverlapError('');
    try {
      await api.patch(`/complaints/overlaps/${overlap.id}/coordinator`, {
        coordinating_officer_id: rawId ? Number(rawId) : null,
      });
      setOverlapNotice(rawId ? 'Coordinating officer assigned.' : 'Coordinating officer cleared.');
      setCoordinatorDrafts((current) => {
        const next = { ...current };
        delete next[overlap.id];
        return next;
      });
      setOverlapReload((value) => value + 1);
    } catch (error) {
      setOverlapError(error.response?.data?.message || 'Coordinating officer could not be assigned.');
    } finally {
      setOverlapBusy(false);
    }
  }

  function updateOverlapDraft(id, field, value) {
    setOverlapDrafts((current) => ({ ...current, [id]: { ...current[id], [field]: value } }));
  }

  async function resolveOverlap(event, id) {
    event.preventDefault();
    const draft = overlapDrafts[id] || {};
    setOverlapBusy(true);
    setOverlapError('');
    try {
      await api.patch(`/complaints/overlaps/${id}`, {
        review_status: draft.review_status,
        resolution_note: draft.resolution_note,
      });
      setOverlapNotice('Decision recorded.');
      setOverlapDrafts((current) => ({ ...current, [id]: { review_status: '', resolution_note: '' } }));
      setOverlapReload((value) => value + 1);
    } catch (error) {
      setOverlapError(error.response?.data?.message || 'Decision could not be recorded.');
    } finally {
      setOverlapBusy(false);
    }
  }

  function selectComplaint(id) {
    setSelectedId(id);
    setDetailError('');
    setStatusMessage('');
    setStatusError('');
    setPage('detail');
  }

  const bureauChoices = options.bureaus.length ? options.bureaus : ['RB', 'PGRC'];

  function renderOverlapCard(overlap) {
    const draft = overlapDrafts[overlap.id] || {};
    const reviewLabel = overlap.review_status === 'legacy_resolved'
      ? 'Legacy resolved · outcome unknown'
      : humanize(overlap.review_status || 'pending_review');
    const interBureau = overlap.bureau_1 !== overlap.bureau_2;
    const coordinatorCanAccessBoth = (officer) => officer.role === 'admin'
      || (officer.role === 'regional_officer' && officer.region
        && officer.region === overlap.region_1 && officer.region === overlap.region_2);
    const coordinatorChoices = options.officers.filter(coordinatorCanAccessBoth);
    const coordinatorValue = coordinatorDrafts[overlap.id] ?? String(overlap.coordinating_officer_id || '');
    const canEditCoordinator = user?.role === 'admin' && interBureau
      && ['pending_review', 'under_review'].includes(overlap.review_status);
    const canActOnReview = canManage && (!interBureau || !overlap.coordinating_officer_id
      || user?.role === 'admin' || Number(overlap.coordinating_officer_id) === Number(user?.id));

    return <article className={`complaint-overlap-item${overlap.is_resolved ? ' is-resolved' : ''}`} key={overlap.id}>
      <div className="complaint-overlap-summary"><span className={`complaint-overlap-state state-${overlap.review_status}`}>{reviewLabel}</span><span className="complaint-overlap-reason">{humanize(overlap.match_reason)}</span></div>
      <div className="complaint-overlap-cases">
        <div><button className="complaint-overlap-case-link" type="button" onClick={() => selectComplaint(overlap.complaint_id_1)}>{overlap.case_id_1}</button><span>{overlap.institution_name_1} · {overlap.bureau_1} · {humanize(overlap.status_1)}</span></div>
        <span className="complaint-overlap-connector" aria-hidden="true">↔</span>
        <div><button className="complaint-overlap-case-link" type="button" onClick={() => selectComplaint(overlap.complaint_id_2)}>{overlap.case_id_2}</button><span>{overlap.institution_name_2} · {overlap.bureau_2} · {humanize(overlap.status_2)}</span></div>
      </div>
      <div className="complaint-overlap-metadata">
        <span>Detected · {formatDateTime(overlap.detected_at)}</span>
        {overlap.review_started_at && <span><strong>Current reviewer · {overlap.review_started_by_name || 'Unknown reviewer'}</strong> · Review started {formatDateTime(overlap.review_started_at)}</span>}
        {overlap.coordinating_officer_id && <span>Coordinating officer · {overlap.coordinating_officer_name || 'Unknown coordinator'}</span>}
        {overlap.resolved_at && <span>Resolved · {overlap.resolved_by_name || 'Unknown resolver'} · {formatDateTime(overlap.resolved_at)}</span>}
        {overlap.resolution_note && <p>Decision note · {overlap.resolution_note}</p>}
      </div>
      {canEditCoordinator && <form className="overlap-coordinator-form" onSubmit={(event) => assignCoordinator(event, overlap)}>
        <label className="ui-label" htmlFor={`coordinator-${overlap.id}`}>Inter-bureau coordinating officer</label>
        <div className="overlap-coordinator-controls">
          <select className="ui-input" id={`coordinator-${overlap.id}`} value={coordinatorValue} onChange={(event) => setCoordinatorDrafts((current) => ({ ...current, [overlap.id]: event.target.value }))}>
            <option value="">No coordinator assigned</option>
            {coordinatorChoices.map((officer) => <option key={officer.id} value={officer.id}>{officer.name} · {humanize(officer.role)}{officer.region ? ` · ${officer.region}` : ''}</option>)}
          </select>
          <button type="submit" className="ui-button-secondary" disabled={overlapBusy || coordinatorValue === String(overlap.coordinating_officer_id || '')}>{overlapBusy ? 'Saving…' : 'Save coordinator'}</button>
        </div>
      </form>}
      {canActOnReview && overlap.review_status === 'pending_review' && <button type="button" className="ui-button-secondary overlap-start-button" disabled={overlapBusy} onClick={() => startOverlapReview(overlap.id)}>Start review</button>}
      {canActOnReview && overlap.review_status === 'under_review' && <form className="overlap-decision-form" onSubmit={(event) => resolveOverlap(event, overlap.id)}>
        <fieldset disabled={overlapBusy}>
          <legend>Review outcome</legend>
          <div className="overlap-outcome-options">
            {[['resolved_related', 'Related complaints'], ['resolved_duplicate', 'Duplicate complaint'], ['resolved_false_positive', 'False positive']].map(([value, label]) => <label key={value}><input type="radio" name={`overlap-outcome-${overlap.id}`} value={value} checked={draft.review_status === value} onChange={(event) => updateOverlapDraft(overlap.id, 'review_status', event.target.value)} required />{label}</label>)}
          </div>
          <label className="ui-label" htmlFor={`overlap-note-${overlap.id}`}>Decision explanation <span aria-hidden="true">*</span></label>
          <textarea className="ui-input complaint-textarea" id={`overlap-note-${overlap.id}`} value={draft.resolution_note || ''} onChange={(event) => updateOverlapDraft(overlap.id, 'resolution_note', event.target.value)} rows={3} maxLength={2000} required />
          <button className="ui-button-primary" type="submit" disabled={!draft.review_status || !draft.resolution_note?.trim()}>Record decision</button>
        </fieldset>
      </form>}
    </article>;
  }

  const pendingOverlaps = overlaps.filter((overlap) => overlap.review_status === 'pending_review');
  const activeOverlaps = overlaps.filter((overlap) => overlap.review_status === 'under_review');
  const resolvedOverlaps = overlaps.filter((overlap) => ['resolved_related', 'resolved_duplicate', 'resolved_false_positive'].includes(overlap.review_status));
  const legacyOverlaps = overlaps.filter((overlap) => overlap.review_status === 'legacy_resolved');

  return (
    <section className="complaint-page" aria-labelledby="complaint-page-title">
      <div className="complaint-page-header">
        <div>
          <p className="institution-kicker">Case register</p>
          <h1 id="complaint-page-title" className="institution-page-title">Complaints</h1>
          <p className="institution-page-intro">Register, review and route institution-related cases across AICTE bureaus and cells.</p>
        </div>
        {canManage && page !== 'create' && <button className="ui-button-primary complaint-primary-action" type="button" onClick={beginCreate}>Register complaint</button>}
      </div>

      {page === 'list' && <>
        <section className="complaint-register ui-surface" aria-labelledby="complaint-list-title">
          <div className="complaint-register-heading">
            <div><h2 id="complaint-list-title">Case register</h2><p>{listLoading ? 'Updating results…' : `${complaints.length} ${complaints.length === 1 ? 'case' : 'cases'}`}</p></div>
            <button type="button" className="complaint-clear-button" onClick={clearFilters} disabled={!Object.values(filters).some(Boolean)}>Clear filters</button>
          </div>

          <div className="complaint-filters" aria-label="Complaint search and filters">
            <div className="complaint-filter-case"><label className="ui-label" htmlFor="filter-case-id">Case ID</label><input className="ui-input" id="filter-case-id" name="case_id" value={filters.case_id} onChange={updateFilter} placeholder="Search case ID" /></div>
            <div><label className="ui-label" htmlFor="filter-institution">Institution</label><select className="ui-input" id="filter-institution" name="institution_id" value={filters.institution_id} onChange={updateFilter}><option value="">All institutions</option>{options.institutions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
            <div><label className="ui-label" htmlFor="filter-bureau">Bureau</label><select className="ui-input" id="filter-bureau" name="bureau" value={filters.bureau} onChange={updateFilter}><option value="">All bureaus</option>{options.bureaus.map((bureau) => <option key={bureau} value={bureau}>{bureau}</option>)}</select></div>
            <div><label className="ui-label" htmlFor="filter-status">Status</label><select className="ui-input" id="filter-status" name="status" value={filters.status} onChange={updateFilter}><option value="">All statuses</option>{STATUSES.map((status) => <option key={status} value={status}>{humanize(status)}</option>)}</select></div>
            <div><label className="ui-label" htmlFor="filter-category">Category</label><select className="ui-input" id="filter-category" name="category" value={filters.category} onChange={updateFilter}><option value="">All categories</option>{availableCategories.map((category) => <option key={category} value={category}>{category}</option>)}</select></div>
            <div><label className="ui-label" htmlFor="filter-date-from">Received from</label><input className="ui-input" id="filter-date-from" name="date_from" type="date" value={filters.date_from} onChange={updateFilter} /></div>
            <div><label className="ui-label" htmlFor="filter-date-to">Received to</label><input className="ui-input" id="filter-date-to" name="date_to" type="date" value={filters.date_to} onChange={updateFilter} /></div>
          </div>

          {listError ? (
            <div className="complaint-state complaint-state-error" role="alert"><p>{listError}</p><button className="complaint-clear-button" onClick={() => setReload((value) => value + 1)} type="button">Retry loading</button></div>
          ) : listLoading ? (
            <div className="complaint-state" role="status" aria-live="polite">Loading complaints…</div>
          ) : complaints.length === 0 ? (
            <div className="complaint-state"><p className="complaint-state-title">No complaints found</p><p>Adjust the filters or register a new complaint.</p></div>
          ) : (
            <div className="complaint-table-wrap">
              <table className="complaint-table">
                <thead><tr><th scope="col">Case ID</th><th scope="col">Institution</th><th scope="col">Category</th><th scope="col">Bureau</th><th scope="col">Received</th><th scope="col">Priority</th><th scope="col">Status</th></tr></thead>
                <tbody>{complaints.map((complaint) => (
                  <tr key={complaint.id}>
                    <td className="complaint-case-id"><button type="button" onClick={() => selectComplaint(complaint.id)}>{complaint.case_id}</button></td>
                    <td><span className="complaint-table-primary">{complaint.institution_name}</span><span className="complaint-table-secondary">{complaint.aicte_id}</span></td>
                    <td>{complaint.category}</td><td>{complaint.assigned_bureau}</td><td>{formatDate(complaint.date_of_receipt)}</td>
                    <td><span className={`complaint-priority priority-${complaint.priority}`}>{complaint.priority}</span></td>
                    <td><StatusLabel status={complaint.status} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
        <section className="complaint-overlap-panel ui-surface" aria-labelledby="complaint-overlaps-title">
          <div className="complaint-register-heading">
            <div><p className="institution-kicker">Human review required</p><h2 id="complaint-overlaps-title">Potential overlaps</h2><p>Matches are signals for review, not confirmed duplicates.</p></div>
            {user?.role === 'admin' && <button type="button" className="ui-button-secondary" onClick={scanOverlaps} disabled={overlapBusy} aria-busy={overlapBusy}>{overlapBusy ? 'Scanning…' : 'Scan active cases'}</button>}
          </div>
          {overlapError && <div className="complaint-state complaint-state-error" role="alert">{overlapError}</div>}
          {overlapNotice && <p className="complaint-success-message" role="status">{overlapNotice}</p>}
          {overlapLoading ? <div className="complaint-state" role="status">Loading potential overlaps…</div>
            : <div className="complaint-overlap-groups">
              <section className="complaint-overlap-group" aria-labelledby="overlap-pending-title">
                <div className="complaint-overlap-group-heading"><h3 id="overlap-pending-title">Pending review</h3><span>{pendingOverlaps.length}</span></div>
                {pendingOverlaps.length ? <div className="complaint-overlap-list">{pendingOverlaps.map(renderOverlapCard)}</div> : <p className="complaint-overlap-empty">No overlaps awaiting review.</p>}
              </section>
              <section className="complaint-overlap-group" aria-labelledby="overlap-active-title">
                <div className="complaint-overlap-group-heading"><h3 id="overlap-active-title">Under review</h3><span>{activeOverlaps.length}</span></div>
                {activeOverlaps.length ? <div className="complaint-overlap-list">{activeOverlaps.map(renderOverlapCard)}</div> : <p className="complaint-overlap-empty">No reviews in progress.</p>}
              </section>
              <section className="complaint-overlap-group" aria-labelledby="overlap-resolved-title">
                <div className="complaint-overlap-group-heading"><h3 id="overlap-resolved-title">Resolved</h3><span>{resolvedOverlaps.length}</span></div>
                {resolvedOverlaps.length ? <div className="complaint-overlap-list">{resolvedOverlaps.map(renderOverlapCard)}</div> : <p className="complaint-overlap-empty">No resolved overlaps.</p>}
              </section>
              <details className="complaint-overlap-group complaint-overlap-legacy">
                <summary><span>Legacy resolved</span><span>{legacyOverlaps.length}</span></summary>
                {legacyOverlaps.length ? <div className="complaint-overlap-list">{legacyOverlaps.map(renderOverlapCard)}</div> : <p className="complaint-overlap-empty">No legacy resolved records.</p>}
              </details>
            </div>}
        </section>
      </>}

      {page === 'create' && (
        <section className="complaint-form-panel ui-surface" aria-labelledby="complaint-form-title">
          <div className="complaint-subpage-heading">
            <div><p className="institution-kicker">New case</p><h2 id="complaint-form-title">Register a complaint</h2><p>Fields marked with an asterisk are required.</p></div>
            <button type="button" className="ui-button-secondary" onClick={() => setPage('list')} disabled={saving}>Back to register</button>
          </div>
          {optionsError && <div className="complaint-state complaint-state-error" role="alert">{optionsError} <button className="complaint-clear-button" type="button" onClick={() => window.location.reload()}>Reload options</button></div>}
          {formError && <div className="complaint-state complaint-state-error" role="alert" aria-live="polite">{formError}</div>}
          <form className="complaint-form" onSubmit={submitComplaint}>
            <div className="complaint-form-field">
              <label className="ui-label" htmlFor="complaint-institution">Institution <span aria-hidden="true">*</span></label>
              <select className="ui-input" id="complaint-institution" name="institution_id" value={form.institution_id} onChange={updateForm} required disabled={optionsLoading} aria-invalid={Boolean(formErrors.institution_id)}>
                <option value="">{optionsLoading ? 'Loading institutions…' : 'Select institution'}</option>{options.institutions.map((institution) => <option key={institution.id} value={institution.id}>{institution.name} · {institution.aicte_id}</option>)}
              </select>{formErrors.institution_id && <p className="complaint-field-error">{formErrors.institution_id}</p>}
            </div>
            <div className="complaint-form-grid">
              <div className="complaint-form-field"><label className="ui-label" htmlFor="complaint-date">Date of receipt <span aria-hidden="true">*</span></label><input className="ui-input" id="complaint-date" name="date_of_receipt" type="date" value={form.date_of_receipt} onChange={updateForm} required aria-invalid={Boolean(formErrors.date_of_receipt)} />{formErrors.date_of_receipt && <p className="complaint-field-error">{formErrors.date_of_receipt}</p>}</div>
              <div className="complaint-form-field"><label className="ui-label" htmlFor="complaint-category">Category <span aria-hidden="true">*</span></label><select className="ui-input" id="complaint-category" name="category" value={form.category} onChange={updateForm} required aria-invalid={Boolean(formErrors.category)}><option value="">Select category</option>{availableCategories.map((category) => <option key={category} value={category}>{category}</option>)}</select>{formErrors.category && <p className="complaint-field-error">{formErrors.category}</p>}</div>
            </div>
            <div className="complaint-form-field"><label className="ui-label" htmlFor="complaint-description">Description <span aria-hidden="true">*</span></label><textarea className="ui-input complaint-textarea" id="complaint-description" name="description" value={form.description} onChange={updateForm} required maxLength={10000} rows={5} aria-invalid={Boolean(formErrors.description)} placeholder="Summarize the matter reported and any relevant context." />{formErrors.description && <p className="complaint-field-error">{formErrors.description}</p>}</div>
            <div className="complaint-form-grid">
              <div className="complaint-form-field"><label className="ui-label" htmlFor="complainant-name">Complainant name</label><input className="ui-input" id="complainant-name" name="complainant_name" value={form.complainant_name} onChange={updateForm} maxLength={255} aria-invalid={Boolean(formErrors.complainant_name)} />{formErrors.complainant_name && <p className="complaint-field-error">{formErrors.complainant_name}</p>}</div>
              <div className="complaint-form-field"><label className="ui-label" htmlFor="complainant-contact">Complainant contact</label><input className="ui-input" id="complainant-contact" name="complainant_contact" type="text" autoComplete="off" value={form.complainant_contact} onChange={updateForm} maxLength={255} aria-invalid={Boolean(formErrors.complainant_contact)} />{formErrors.complainant_contact && <p className="complaint-field-error">{formErrors.complainant_contact}</p>}</div>
            </div>
            <div className="complaint-form-grid">
              <div className="complaint-form-field"><label className="ui-label" htmlFor="assigned-bureau">Assigned bureau <span aria-hidden="true">*</span></label><select className="ui-input" id="assigned-bureau" name="assigned_bureau" value={form.assigned_bureau} onChange={updateForm} required aria-invalid={Boolean(formErrors.assigned_bureau)}><option value="">Select bureau</option>{bureauChoices.map((bureau) => <option key={bureau} value={bureau}>{bureau}</option>)}</select>{formErrors.assigned_bureau && <p className="complaint-field-error">{formErrors.assigned_bureau}</p>}</div>
              <div className="complaint-form-field"><label className="ui-label" htmlFor="assigned-officer">Assigned officer</label><select className="ui-input" id="assigned-officer" name="assigned_officer" value={form.assigned_officer} onChange={updateForm} disabled={!form.assigned_bureau}><option value="">Leave unassigned</option>{availableOfficers.map((officer) => <option key={officer.id} value={officer.id}>{officer.name}{officer.bureau_cell ? ` · ${officer.bureau_cell}` : ''}</option>)}</select>{formErrors.assigned_officer && <p className="complaint-field-error">{formErrors.assigned_officer}</p>}</div>
            </div>
            <div className="complaint-form-grid">
              <div className="complaint-form-field"><label className="ui-label" htmlFor="complaint-priority">Priority</label><select className="ui-input" id="complaint-priority" name="priority" value={form.priority} onChange={updateForm}>{PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority}</option>)}</select>{formErrors.priority && <p className="complaint-field-error">{formErrors.priority}</p>}</div>
              <div className="complaint-form-field"><label className="ui-label" htmlFor="disposal-date">Expected disposal date</label><input className="ui-input" id="disposal-date" name="expected_disposal_date" type="date" value={form.expected_disposal_date} onChange={updateForm} aria-invalid={Boolean(formErrors.expected_disposal_date)} />{formErrors.expected_disposal_date && <p className="complaint-field-error">{formErrors.expected_disposal_date}</p>}</div>
            </div>
            <div className="complaint-form-actions"><button type="button" className="ui-button-secondary" onClick={() => setPage('list')} disabled={saving}>Cancel</button><button type="submit" className="ui-button-primary complaint-save-button" disabled={saving || optionsLoading} aria-busy={saving}>{saving ? 'Registering…' : 'Register complaint'}</button></div>
          </form>
        </section>
      )}

      {page === 'detail' && (
        <section className="complaint-detail-panel ui-surface" aria-labelledby="complaint-detail-title">
          <div className="complaint-subpage-heading">
            <div><p className="institution-kicker">Case record</p><h2 id="complaint-detail-title">Complaint details</h2><p>Review the complaint record and current assignment.</p></div>
            <button type="button" className="ui-button-secondary" onClick={() => setPage('list')}>Back to register</button>
          </div>
          {detailLoading ? <div className="complaint-state" role="status" aria-live="polite">Loading complaint details…</div>
            : detailError ? <div className="complaint-state complaint-state-error" role="alert">{detailError}</div>
              : selectedComplaint ? (
                <>
                  <div className="complaint-detail-topline"><div><p className="complaint-detail-case-id">{selectedComplaint.case_id}</p><h3>{selectedComplaint.institution_name}</h3><p className="complaint-table-secondary">AICTE ID · {selectedComplaint.aicte_id}</p></div><StatusLabel status={selectedComplaint.status} /></div>
                  <div className="complaint-detail-layout">
                    <dl className="complaint-detail-fields">
                      <div><dt>Category</dt><dd>{selectedComplaint.category}</dd></div>
                      <div><dt>Date received</dt><dd>{formatDate(selectedComplaint.date_of_receipt)}</dd></div>
                      <div><dt>Assigned bureau</dt><dd>{selectedComplaint.assigned_bureau}</dd></div>
                      <div><dt>Assigned officer</dt><dd>{selectedComplaint.assigned_officer_name || 'Unassigned'}</dd></div>
                      <div><dt>Priority</dt><dd className={`complaint-priority priority-${selectedComplaint.priority}`}>{selectedComplaint.priority}</dd></div>
                      <div><dt>Expected disposal</dt><dd>{formatDate(selectedComplaint.expected_disposal_date)}</dd></div>
                      <div><dt>Complainant</dt><dd>{selectedComplaint.complainant_name || 'Not provided'}</dd></div>
                      <div><dt>Contact</dt><dd>{selectedComplaint.complainant_contact || 'Not provided'}</dd></div>
                      <div className="complaint-detail-description"><dt>Description</dt><dd>{selectedComplaint.description}</dd></div>
                      {selectedComplaint.last_action && <div><dt>Last action</dt><dd>{selectedComplaint.last_action}</dd></div>}
                      {selectedComplaint.next_action && <div><dt>Next action</dt><dd>{selectedComplaint.next_action}</dd></div>}
                    </dl>
                    {canManage && (
                      <form className="complaint-status-form" onSubmit={updateStatus}>
                        <p className="institution-kicker">Case action</p><h3>Update status</h3>
                        {statusError && <div className="complaint-state-error complaint-inline-message" role="alert">{statusError}</div>}
                        {statusMessage && <p className="complaint-success-message" role="status">{statusMessage}</p>}
                        {selectedComplaint.status === 'disposed' ? <p className="complaint-search-hint">Disposed complaints are closed and cannot be reopened.</p> : (
                          <>
                            <label className="ui-label" htmlFor="next-status">New status</label>
                            <select className="ui-input" id="next-status" value={statusDraft} onChange={(event) => setStatusDraft(event.target.value)}>
                              <option value={selectedComplaint.status}>{humanize(selectedComplaint.status)} (current)</option>
                              {(TRANSITIONS[selectedComplaint.status] || []).map((status) => <option key={status} value={status}>{humanize(status)}</option>)}
                            </select>
                            <label className="ui-label" htmlFor="status-remarks">Action note</label>
                            <textarea className="ui-input complaint-textarea" id="status-remarks" value={statusRemarks} onChange={(event) => setStatusRemarks(event.target.value)} rows={3} maxLength={5000} placeholder="Brief note about the status change (optional)." />
                            <label className="ui-label" htmlFor="status-next-action">Next action</label>
                            <input className="ui-input" id="status-next-action" value={nextAction} onChange={(event) => setNextAction(event.target.value)} maxLength={1000} />
                            <button className="ui-button-primary complaint-save-button" type="submit" disabled={statusSaving || statusDraft === selectedComplaint.status} aria-busy={statusSaving}>{statusSaving ? 'Saving…' : 'Save status'}</button>
                          </>
                        )}
                      </form>
                    )}
                  </div>
                  <section className="complaint-history" aria-labelledby="complaint-history-title">
                    <div className="complaint-history-heading"><div><p className="institution-kicker">Record of actions</p><h3 id="complaint-history-title">Action history</h3></div><span>{history.length} {history.length === 1 ? 'entry' : 'entries'}</span></div>
                    {canManage && <form className="complaint-remark-form" onSubmit={addRemark}>
                      <label className="ui-label" htmlFor="complaint-remark">Add officer remark</label>
                      <div className="complaint-remark-row"><textarea id="complaint-remark" className="ui-input complaint-textarea" value={remarkDraft} onChange={(event) => setRemarkDraft(event.target.value)} rows={2} maxLength={5000} placeholder="Add a note to the case record." required /><button className="ui-button-secondary" type="submit" disabled={remarkSaving || !remarkDraft.trim()}>{remarkSaving ? 'Recording…' : 'Record remark'}</button></div>
                      {remarkError && <p className="complaint-field-error" role="alert">{remarkError}</p>}
                    </form>}
                    {historyLoading ? <div className="complaint-state" role="status">Loading action history…</div>
                      : historyError ? <div className="complaint-state complaint-state-error" role="alert">{historyError}</div>
                        : history.length ? <ol className="complaint-timeline">{history.map((entry) => <li className="complaint-timeline-entry" key={entry.id}>
                          <span className="complaint-timeline-marker" aria-hidden="true" />
                          <div className="complaint-timeline-content"><div className="complaint-timeline-top"><h4>{humanize(entry.action_type)}</h4><time dateTime={entry.performed_at}>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.performed_at))}</time></div>
                            <p>{entry.action_description}</p><p className="complaint-timeline-meta">{entry.performed_by_name || 'System'}{entry.bureau ? ` · ${entry.bureau}` : ''}{entry.new_status ? ` · ${humanize(entry.new_status)}` : ''}</p>
                            {entry.remarks && entry.remarks !== entry.action_description && <blockquote>{entry.remarks}</blockquote>}
                          </div>
                        </li>)}</ol> : <p className="complaint-search-hint">No action history has been recorded.</p>}
                  </section>
                </>
              ) : <div className="complaint-state">Select a complaint from the register.</div>}
        </section>
      )}
    </section>
  );
}
