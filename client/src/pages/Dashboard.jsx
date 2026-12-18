import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import api from '../api/client.js';

const STATUS_COLORS = {
  pending: '#a87519',
  under_process: '#17675b',
  transferred: '#527d72',
  escalated: '#9b3f2b',
  disposed: '#71817b',
};
const PRIORITY_COLORS = { low: '#789388', normal: '#17675b', high: '#a87519', urgent: '#9b3f2b' };

function humanize(value = '') {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function SummaryCard({ label, value, tone = 'forest', note }) {
  return (
    <article className={`dashboard-summary-card tone-${tone}`}>
      <p>{label}</p>
      <strong>{value}</strong>
      <span>{note}</span>
    </article>
  );
}

function BreakdownChart({ title, description, data, nameKey, colorMap, color = '#17675b' }) {
  const chartData = data.map((item) => ({ ...item, label: humanize(item[nameKey]) }));
  const chartHeight = Math.max(210, chartData.length * 42 + 48);
  const hasValues = chartData.some((item) => item.count > 0);

  return (
    <section className="dashboard-chart-panel ui-surface" aria-label={title}>
      <div className="dashboard-chart-heading">
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {hasValues ? (
        <div className="dashboard-chart" role="img" aria-label={`${title}: ${chartData.map((item) => `${item.label}, ${item.count}`).join('; ')}`}>
          <ResponsiveContainer width="100%" height={chartHeight}>
            <BarChart data={chartData} layout="vertical" margin={{ top: 8, right: 20, bottom: 4, left: 6 }}>
              <CartesianGrid horizontal={false} stroke="#e6ebe6" />
              <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#5e6d68', fontSize: 12 }} />
              <YAxis type="category" dataKey="label" width={112} axisLine={false} tickLine={false} tick={{ fill: '#1d302d', fontSize: 12 }} />
              <Tooltip
                cursor={{ fill: '#f1f4ef' }}
                formatter={(value) => [value, 'Complaints']}
                labelFormatter={(label) => label}
                contentStyle={{ border: '1px solid #d5ddd7', borderRadius: 2, boxShadow: 'none' }}
              />
              <Bar dataKey="count" name="Complaints" barSize={19} radius={[0, 2, 2, 0]}>
                {chartData.map((item) => <Cell key={item[nameKey]} fill={colorMap?.[item[nameKey]] || color} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="dashboard-chart-empty" role="status">No complaints to display for this breakdown.</div>
      )}
    </section>
  );
}

function DashboardLoading() {
  return <div className="dashboard-state" role="status" aria-live="polite">Loading dashboard summary…</div>;
}

export default function Dashboard() {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.get('/dashboard/summary', { signal: controller.signal })
      .then(({ data }) => setSummary(data.summary))
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(requestError.response?.data?.message || 'Dashboard summary could not be loaded.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);

  const summaryCards = summary ? [
    { label: 'Total complaints', value: summary.total_complaints, tone: 'forest', note: 'Cases in your visible register' },
    { label: 'Active complaints', value: summary.active_complaints, tone: 'forest', note: 'All cases not yet disposed' },
    { label: 'Disposed', value: summary.disposed_complaints, tone: 'neutral', note: 'Closed case records' },
    { label: 'Due within 7 days', value: summary.due_within_7_days, tone: 'amber', note: 'Including deadlines today' },
    { label: 'Overdue', value: summary.overdue_complaints, tone: 'alert', note: 'Deadline has passed' },
  ] : [];

  return (
    <section className="dashboard-page" aria-labelledby="dashboard-title">
      <div className="dashboard-page-header">
        <div>
          <p className="institution-kicker">Institutional case monitoring </p>
          <h1 id="dashboard-title" className="institution-page-title">Dashboard</h1>
          <p className="institution-page-intro">A current view of complaint volume, bureau distribution and disposal deadlines across your authorized scope.</p>
        </div>
        <button className="ui-button-secondary dashboard-refresh" type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading} aria-busy={loading}>
          {loading ? 'Refreshing…' : 'Refresh summary'}
        </button>
      </div>

      {error && <div className="dashboard-error" role="alert"><span>{error}</span><button type="button" onClick={() => setRefresh((value) => value + 1)}>Try again</button></div>}
      {loading && !summary ? <DashboardLoading /> : summary && <>
        <section className="dashboard-summary-grid" aria-label="Complaint summary">
          {summaryCards.map((card) => <SummaryCard key={card.label} {...card} />)}
        </section>
        <div className="dashboard-chart-grid">
          <BreakdownChart title="Complaints by status" description="Current stage across all visible cases." data={summary.status_breakdown || []} nameKey="status" colorMap={STATUS_COLORS} />
          <BreakdownChart title="Bureau distribution" description="Cases assigned to each bureau or cell." data={summary.bureau_breakdown || []} nameKey="bureau" />
          <BreakdownChart title="Complaints by priority" description="Workload grouped by recorded priority." data={summary.priority_breakdown || []} nameKey="priority" colorMap={PRIORITY_COLORS} />
        </div>
      </>}
    </section>
  );
}
