import { lazy, Suspense, useRef, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import NotificationCentre from './components/NotificationCentre.jsx';
import ComplaintManagement from './pages/ComplaintManagement.jsx';
import InstitutionManagement from './pages/InstitutionManagement.jsx';
import Login from './pages/Login.jsx';

const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));

function AuthenticatedHome() {
  const { user, loading, logout } = useAuth();
  const [section, setSection] = useState('dashboard');
  const [notificationTarget, setNotificationTarget] = useState(null);
  const notificationRequestRef = useRef(0);

  function openComplaintFromNotification(id) {
    notificationRequestRef.current += 1;
    setSection('complaints');
    setNotificationTarget({ id, requestId: notificationRequestRef.current });
  }

  if (loading) {
    return <main className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">Restoring your session…</main>;
  }
  if (!user) return <Login />;

  return (
    <main className="app-shell">
      <header className="app-header">
        <button className="login-brand" type="button" onClick={() => setSection('dashboard')} aria-label="AICTE Complaint Monitoring">
          <span className="login-brand-mark" aria-hidden="true">A</span>
          <span><span className="login-brand-name">AICTE</span><span className="login-brand-subtitle">Complaint Monitoring</span></span>
        </button>
        <nav className="app-navigation" aria-label="Main navigation">
          <button type="button" className={section === 'dashboard' ? 'is-current' : undefined} aria-current={section === 'dashboard' ? 'page' : undefined} onClick={() => setSection('dashboard')}>Dashboard</button>
          <button type="button" className={section === 'complaints' ? 'is-current' : undefined} aria-current={section === 'complaints' ? 'page' : undefined} onClick={() => setSection('complaints')}>Complaints</button>
          <button type="button" className={section === 'institutions' ? 'is-current' : undefined} aria-current={section === 'institutions' ? 'page' : undefined} onClick={() => setSection('institutions')}>Institutions</button>
        </nav>
        <div className="app-account">
          <NotificationCentre onOpenComplaint={openComplaintFromNotification} />
          <span className="app-account-name">{user.name}</span>
          <button className="ui-button-secondary" type="button" onClick={logout}>Sign out</button>
        </div>
      </header>
      {section === 'dashboard' ? <Suspense fallback={<div className="dashboard-state" role="status">Loading dashboard…</div>}><Dashboard /></Suspense> : section === 'complaints' ? <ComplaintManagement notificationTarget={notificationTarget} onNotificationOpened={() => setNotificationTarget(null)} /> : <InstitutionManagement />}
    </main>
  );
}

export default function App() {
  return <AuthProvider><AuthenticatedHome /></AuthProvider>;
}
