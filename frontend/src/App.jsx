import { useEffect, useState } from 'react';
import { apiFetch, getToken, setToken } from './api';
import LoginPage from './components/LoginPage';
import AdminPortal from './components/AdminPortal';
import StudentPortal from './components/StudentPortal';

export default function App() {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    async function restore() {
      if (!getToken()) {
        setChecking(false);
        return;
      }
      try {
        const data = await apiFetch('/auth/me');
        setSession(data);
      } catch {
        setToken(null);
      } finally {
        setChecking(false);
      }
    }
    restore();
  }, []);

  function handleLogout() {
    setToken(null);
    setSession(null);
  }

  if (checking) {
    return (
      <div className="app-loading">
        <div className="app-loading-mark" />
        <div className="app-loading-name">HostelHub</div>
        <div className="app-loading-bar"><span /></div>
      </div>
    );
  }

  if (!session?.user) {
    return <LoginPage onLogin={(data) => setSession(data)} />;
  }

  if (session.user.role === 'admin') {
    return <AdminPortal user={session.user} onLogout={handleLogout} />;
  }

  return <StudentPortal user={session.user} onLogout={handleLogout} />;
}

