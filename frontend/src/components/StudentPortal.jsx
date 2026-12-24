import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  QrCode,
  Bell,
  MessageSquareWarning,
  CalendarCheck,
  Utensils,
  LogOut,
  Building2,
  CheckCircle2,
  Printer,
  X,
  ShieldCheck,
  Sparkles,
  BedDouble,
  Copy,
  ArrowRight,
  Clock,
  IndianRupee,
  DoorOpen,
  Users,
} from 'lucide-react';
import { apiFetch, formatINR, subscribeToRealtimeEvents } from '../api';
import '../student-portal.css';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'fees', label: 'Fees & QR', icon: QrCode },
  { id: 'leaves', label: 'Leave & Gate QR', icon: CalendarCheck },
  { id: 'complaints', label: 'Complaints', icon: MessageSquareWarning },
  { id: 'mess', label: 'Mess & Visitors', icon: Utensils },
  { id: 'notifications', label: 'Notices', icon: Bell },
];

function statusBadge(status) {
  const map = {
    paid: 'badge-success',
    approved: 'badge-success',
    resolved: 'badge-success',
    pending: 'badge-warning',
    in_progress: 'badge-warning',
    overdue: 'badge-danger',
    rejected: 'badge-danger',
    open: 'badge-danger',
  };
  return <span className={`badge ${map[status] || 'badge-neutral'}`}>{status?.replace('_', ' ')}</span>;
}

function getGreetingIST() {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }).format(new Date())
  );
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function getTodayNameIST() {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'long' }).format(new Date());
}

function initials(name = '') {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

export default function StudentPortal({ user, onLogout }) {
  const [tab, setTab] = useState('dashboard');
  const [toast, setToast] = useState(null);
  const [dash, setDash] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [payments, setPayments] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [visitors, setVisitors] = useState([]);
  const [messMenu, setMessMenu] = useState([]);
  const [gatePass, setGatePass] = useState(null);

  const [feeFilter, setFeeFilter] = useState('all');
  const [notifFilter, setNotifFilter] = useState('all');
  const [payModal, setPayModal] = useState(null);
  const [receiptModal, setReceiptModal] = useState(null);
  const [qrZoomModal, setQrZoomModal] = useState(false);

  function notify(message, type = 'success') {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  }

  async function loadAll() {
    try {
      const [d, inv, pay, n, c, l, v, m, gp] = await Promise.all([
        apiFetch('/student/dashboard'),
        apiFetch('/student/invoices'),
        apiFetch('/student/payments'),
        apiFetch('/student/notifications'),
        apiFetch('/student/complaints'),
        apiFetch('/student/leaves'),
        apiFetch('/student/visitors'),
        apiFetch('/student/mess'),
        apiFetch('/student/gate-pass'),
      ]);
      setDash(d);
      setInvoices(inv.invoices);
      setPayments(pay.payments);
      setNotifications(n.notifications);
      setComplaints(c.complaints);
      setLeaves(l.leaves);
      setVisitors(v.visitors);
      setMessMenu(m.menu);
      setGatePass(gp);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  useEffect(() => {
    loadAll();
    const unsubscribe = subscribeToRealtimeEvents({
      onNotification: (n) => {
        notify(`${n.title}: ${n.message}`);
        loadAll();
      },
      onPaymentCompleted: (evt) => {
        setPayModal((curr) => (curr && curr.invoice.id === evt.invoiceId ? null : curr));
        notify(`Payment verified! Receipt ${evt.payment?.receipt_number || ''} generated and pending fee cleared.`);
        loadAll();
      },
      onGateScan: (evt) => {
        notify(`Gate ${evt.direction === 'out' ? 'Check-Out' : 'Check-In'} recorded at ${evt.recordedAt}`);
        loadAll();
      },
    });
    return unsubscribe;
  }, []);

  async function openQrPayment(invoice) {
    try {
      const qr = await apiFetch(`/student/invoices/${invoice.id}/qr`, { method: 'POST' });
      setPayModal({ invoice, qr, method: 'upi_qr', utr: '', processing: false });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function submitPaymentUtr() {
    if (!payModal) return;
    const utr = String(payModal.utr || '').trim().replace(/[^A-Za-z0-9]/g, '');
    if (!/^[A-Za-z0-9]{12,22}$/.test(utr)) {
      notify('Enter a valid 12 to 22 character UTR / transaction reference', 'error');
      return;
    }
    setPayModal((prev) => ({ ...prev, processing: true }));
    try {
      const submitted = await apiFetch('/student/payments/submit-utr', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: payModal.invoice.id,
          utr,
          method: payModal.method,
        }),
      });
      setPayModal(null);
      notify(submitted.message);
      loadAll();
    } catch (err) {
      setPayModal((prev) => ({ ...prev, processing: false }));
      notify(err.message, 'error');
    }
  }

  async function markNotifRead(id) {
    try {
      const res = await apiFetch(`/student/notifications/${id}/read`, { method: 'PATCH' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
      setDash((prev) =>
        prev ? { ...prev, unreadNotifications: res.unreadNotifications ?? Math.max(0, prev.unreadNotifications - 1) } : prev
      );
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function markAllRead() {
    try {
      await apiFetch('/student/notifications/read-all', { method: 'PATCH' });
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      setDash((prev) => (prev ? { ...prev, unreadNotifications: 0 } : prev));
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  const student = dash?.student;
  const todayName = getTodayNameIST();
  const todayMenu = messMenu.find((m) => m.day_of_week.toLowerCase() === todayName.toLowerCase()) || messMenu[0];

  const filteredInvoices = invoices.filter((i) => {
    if (feeFilter === 'pending') return i.status !== 'paid';
    if (feeFilter === 'paid') return i.status === 'paid';
    return true;
  });

  const filteredNotifs = notifications.filter((n) => {
    if (notifFilter === 'unread') return !n.is_read;
    if (notifFilter === 'fee') return n.type === 'fee_reminder' || n.type === 'payment';
    if (notifFilter === 'announcement') return n.type === 'announcement';
    return true;
  });

  return (
    <div className="sp-root">
      <header className="sp-topbar">
        <div className="sp-topbar-inner">
          <div className="sp-brand">
            <div className="sp-brand-mark">
              <Building2 size={20} />
            </div>
            <div>
              <div className="sp-brand-name">HostelHub</div>
              <div className="sp-brand-tag">Student Residency</div>
            </div>
          </div>

          <nav className="sp-nav-pills">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const badge =
                item.id === 'notifications' && dash?.unreadNotifications > 0 ? dash.unreadNotifications : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`sp-nav-pill ${tab === item.id ? 'active' : ''}`}
                  onClick={() => setTab(item.id)}
                  title={item.label}
                >
                  <Icon size={15} />
                  <span>{item.label}</span>
                  {badge !== null && <span className="sp-pill-count">{badge}</span>}
                </button>
              );
            })}
          </nav>

          <div className="sp-topbar-right">
            {gatePass && (
              <span
                className={`sp-status-chip ${
                  gatePass.currentStatus === 'inside' ? 'sp-status-inside' : 'sp-status-outside'
                }`}
              >
                <span className="sp-pulse-dot" />
                {gatePass.currentStatus === 'inside' ? 'Inside Hostel' : 'Outside Hostel'}
              </span>
            )}
            <div className="sp-avatar-btn" title={student?.student_code || user.email}>
              <span className="sp-avatar">{initials(user.name)}</span>
              <span>{student?.student_code || user.name.split(' ')[0]}</span>
            </div>
            <button type="button" className="sp-btn sp-btn-sand sp-btn-sm" onClick={onLogout} title="Sign Out">
              <LogOut size={14} /> Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="sp-container" key={tab}>
        {toast && (
          <div className={`sp-toast ${toast.type === 'error' ? 'sp-toast-error' : 'sp-toast-success'}`}>
            <Sparkles size={16} />
            <span>{toast.message}</span>
          </div>
        )}

        {tab === 'dashboard' && dash && (
          <>
            <section className="sdo-command">
              <div className="sdo-command-main">
                <div className="sdo-avatar">{initials(student.name)}</div>
                <div>
                  <span className="sdo-kicker">{todayName} · Student residence</span>
                  <h1>{getGreetingIST()}, {student.name.split(' ')[0]}</h1>
                  <p>{student.student_code} · {student.branch} · Year {student.year}</p>
                </div>
              </div>
              <div className="sdo-command-actions">
                {gatePass && (
                  <button type="button" onClick={() => setQrZoomModal(true)}><QrCode size={15} /> Gate pass</button>
                )}
                {dash.feeSummary.nextDueInvoice ? (
                  <button type="button" className="pay" onClick={() => openQrPayment(dash.feeSummary.nextDueInvoice)}>
                    <QrCode size={15} /> Pay {formatINR(dash.feeSummary.nextDueInvoice.amount)}
                  </button>
                ) : (
                  <span className="sdo-cleared"><CheckCircle2 size={15} /> Fees cleared</span>
                )}
              </div>
            </section>

            {dash.feeSummary.overdueCount > 0 && (
              <button type="button" className="sdo-alert" onClick={() => setTab('fees')}>
                <Bell size={16} />
                <div><strong>{dash.feeSummary.overdueCount} overdue invoice{dash.feeSummary.overdueCount > 1 ? 's' : ''}</strong><span>{formatINR(dash.feeSummary.pendingTotal)} is pending</span></div>
                <ArrowRight size={15} />
              </button>
            )}

            <section className="sdo-status-grid">
              <button type="button" className="sdo-status-card" onClick={() => setTab('fees')}>
                <span className="sdo-status-icon"><IndianRupee size={18} /></span>
                <div><small>Pending balance</small><strong>{formatINR(dash.feeSummary.pendingTotal)}</strong></div>
                <ArrowRight size={14} />
              </button>
              <button type="button" className="sdo-status-card" onClick={() => setTab('notifications')}>
                <span className="sdo-status-icon amber"><Bell size={18} /></span>
                <div><small>Unread notices</small><strong>{dash.unreadNotifications}</strong></div>
                <ArrowRight size={14} />
              </button>
              <button type="button" className="sdo-status-card" onClick={() => setTab('complaints')}>
                <span className="sdo-status-icon rose"><MessageSquareWarning size={18} /></span>
                <div><small>Open complaints</small><strong>{dash.openComplaints}</strong></div>
                <ArrowRight size={14} />
              </button>
              <button type="button" className="sdo-status-card" onClick={() => setTab('leaves')}>
                <span className={`sdo-status-icon gate ${gatePass?.currentStatus === 'outside' ? 'outside' : ''}`}><DoorOpen size={18} /></span>
                <div><small>Residence status</small><strong>{gatePass?.currentStatus === 'outside' ? 'Outside' : 'Inside'}</strong></div>
                <ArrowRight size={14} />
              </button>
            </section>

            <section className="sdo-dashboard-grid">
              {todayMenu && (
                <div className="sp-card">
                  <div className="sp-card-head">
                    <h3 className="sp-card-title">
                      <Utensils size={18} color="#c2410c" /> Today&apos;s Mess Menu ({todayMenu.day_of_week})
                    </h3>
                    <button type="button" className="sp-btn sp-btn-sand sp-btn-sm" onClick={() => setTab('mess')}>
                      Full Week
                    </button>
                  </div>
                  <div className="sp-meal-grid">
                    <div className="sp-meal-tile">
                      <div className="sp-meal-label">Breakfast</div>
                      <div className="sp-meal-text">{todayMenu.breakfast}</div>
                    </div>
                    <div className="sp-meal-tile">
                      <div className="sp-meal-label">Lunch</div>
                      <div className="sp-meal-text">{todayMenu.lunch}</div>
                    </div>
                    <div className="sp-meal-tile">
                      <div className="sp-meal-label">Evening Snacks</div>
                      <div className="sp-meal-text">{todayMenu.snacks}</div>
                    </div>
                    <div className="sp-meal-tile">
                      <div className="sp-meal-label">Dinner</div>
                      <div className="sp-meal-text">{todayMenu.dinner}</div>
                    </div>
                  </div>
                </div>
              )}

              <div className="sp-card">
                <div className="sp-card-head">
                  <h3 className="sp-card-title">
                    <BedDouble size={18} color="#14532d" /> Roommates ({dash.roommates.length}/{student.capacity || 0} Beds)
                  </h3>
                  <span className="badge badge-success">{student.room_number || 'Unassigned'}</span>
                </div>
                {dash.roommates.length === 0 ? (
                  <p style={{ color: 'var(--sp-muted)' }}>No room assigned yet. Contact the hostel warden.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {dash.roommates.map((rm) => (
                      <div key={rm.id} className="sp-roommate">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span className="sp-avatar">{initials(rm.name)}</span>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 13 }}>
                              {rm.name} <span style={{ color: 'var(--sp-muted)', fontWeight: 500 }}>· Bed {rm.bed_number}</span>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--sp-muted)' }}>
                              {rm.branch} (Year {rm.year})
                            </div>
                          </div>
                        </div>
                        <span style={{ fontSize: 12, color: 'var(--sp-muted)' }}>{rm.phone || '—'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="sp-bento">
              {gatePass && (
                <div className="sp-card">
                  <div className="sp-card-head">
                    <h3 className="sp-card-title">
                      <Clock size={18} color="#14532d" /> Recent Gate Timings (IST)
                    </h3>
                    <button type="button" className="sp-btn sp-btn-sand sp-btn-sm" onClick={() => setQrZoomModal(true)}>
                      <QrCode size={13} /> Show Gate Pass QR
                    </button>
                  </div>
                  {gatePass.recentLogs.length === 0 ? (
                    <p style={{ color: 'var(--sp-muted)', fontSize: 13 }}>No gate scans recorded yet.</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Direction</th>
                            <th>Timestamp (IST)</th>
                            <th>Reason</th>
                          </tr>
                        </thead>
                        <tbody>
                          {gatePass.recentLogs.slice(0, 4).map((g) => (
                            <tr key={g.id}>
                              <td>
                                <span className={`badge ${g.direction === 'in' ? 'badge-success' : 'badge-warning'}`}>
                                  {g.direction === 'in' ? 'CHECK IN' : 'CHECK OUT'}
                                </span>
                              </td>
                              <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{g.recorded_at}</td>
                              <td style={{ fontSize: 12 }}>{g.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <div className="sp-card">
                <div className="sp-card-head">
                  <h3 className="sp-card-title">Student &amp; Guardian Profile</h3>
                </div>
                <table>
                  <tbody>
                    <tr>
                      <td style={{ color: 'var(--sp-muted)' }}>Unique Student ID</td>
                      <td style={{ fontWeight: 700, fontFamily: 'monospace' }}>{student.student_code}</td>
                    </tr>
                    <tr>
                      <td style={{ color: 'var(--sp-muted)' }}>Email</td>
                      <td>{student.email}</td>
                    </tr>
                    <tr>
                      <td style={{ color: 'var(--sp-muted)' }}>Phone</td>
                      <td>{student.phone || '—'}</td>
                    </tr>
                    <tr>
                      <td style={{ color: 'var(--sp-muted)' }}>Guardian</td>
                      <td>
                        {student.guardian_name || '—'} ({student.guardian_phone || '—'})
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {tab === 'fees' && (
          <>
            <section className="sfee-command">
              <div>
                <span>Student payments</span>
                <h1>Fees &amp; UPI</h1>
                <p>Review dues, pay securely with QR, and keep your receipts together.</p>
              </div>
              {dash?.feeSummary?.nextDueInvoice ? (
                <button type="button" className="sfee-pay-next" onClick={() => openQrPayment(dash.feeSummary.nextDueInvoice)}>
                  <QrCode size={16} /> Pay {formatINR(dash.feeSummary.nextDueInvoice.amount)}
                </button>
              ) : (
                <span className="sfee-cleared"><CheckCircle2 size={16} /> All fees cleared</span>
              )}
            </section>

            <section className="sfee-summary">
              <article className="sfee-balance">
                <span>Current balance</span>
                <strong>{formatINR(dash?.feeSummary?.pendingTotal || 0)}</strong>
                <small>{dash?.feeSummary?.overdueCount || 0} overdue invoice{(dash?.feeSummary?.overdueCount || 0) === 1 ? '' : 's'}</small>
              </article>
              <article>
                <span>Invoices</span>
                <strong>{invoices.length}</strong>
                <small>{invoices.filter((i) => i.status === 'paid').length} paid</small>
              </article>
              <article>
                <span>Receipts</span>
                <strong>{payments.length}</strong>
                <small>Verified payments</small>
              </article>
            </section>

            <section className="sfee-workspace">
              <div className="sfee-workspace-head">
                <div>
                  <span>Fee account</span>
                  <h2>Invoices</h2>
                </div>
                <nav className="sfee-filters" aria-label="Invoice filter">
                  {[
                    { id: 'all', label: 'All', count: invoices.length },
                    { id: 'pending', label: 'Pending', count: invoices.filter((i) => i.status !== 'paid').length },
                    { id: 'paid', label: 'Paid', count: invoices.filter((i) => i.status === 'paid').length },
                  ].map((f) => (
                    <button type="button" key={f.id} className={feeFilter === f.id ? 'active' : ''} onClick={() => setFeeFilter(f.id)}>
                      {f.label}<strong>{f.count}</strong>
                    </button>
                  ))}
                </nav>
              </div>

              <div className="sfee-invoice-list">
                {filteredInvoices.map((inv) => (
                  <article className={`sfee-invoice ${inv.status}`} key={inv.id}>
                    <span className="sfee-invoice-icon"><IndianRupee size={17} /></span>
                    <div className="sfee-invoice-main">
                      <strong>{inv.title}</strong>
                      <span>Due {inv.due_date}</span>
                    </div>
                    <div className="sfee-invoice-amount">
                      <strong>{formatINR(inv.amount)}</strong>
                      <span className={`sfee-status ${inv.status}`}>{inv.status}</span>
                    </div>
                    {inv.status === 'paid' ? (
                      <span className="sfee-paid-label"><CheckCircle2 size={14} /> Paid</span>
                    ) : (
                      <button type="button" className="sfee-pay-button" onClick={() => openQrPayment(inv)}>
                        <QrCode size={14} /> Pay with QR
                      </button>
                    )}
                  </article>
                ))}
                {filteredInvoices.length === 0 && (
                  <div className="sfee-empty"><IndianRupee size={26} /><strong>No invoices in this view</strong></div>
                )}
              </div>
            </section>

            <section className="sfee-receipts">
              <div className="sfee-receipts-head">
                <div><span>Verified records</span><h2>Payment receipts</h2></div>
                <strong>{payments.length}</strong>
              </div>
              <div className="sfee-receipt-list">
                {payments.map((p) => (
                  <article className="sfee-receipt" key={p.id}>
                    <span className="sfee-receipt-icon"><ShieldCheck size={17} /></span>
                    <div className="sfee-receipt-main"><strong>{p.invoice_title}</strong><small>{p.receipt_number} · {(p.method || '').replace('_', ' ')}</small></div>
                    <div className="sfee-receipt-meta"><strong>{formatINR(p.amount)}</strong><small>{p.paid_at}</small></div>
                    <button type="button" onClick={() => setReceiptModal(p)}><Printer size={14} /> Print</button>
                  </article>
                ))}
                {payments.length === 0 && (
                  <div className="sfee-empty"><Printer size={26} /><strong>No payment receipts yet</strong></div>
                )}
              </div>
            </section>
          </>
        )}

        {tab === 'notifications' && (
          <>
            <section className="sni-command">
              <div>
                <span className="sni-kicker">Resident inbox</span>
                <h1>Notifications &amp; Reminders</h1>
                <p>Hostel notices, fee alerts, and important updates in one place.</p>
              </div>
              <button type="button" className="sni-mark-all" onClick={markAllRead}>
                <CheckCircle2 size={15} /> Mark all read
              </button>
            </section>

            <section className="sni-summary">
              <button type="button" className={notifFilter === 'all' ? 'active' : ''} onClick={() => setNotifFilter('all')}>
                <span className="sni-summary-icon"><Bell size={18} /></span>
                <div><strong>{notifications.length}</strong><small>All notices</small></div>
              </button>
              <button type="button" className={notifFilter === 'unread' ? 'active' : ''} onClick={() => setNotifFilter('unread')}>
                <span className="sni-summary-icon unread"><Sparkles size={18} /></span>
                <div><strong>{dash?.unreadNotifications || 0}</strong><small>Unread</small></div>
              </button>
              <button type="button" className={notifFilter === 'fee' ? 'active' : ''} onClick={() => setNotifFilter('fee')}>
                <span className="sni-summary-icon fee"><IndianRupee size={18} /></span>
                <div><strong>{notifications.filter((n) => n.type === 'fee_reminder' || n.type === 'payment').length}</strong><small>Fees &amp; payments</small></div>
              </button>
              <button type="button" className={notifFilter === 'announcement' ? 'active' : ''} onClick={() => setNotifFilter('announcement')}>
                <span className="sni-summary-icon announce"><MessageSquareWarning size={18} /></span>
                <div><strong>{notifications.filter((n) => n.type === 'announcement').length}</strong><small>Announcements</small></div>
              </button>
            </section>

            <section className="sni-inbox">
              <div className="sni-inbox-head">
                <div>
                  <span>Inbox</span>
                  <h2>{notifFilter === 'all' ? 'All updates' : notifFilter === 'unread' ? 'Unread updates' : notifFilter === 'fee' ? 'Fees & payments' : 'Announcements'}</h2>
                </div>
                <span className="sni-count">{filteredNotifs.length} item{filteredNotifs.length === 1 ? '' : 's'}</span>
              </div>
              <div className="sni-message-list">
                {filteredNotifs.map((n) => {
                  const isFee = n.type === 'fee_reminder' || n.type === 'payment';
                  return (
                    <article key={n.id} className={`sni-message ${n.is_read ? 'read' : 'unread'} ${isFee ? 'fee' : ''}`}>
                      <span className={`sni-message-icon ${isFee ? 'fee' : n.type === 'announcement' ? 'announce' : ''}`}>
                        {isFee ? <IndianRupee size={17} /> : n.type === 'announcement' ? <Bell size={17} /> : <Sparkles size={17} />}
                      </span>
                      <div className="sni-message-main">
                        <div className="sni-message-title">
                          <div>
                            <strong>{n.title}</strong>
                            <span>{(n.type || 'general').replace('_', ' ')}</span>
                          </div>
                          {!n.is_read && <i title="Unread" />}
                        </div>
                        <p>{n.message}</p>
                        <small>{n.created_at}</small>
                      </div>
                      {!n.is_read && (
                        <button type="button" className="sni-read-button" onClick={() => markNotifRead(n.id)} title="Mark as read">
                          <CheckCircle2 size={14} />
                        </button>
                      )}
                    </article>
                  );
                })}
                {filteredNotifs.length === 0 && (
                  <div className="sni-empty">
                    <Bell size={26} />
                    <strong>No notifications here</strong>
                    <span>New hostel updates will appear in this inbox.</span>
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {tab === 'complaints' && <StudentComplaintsTab complaints={complaints} onRefresh={loadAll} notify={notify} />}
        {tab === 'leaves' && <StudentLeavesTab leaves={leaves} gatePass={gatePass} onRefresh={loadAll} notify={notify} />}
        {tab === 'mess' && <StudentMessAndVisitorsTab messMenu={messMenu} visitors={visitors} onRefresh={loadAll} notify={notify} />}
      </main>

      {qrZoomModal && gatePass && (
        <div className="modal-backdrop">
          <div className="modal" style={{ textAlign: 'center', maxWidth: 400 }}>
            <div className="modal-header">
              <h3 className="modal-title">Hostel Gate Pass QR</h3>
              <button className="sp-btn sp-btn-sand sp-btn-sm" onClick={() => setQrZoomModal(false)}>
                <X size={15} />
              </button>
            </div>
            <p style={{ fontSize: 13, color: 'var(--sp-muted)', marginTop: 0 }}>
              Present this QR to the Admin at the gate when leaving and returning.
            </p>
            <div style={{ padding: 14, border: '1px solid var(--sp-border)', borderRadius: 14, display: 'inline-block', background: '#fff' }}>
              <img src={gatePass.qrDataUrl} alt="Gate Pass QR" style={{ width: 230, height: 230, display: 'block' }} />
            </div>
            <div style={{ marginTop: 12 }}>
              <span className={`badge ${gatePass.currentStatus === 'inside' ? 'badge-success' : 'badge-warning'}`}>
                CURRENTLY: {gatePass.currentStatus === 'inside' ? 'INSIDE HOSTEL' : 'OUTSIDE HOSTEL'}
              </span>
            </div>
          </div>
        </div>
      )}

      {payModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">Pay Hostel Fee</h3>
              <button className="sp-btn sp-btn-sand sp-btn-sm" onClick={() => setPayModal(null)}>
                <X size={15} />
              </button>
            </div>
            <div style={{ textAlign: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 13, color: 'var(--sp-muted)' }}>{payModal.invoice.title}</div>
              <div style={{ fontSize: 28, fontWeight: 800, margin: '4px 0', color: 'var(--sp-emerald)' }}>
                {formatINR(payModal.invoice.amount)}
              </div>
              <div style={{ fontSize: 12, color: 'var(--sp-muted)' }}>Order ID: {payModal.qr.orderId}</div>
              <div
                style={{
                  margin: '16px auto',
                  padding: 12,
                  border: '1px solid var(--sp-border)',
                  borderRadius: 12,
                  display: 'inline-block',
                  background: '#fff',
                }}
              >
                <img src={payModal.qr.qrDataUrl} alt="UPI Payment QR" style={{ width: 210, height: 210, display: 'block' }} />
              </div>
            </div>
            <div className="field">
              <label>Payment Method</label>
              <select value={payModal.method} onChange={(e) => setPayModal({ ...payModal, method: e.target.value })}>
                <option value="upi_qr">UPI QR Scan</option>
                <option value="online_card">Debit / Credit Card</option>
                <option value="netbanking">NetBanking</option>
              </select>
            </div>
            <div className="field">
              <label>UPI ID</label>
              <input className="input" readOnly value="sairamgoud12@naviaxis" />
            </div>
            <div className="field">
              <label>UPI UTR / Transaction Reference</label>
              <input
                className="input"
                minLength={12}
                maxLength={22}
                required
                placeholder="Enter 12 to 22 character UTR"
                value={payModal.utr || ''}
                onChange={(e) => setPayModal({ ...payModal, utr: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 22) })}
              />
            </div>
            <div className="alert alert-warning" style={{ fontSize: 12 }}>
              <ShieldCheck size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              Fee will remain pending until the Warden verifies the UTR. Do not submit without making the payment.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button className="sp-btn sp-btn-sand" onClick={() => setPayModal(null)}>
                Cancel
              </button>
              <button className="sp-btn sp-btn-emerald" disabled={payModal.processing} onClick={submitPaymentUtr}>
                {payModal.processing ? 'Submitting...' : 'Submit UTR for Verification'}
              </button>
            </div>
          </div>
        </div>
      )}

      {receiptModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">Official Fee Receipt</h3>
              <button className="sp-btn sp-btn-sand sp-btn-sm" onClick={() => setReceiptModal(null)}>
                <X size={15} />
              </button>
            </div>
            <div style={{ border: '1px solid var(--sp-border)', borderRadius: 12, padding: 18, marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                <div>
                  <strong style={{ fontSize: 16 }}>HostelHub Residency</strong>
                  <div style={{ fontSize: 12, color: 'var(--sp-muted)' }}>Verified Payment Receipt</div>
                </div>
                <span className="badge badge-success">VERIFIED PAID</span>
              </div>
              <table>
                <tbody>
                  <tr><td>Receipt Number</td><td style={{ fontWeight: 700, fontFamily: 'monospace' }}>{receiptModal.receipt_number}</td></tr>
                  <tr><td>Student</td><td>{receiptModal.student_name} ({receiptModal.student_code})</td></tr>
                  <tr><td>Invoice</td><td>{receiptModal.invoice_title}</td></tr>
                  <tr><td>Amount Paid</td><td style={{ fontWeight: 800, color: 'var(--sp-emerald)' }}>{formatINR(receiptModal.amount)}</td></tr>
                  <tr><td>Transaction Ref</td><td style={{ fontFamily: 'monospace', fontSize: 12 }}>{receiptModal.transaction_ref}</td></tr>
                  <tr><td>Paid At (IST)</td><td>{receiptModal.paid_at}</td></tr>
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="sp-btn sp-btn-emerald" onClick={() => window.print()}>
                <Printer size={15} /> Print Receipt
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StudentComplaintsTab({ complaints, onRefresh, notify }) {
  const [form, setForm] = useState({ category: 'wifi', title: '', description: '', priority: 'medium' });

  async function submit(e) {
    e.preventDefault();
    try {
      await apiFetch('/student/complaints', { method: 'POST', body: JSON.stringify(form) });
      setForm({ category: 'wifi', title: '', description: '', priority: 'medium' });
      notify('Complaint submitted');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Complaints &amp; Maintenance</h1>
          <p className="page-subtitle">Report water, electricity, Wi-Fi, cleaning, or mess issues</p>
        </div>
      </div>

      <div className="sp-bento">
        <div className="sp-card">
          <h3 style={{ marginTop: 0 }}>Raise a Complaint</h3>
          <form onSubmit={submit}>
            <div className="form-grid">
              <div className="field">
                <label>Category</label>
                <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  <option value="water">Water</option>
                  <option value="electricity">Electricity</option>
                  <option value="wifi">Wi-Fi</option>
                  <option value="cleaning">Cleaning</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="mess">Mess</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="field">
                <label>Priority</label>
                <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label>Title</label>
              <input className="input" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="field">
              <label>Description</label>
              <textarea rows={3} required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <button className="sp-btn sp-btn-emerald" type="submit">
              Submit Complaint
            </button>
          </form>
        </div>

        <div className="sp-card">
          <h3 style={{ marginTop: 0 }}>My Complaints</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>Status</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {complaints.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{c.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--sp-muted)' }}>{c.description}</div>
                    </td>
                    <td>{statusBadge(c.status)}</td>
                    <td style={{ fontSize: 12 }}>{c.admin_notes || 'Pending review'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

function StudentLeavesTab({ leaves, gatePass, onRefresh, notify }) {
  const [form, setForm] = useState({ from_date: '', to_date: '', destination: '', reason: '' });
  const [historyOpen, setHistoryOpen] = useState(false);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  async function submit(e) {
    e.preventDefault();
    if (form.from_date < today) {
      notify('Leave start date cannot be in the past', 'error');
      return;
    }
    if (form.to_date < form.from_date) {
      notify('Leave end date cannot be before the start date', 'error');
      return;
    }
    try {
      await apiFetch('/student/leaves', { method: 'POST', body: JSON.stringify(form) });
      setForm({ from_date: '', to_date: '', destination: '', reason: '' });
      notify('Leave request submitted');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <>
      <section className="sle-command">
        <div>
          <span>Student movement</span>
          <h1>Leave &amp; Outing</h1>
          <p>Use your gate pass for outings or submit a request for multi-day leave.</p>
        </div>
        <span className={`sle-current ${gatePass?.currentStatus === 'inside' ? 'inside' : 'outside'}`}>
          <i /> {gatePass?.currentStatus === 'inside' ? 'Inside hostel' : 'Outside hostel'}
        </span>
        <button type="button" className="sle-history-button" onClick={() => setHistoryOpen(true)}>
          <CalendarCheck size={15} /> Leave history <strong>{leaves.length}</strong>
        </button>
      </section>

      <section className="sle-grid">
        {gatePass && (
          <div className="sle-gate-card">
            <div className="sle-gate-copy">
              <span>Digital gate pass</span>
              <h2>Present at hostel gate</h2>
              <p>No outing form is needed. The QR is scanned at check-out and check-in.</p>
              <div className="sle-gate-status">
                <i />
                {gatePass.currentStatus === 'inside' ? 'Ready for outing' : 'Currently outside'}
              </div>
            </div>
            <div className="sle-qr-wrap">
              <span>Student pass</span>
              <img src={gatePass.qrDataUrl} alt="Outing Gate Pass QR" />
            </div>
          </div>
        )}

        <div className="sle-application">
          <div className="sle-panel-head">
            <div><span>New request</span><h2>Apply for leave</h2></div>
          </div>
          <form onSubmit={submit}>
            <div className="sle-form-grid">
              <label><span>From date</span><input className="input" type="date" required min={today} value={form.from_date} onChange={(e) => setForm({ ...form, from_date: e.target.value, to_date: form.to_date && form.to_date < e.target.value ? e.target.value : form.to_date })} /></label>
              <label><span>To date</span><input className="input" type="date" required min={form.from_date || today} value={form.to_date} onChange={(e) => setForm({ ...form, to_date: e.target.value })} /></label>
            </div>
            <label><span>Destination</span><input className="input" required placeholder="e.g. Home — Hyderabad" value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value })} /></label>
            <label><span>Reason</span><textarea rows={3} required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Briefly explain why you need leave..." /></label>
            <button type="submit"><CalendarCheck size={15} /> Submit leave request</button>
          </form>
        </div>
      </section>

      {historyOpen && (
        <div className="sle-history-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setHistoryOpen(false);
        }}>
          <aside className="sle-history-drawer" role="dialog" aria-modal="true" aria-label="Leave history">
            <header className="sle-history-header">
              <div><span>Request timeline</span><h2>My leave history</h2></div>
              <button type="button" onClick={() => setHistoryOpen(false)} aria-label="Close leave history"><X size={18} /></button>
            </header>
            <div className="sle-history-summary">
              <div><strong>{leaves.filter((l) => l.status === 'pending').length}</strong><span>Pending</span></div>
              <div><strong>{leaves.filter((l) => l.status === 'approved').length}</strong><span>Approved</span></div>
              <div><strong>{leaves.filter((l) => l.status === 'rejected').length}</strong><span>Rejected</span></div>
            </div>
            <div className="sle-timeline">
              {leaves.map((l) => (
                <article className={`sle-request sle-request-${l.status}`} key={l.id}>
                  <div className="sle-date">
                    <strong>{l.from_date?.slice(8, 10) || '--'}</strong>
                    <span>{l.from_date?.slice(5, 7) || 'MO'}</span>
                  </div>
                  <div className="sle-request-main">
                    <div>
                      <strong>{l.destination}</strong>
                      <span className={`sle-status sle-status-${l.status}`}>{l.status}</span>
                    </div>
                    <p>{l.reason}</p>
                    <small>{l.from_date} → {l.to_date}</small>
                  </div>
                  <div className="sle-remarks">
                    <span>Warden remarks</span>
                    <strong>{l.admin_remarks || 'Awaiting review'}</strong>
                  </div>
                </article>
              ))}
              {leaves.length === 0 && (
                <div className="sle-empty"><CalendarCheck size={26} /><strong>No leave requests yet</strong><span>Your submitted leaves will appear here.</span></div>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

const STUDENT_SHARED_MENU = [
  { day_of_week: 'Monday', breakfast: 'Idli, Sambar, Coconut Chutney', lunch: 'Rice, Tomato Pappu, Beans Curry, Rasam, Curd', snacks: 'Mirchi Bajji', dinner: 'Chapati, Aloo Curry, Rice' },
  { day_of_week: 'Tuesday', breakfast: 'Poori, Potato Masala', lunch: 'Rice, Pappu, Bendakaya Fry, Rasam, Curd', snacks: 'Punugulu', dinner: 'Veg Pulao, Raita' },
  { day_of_week: 'Wednesday', breakfast: 'Dosa, Peanut Chutney', lunch: 'Rice, Sambar, Cabbage Fry, Rasam, Curd', snacks: 'Onion Pakoda', dinner: 'Chicken Biryani / Paneer Biryani, Raita' },
  { day_of_week: 'Thursday', breakfast: 'Upma, Chutney', lunch: 'Rice, Palakura Pappu, Potato Fry, Rasam, Curd', snacks: 'Bonda', dinner: 'Bagara Rice, Veg Curry' },
  { day_of_week: 'Friday', breakfast: 'Pesarattu, Ginger Chutney', lunch: 'Rice, Dal, Dosakaya Curry, Rasam, Curd', snacks: 'Samosa', dinner: 'Chapati, Chana Masala, Rice' },
  { day_of_week: 'Saturday', breakfast: 'Pongal, Sambar, Chutney', lunch: 'Rice, Sambar, Brinjal Curry, Rasam, Curd', snacks: 'Masala Vada', dinner: 'Veg Fried Rice, Veg Manchurian' },
  { day_of_week: 'Sunday', breakfast: 'Masala Dosa, Chutney', lunch: 'Chicken Biryani / Veg Biryani, Raita, Sweet', snacks: 'Fruits', dinner: 'Chicken Biryani / Paneer Biryani, Raita' },
];

function StudentMessCarousel({ menu, activeIndex, onChange }) {
  const days = menu.length ? menu : STUDENT_SHARED_MENU;
  const safeIndex = Math.min(Math.max(activeIndex, 0), days.length - 1);
  const day = days[safeIndex];
  const previous = () => onChange((safeIndex - 1 + days.length) % days.length);
  const next = () => onChange((safeIndex + 1) % days.length);

  return (
    <div className="svm-carousel">
      <button type="button" className="svm-arrow svm-arrow-left" onClick={previous} aria-label="Previous day">‹</button>
      <article className="svm-menu-card" key={day.day_of_week}>
        <header>
          <div><span>Weekly mess menu</span><h3>{day.day_of_week}</h3></div>
          <div className="svm-day-count">{safeIndex + 1}<span>/ {days.length}</span></div>
        </header>
        <div className="svm-meals">
          {[
            ['Breakfast', 'Morning', day.breakfast, '☀'],
            ['Lunch', 'Afternoon', day.lunch, '🍽'],
            ['Evening Snacks', 'Evening', day.snacks, '◉'],
            ['Dinner', 'Night', day.dinner, '☾'],
          ].map(([title, time, meal, icon]) => (
            <div className="svm-meal" key={title}>
              <span className="svm-meal-icon">{icon}</span>
              <div className="svm-meal-content">
                <div><span>{time}</span><h4>{title}</h4></div>
                <p>{meal}</p>
              </div>
            </div>
          ))}
        </div>
      </article>
      <button type="button" className="svm-arrow svm-arrow-right" onClick={next} aria-label="Next day">›</button>
      <div className="svm-dots">
        {days.map((item, index) => (
          <button type="button" key={`${item.day_of_week}-${index}`} className={index === safeIndex ? 'active' : ''} onClick={() => onChange(index)} aria-label={`Show ${item.day_of_week}`} />
        ))}
      </div>
    </div>
  );
}

function StudentMessAndVisitorsTab({ messMenu, visitors, onRefresh, notify }) {
  const [fb, setFb] = useState({ meal_type: 'lunch', rating: 5, comment: '' });
  const [messIndex, setMessIndex] = useState(0);
  const [messView, setMessView] = useState('menu');

  async function submitFeedback(e) {
    e.preventDefault();
    try {
      await apiFetch('/student/mess/feedback', { method: 'POST', body: JSON.stringify(fb) });
      setFb({ meal_type: 'lunch', rating: 5, comment: '' });
      notify('Thank you for your mess feedback!');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <>
      <section className="svm-command">
        <div>
          <span>Dining &amp; guests</span>
          <h1>Mess &amp; Visitors</h1>
          <p>View today&apos;s shared mess menu, rate meals, and track visitor entries.</p>
        </div>
        <nav className="svm-view-tabs">
          <button type="button" className={messView === 'menu' ? 'active' : ''} onClick={() => setMessView('menu')}><Utensils size={15} /> Mess menu</button>
          <button type="button" className={messView === 'visitors' ? 'active' : ''} onClick={() => setMessView('visitors')}><Users size={15} /> Visitors <strong>{visitors.length}</strong></button>
        </nav>
      </section>

      {messView === 'menu' ? (
        <section className="svm-menu-layout">
          <div className="svm-menu-panel">
            {messMenu.length ? (
              <StudentMessCarousel menu={messMenu} activeIndex={messIndex} onChange={setMessIndex} />
            ) : (
              <div className="svm-empty"><Utensils size={28} /><strong>No mess menu available</strong></div>
            )}
          </div>

          <div className="svm-feedback">
            <div className="svm-panel-head"><div><span>Mess quality</span><h2>Share your feedback</h2></div></div>
            <form onSubmit={submitFeedback}>
              <div className="svm-feedback-grid">
                <label><span>Meal</span><select value={fb.meal_type} onChange={(e) => setFb({ ...fb, meal_type: e.target.value })}><option value="breakfast">Breakfast</option><option value="lunch">Lunch</option><option value="snacks">Evening Snacks</option><option value="dinner">Dinner</option></select></label>
                <label><span>Rating</span><select value={fb.rating} onChange={(e) => setFb({ ...fb, rating: Number(e.target.value) })}>{[5,4,3,2,1].map((r) => <option key={r} value={r}>{r} / 5</option>)}</select></label>
              </div>
              <label><span>Comment</span><textarea rows={4} value={fb.comment} onChange={(e) => setFb({ ...fb, comment: e.target.value })} placeholder="Taste, hygiene, or suggestions..." /></label>
              <button type="submit"><Sparkles size={15} /> Submit feedback</button>
            </form>
          </div>
        </section>
      ) : (
        <section className="svm-visitors">
          <div className="svm-panel-head"><div><span>Visitor history</span><h2>My visitors</h2></div><strong>{visitors.length}</strong></div>
          <div className="svm-visitor-list">
            {visitors.map((v) => (
              <article className={`svm-visitor ${v.exit_time ? 'exited' : 'inside'}`} key={v.id}>
                <span className="svm-visitor-avatar">{v.visitor_name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
                <div className="svm-visitor-person"><strong>{v.visitor_name}</strong><small>{v.relation} · {v.purpose}</small></div>
                <div className="svm-visitor-status"><strong>{v.exit_time ? 'Exited' : 'Inside Hostel'}</strong><small>Entry {v.entry_time}</small></div>
              </article>
            ))}
            {visitors.length === 0 && <div className="svm-empty"><Users size={26} /><strong>No visitor entries</strong></div>}
          </div>
        </section>
      )}
    </>
  );
}
