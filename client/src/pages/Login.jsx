import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email, password);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to sign in. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-shell">
      <header className="login-header">
        <a className="login-brand" href="#main-content" aria-label="AICTE Complaint Monitoring home">
          <span className="login-brand-mark" aria-hidden="true">A</span>
          <span>
            <span className="login-brand-name">AICTE</span>
            <span className="login-brand-subtitle">Complaint Monitoring</span>
          </span>
        </a>
        <div className="login-header-meta" aria-label="Portal information">
          <span>Institutional case platform</span>
          <span></span>
        </div>
      </header>

      <div id="main-content" className="login-layout">
        <section className="login-intro" aria-labelledby="login-page-title">
          <p className="login-kicker">Complaint oversight · AICTE</p>
          <h1 id="login-page-title" className="login-title">A clear record for every case.</h1>
          <p className="login-description">
            A secure working space for authorized officers to review, coordinate and follow institution complaints across bureaus and cells.
          </p>
          <div className="login-intro-note">
            <strong aria-hidden="true">01</strong>
            <span>For authorized AICTE officers and administrators</span>
          </div>
        </section>

        <section className="login-form-panel" aria-labelledby="sign-in-title">
          <p className="login-form-kicker">Secure access</p>
          <h2 id="sign-in-title" className="login-form-title">Sign in</h2>
          <p className="login-form-description">Enter your assigned account details to continue.</p>

          {error && <div className="login-error mt-6" role="alert" aria-live="polite">{error}</div>}

          <form className="login-form" onSubmit={handleSubmit}>
            <div>
              <label className="ui-label" htmlFor="email">Email address</label>
              <input
                className="ui-input"
                id="email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck="false"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@aicte.in"
              />
            </div>
            <div>
              <label className="ui-label" htmlFor="password">Password</label>
              <input
                className="ui-input"
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Enter your password"
              />
            </div>
            <button className="ui-button-primary" type="submit" disabled={submitting} aria-busy={submitting}>
              {submitting ? 'Signing in…' : 'Continue to dashboard'}
            </button>
          </form>

          <p className="login-access-note">Access is restricted to authorized personnel. If you need assistance, contact your system administrator.</p>
        </section>
      </div>
    </main>
  );
}
