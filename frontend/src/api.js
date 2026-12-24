const configuredApiBase = import.meta.env.VITE_API_BASE_URL?.trim();
const API_BASE = (
  configuredApiBase ||
  'https://hostel-management-v1d9.onrender.com/api'
).replace(/\/+$/, '');

export function getToken() {
  return localStorage.getItem('hostelhub_token');
}

export function setToken(token) {
  if (token) localStorage.setItem('hostelhub_token', token);
  else localStorage.removeItem('hostelhub_token');
}

export async function apiFetch(path, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401) {
    setToken(null);
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }

  if (!res.ok) {
    throw new Error(data.error || data.message || `Request failed (${res.status})`);
  }
  return data;
}

export async function downloadCsvReport(path, filename) {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error('Failed to download report');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function formatINR(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
}


export function subscribeToRealtimeEvents(handlers = {}) {
  const token = getToken();
  if (!token) return () => {};

  const es = new EventSource(`${API_BASE}/events/stream?token=${encodeURIComponent(token)}`);

  if (handlers.onConnected) {
    es.addEventListener('connected', (e) => {
      try {
        handlers.onConnected(JSON.parse(e.data));
      } catch {}
    });
  }
  if (handlers.onNotification) {
    es.addEventListener('notification', (e) => {
      try {
        handlers.onNotification(JSON.parse(e.data));
      } catch {}
    });
  }
  if (handlers.onPaymentCompleted) {
    es.addEventListener('payment_completed', (e) => {
      try {
        handlers.onPaymentCompleted(JSON.parse(e.data));
      } catch {}
    });
  }
  if (handlers.onAdminUpdate) {
    es.addEventListener('admin_update', (e) => {
      try {
        handlers.onAdminUpdate(JSON.parse(e.data));
      } catch {}
    });
  }
  if (handlers.onGateScan) {
    es.addEventListener('gate_scan', (e) => {
      try {
        handlers.onGateScan(JSON.parse(e.data));
      } catch {}
    });
  }

  return () => es.close();
}
