import { useState } from 'react';
import { Building2, Lock, User, ShieldCheck, GraduationCap, Sparkles, ArrowRight } from 'lucide-react';
import { apiFetch, setToken } from '../api';

export default function LoginPage({ onLogin }) {
  const [role, setRole] = useState('student');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Please enter both username and password.');
      return;
    }
    if (role === 'student' && username.trim().includes('@') && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(username.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          role,
          username: username.trim(),
          password,
        }),
      });
      setToken(data.token);
      onLogin(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function switchRole(nextRole) {
    setRole(nextRole);
    setUsername('');
    setPassword('');
    setError('');
  }

  return (
    <main className="login-page">
      <section className="login-showcase" aria-label="HostelHub overview">
        <div className="login-showcase-glow login-glow-one" />
        <div className="login-showcase-glow login-glow-two" />
        <div className="login-showcase-grid" />
        <div className="login-brand-row">
          <div className="login-brand-mark"><Building2 size={23} /></div>
          <div>
            <strong>HostelHub</strong>
            <span>Residence OS</span>
          </div>
        </div>
        <div className="login-showcase-copy">
          <div className="login-eyebrow"><Sparkles size={14} /> Smart campus living</div>
          <h1>Your hostel,<br />beautifully managed.</h1>
          <p>One secure workspace for resident services, operations, payments, and instant communication.</p>
        </div>
        <div className="login-stats">
          <div><strong>24/7</strong><span>Resident support</span></div>
          <div><strong>Live</strong><span>Operations status</span></div>
          <div><strong>Secure</strong><span>Role access</span></div>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <div className="login-mobile-brand">
            <div className="login-brand-mark"><Building2 size={21} /></div>
            <strong>HostelHub</strong>
          </div>
          <div className="login-heading">
            <span className="login-kicker">Welcome back</span>
            <h2>Sign in to your account</h2>
            <p>Choose your role and continue to the portal.</p>
          </div>

          <div className="login-role-switch" role="tablist" aria-label="Login role">
            <button type="button" className={role === 'student' ? 'active' : ''} onClick={() => switchRole('student')}>
              <GraduationCap size={17} /> Student
            </button>
            <button type="button" className={role === 'admin' ? 'active' : ''} onClick={() => switchRole('admin')}>
              <ShieldCheck size={17} /> Administrator
            </button>
          </div>

          {error && <div className="alert alert-error login-alert">{error}</div>}

          <form onSubmit={handleSubmit} autoComplete="off">
            <div className="field login-field">
              <label>{role === 'admin' ? 'Admin username' : 'Student ID or email'}</label>
              <div className="login-input-wrap">
                <User size={17} />
                <input
                  className="input"
                  type="text"
                  required
                  placeholder={role === 'admin' ? 'Enter admin username' : 'e.g. CS2024001'}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
            </div>

            <div className="field login-field">
              <label>Password</label>
              <div className="login-input-wrap">
                <Lock size={17} />
                <input
                  className="input"
                  type="password"
                  required
                  minLength={8}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            <button className="login-submit" type="submit" disabled={loading}>
              <span>{loading ? 'Verifying credentials...' : `Enter ${role === 'admin' ? 'admin' : 'student'} portal`}</span>
              {!loading && <ArrowRight size={18} />}
            </button>
          </form>

          <p className="login-security">Protected role-based authentication</p>
        </div>
      </section>
    </main>
  );
}
