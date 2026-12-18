import { useEffect, useState } from 'react';
import api from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

const emptyForm = { aicte_id: '', name: '', address: '', region: '', state: '', type: '' };
const regions = ['North', 'South', 'East', 'West', 'Central'];
const institutionTypes = ['Engineering', 'Management', 'Architecture', 'Pharmacy', 'Hotel Management', 'Applied Arts', 'Polytechnic', 'Other'];

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value));
}

export default function InstitutionManagement() {
  const { user } = useAuth();
  const canCreate = user?.role === 'admin';
  const [institutions, setInstitutions] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedInstitution, setSelectedInstitution] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [listError, setListError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setListError('');
      try {
        const { data } = await api.get('/institutions', {
          params: search.trim() ? { search: search.trim() } : {},
          signal: controller.signal,
        });
        setInstitutions(data.institutions);
        setSelectedId((currentId) => data.institutions.some((item) => item.id === currentId)
          ? currentId
          : data.institutions[0]?.id ?? null);
      } catch (error) {
        if (!controller.signal.aborted) setListError(error.response?.data?.message || 'Institutions could not be loaded. Check your connection and try again.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, search ? 220 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, refresh]);

  useEffect(() => {
    if (!selectedId) {
      setSelectedInstitution(null);
      setDetailError('');
      setDetailLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError('');
    api.get(`/institutions/${selectedId}`, { signal: controller.signal })
      .then(({ data }) => setSelectedInstitution(data.institution))
      .catch((error) => {
        if (!controller.signal.aborted) setDetailError(error.response?.data?.message || 'Institution details could not be loaded.');
      })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selectedId]);

  function openForm() {
    setForm(emptyForm);
    setFieldErrors({});
    setFormError('');
    setFormOpen(true);
  }

  function closeForm() {
    if (!saving) setFormOpen(false);
  }

  function updateField(event) {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
    setFieldErrors((current) => ({ ...current, [name]: undefined }));
  }

  async function submitInstitution(event) {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    setFieldErrors({});
    try {
      const { data } = await api.post('/institutions', form);
      setInstitutions((current) => [...current.filter((item) => item.id !== data.institution.id), data.institution]
        .sort((left, right) => left.name.localeCompare(right.name)));
      setSelectedId(data.institution.id);
      setFormOpen(false);
      setForm(emptyForm);
      setSearch('');
    } catch (error) {
      setFormError(error.response?.data?.message || 'Institution could not be saved. Check your connection and try again.');
      setFieldErrors(error.response?.data?.errors || {});
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="institutions" className="institution-page" aria-labelledby="institution-page-title">
      <div className="institution-page-header">
        <div>
          <p className="institution-kicker">Institution register</p>
          <h1 id="institution-page-title" className="institution-page-title">Institutions</h1>
          <p className="institution-page-intro">Browse registered institutions and maintain their AICTE reference details.</p>
        </div>
        {canCreate && <button type="button" className="ui-button-primary institution-add-button" onClick={openForm}>Add institution</button>}
      </div>

      <div className="institution-workspace">
        <section className="institution-list" aria-labelledby="institution-list-title">
          <div className="institution-list-heading">
            <div>
              <h2 id="institution-list-title">Registered institutions</h2>
              <p>{loading ? 'Loading register…' : `${institutions.length} ${institutions.length === 1 ? 'record' : 'records'}`}</p>
            </div>
          </div>

          <div className="institution-search-block">
            <label className="ui-label" htmlFor="institution-search">Search register</label>
            <input
              className="ui-input"
              id="institution-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or AICTE ID"
              autoComplete="off"
            />
            <p className="institution-search-hint">Search by institution name or AICTE ID.</p>
          </div>

          {listError ? (
            <div className="institution-state institution-state-error" role="alert">
              <p>{listError}</p>
              <button type="button" className="institution-text-button" onClick={() => setRefresh((value) => value + 1)}>Retry loading</button>
            </div>
          ) : loading ? (
            <div className="institution-state" role="status" aria-live="polite">Loading institutions…</div>
          ) : institutions.length === 0 ? (
            <div className="institution-state">
              <p className="institution-state-title">No institutions found</p>
              <p>Try another name or AICTE ID{canCreate ? ', or add a new institution.' : '.'}</p>
            </div>
          ) : (
            <div className="institution-table-wrap">
              <table className="institution-table">
                <thead><tr><th scope="col">AICTE ID</th><th scope="col">Institution</th><th scope="col">Region</th></tr></thead>
                <tbody>
                  {institutions.map((institution) => (
                    <tr key={institution.id} className={institution.id === selectedId ? 'is-selected' : undefined}>
                      <td className="institution-id">{institution.aicte_id}</td>
                      <td>
                        <button
                          type="button"
                          className="institution-name-button"
                          onClick={() => { setFormOpen(false); setSelectedId(institution.id); }}
                          aria-current={institution.id === selectedId ? 'true' : undefined}
                        >{institution.name}</button>
                      </td>
                      <td>{institution.region || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="institution-record" aria-labelledby="institution-record-title">
          {formOpen && canCreate ? (
            <>
              <div className="institution-record-heading">
                <p className="institution-kicker">New record</p>
                <h2 id="institution-record-title">Add institution</h2>
                <p>Enter the institution’s permanent AICTE reference and available details.</p>
              </div>
              {formError && <div className="institution-form-error" role="alert" aria-live="polite">{formError}</div>}
              <form className="institution-form" onSubmit={submitInstitution} noValidate>
                <div>
                  <label className="ui-label" htmlFor="aicte-id">AICTE ID <span aria-hidden="true">*</span></label>
                  <input className="ui-input" id="aicte-id" name="aicte_id" value={form.aicte_id} onChange={updateField} required maxLength={100} aria-invalid={Boolean(fieldErrors.aicte_id)} aria-describedby={fieldErrors.aicte_id ? 'aicte-id-error' : 'aicte-id-hint'} placeholder="e.g. 1-123456789" />
                  <p id={fieldErrors.aicte_id ? 'aicte-id-error' : 'aicte-id-hint'} className={fieldErrors.aicte_id ? 'institution-field-error' : 'institution-search-hint'}>{fieldErrors.aicte_id || 'Use the permanent ID assigned by AICTE.'}</p>
                </div>
                <div>
                  <label className="ui-label" htmlFor="institution-name">Institution name <span aria-hidden="true">*</span></label>
                  <input className="ui-input" id="institution-name" name="name" value={form.name} onChange={updateField} required maxLength={255} aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? 'institution-name-error' : undefined} />
                  {fieldErrors.name && <p id="institution-name-error" className="institution-field-error">{fieldErrors.name}</p>}
                </div>
                <div className="institution-form-pair">
                  <div>
                    <label className="ui-label" htmlFor="institution-region">Region</label>
                    <select className="ui-input" id="institution-region" name="region" value={form.region} onChange={updateField}>
                      <option value="">Select region</option>{regions.map((region) => <option key={region} value={region}>{region}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="ui-label" htmlFor="institution-state">State</label>
                    <input className="ui-input" id="institution-state" name="state" value={form.state} onChange={updateField} maxLength={100} placeholder="State or UT" />
                  </div>
                </div>
                <div>
                  <label className="ui-label" htmlFor="institution-type">Institution type</label>
                  <select className="ui-input" id="institution-type" name="type" value={form.type} onChange={updateField}>
                    <option value="">Select type</option>{institutionTypes.map((type) => <option key={type} value={type}>{type}</option>)}
                  </select>
                </div>
                <div>
                  <label className="ui-label" htmlFor="institution-address">Address</label>
                  <textarea className="ui-input institution-address-input" id="institution-address" name="address" value={form.address} onChange={updateField} maxLength={5000} rows={3} />
                </div>
                <div className="institution-form-actions">
                  <button className="ui-button-secondary" type="button" onClick={closeForm} disabled={saving}>Cancel</button>
                  <button className="ui-button-primary institution-save-button" type="submit" disabled={saving} aria-busy={saving}>{saving ? 'Saving…' : 'Save institution'}</button>
                </div>
              </form>
            </>
          ) : (
            <>
              <div className="institution-record-heading">
                <p className="institution-kicker">Selected record</p>
                <h2 id="institution-record-title">Institution details</h2>
              </div>
              {detailLoading ? (
                <div className="institution-state" role="status" aria-live="polite">Loading institution details…</div>
              ) : detailError ? (
                <div className="institution-state institution-state-error" role="alert">{detailError}</div>
              ) : selectedInstitution ? (
                <div className="institution-details">
                  <p className="institution-detail-id">AICTE ID · {selectedInstitution.aicte_id}</p>
                  <h3>{selectedInstitution.name}</h3>
                  <dl>
                    <div><dt>Region</dt><dd>{selectedInstitution.region || 'Not recorded'}</dd></div>
                    <div><dt>State / UT</dt><dd>{selectedInstitution.state || 'Not recorded'}</dd></div>
                    <div><dt>Institution type</dt><dd>{selectedInstitution.type || 'Not recorded'}</dd></div>
                    <div><dt>Address</dt><dd>{selectedInstitution.address || 'Not recorded'}</dd></div>
                    <div><dt>Added to register</dt><dd>{formatDate(selectedInstitution.created_at)}</dd></div>
                  </dl>
                </div>
              ) : (
                <div className="institution-state"><p className="institution-state-title">Select an institution</p><p>Choose a record from the register to view its details.</p></div>
              )}
            </>
          )}
        </section>
      </div>
    </section>
  );
}
