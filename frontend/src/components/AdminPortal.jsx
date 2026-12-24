import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  BedDouble,
  IndianRupee,
  MessageSquareWarning,
  CalendarCheck,
  BellRing,
  Wallet,
  Utensils,
  LogOut,
  Plus,
  Download,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  UserX,
  Building2,
  X,
  KeyRound,
  QrCode,
  Clock3,
  UserRound,
  CreditCard,
  DoorOpen,
} from 'lucide-react';
import { apiFetch, downloadCsvReport, formatINR, subscribeToRealtimeEvents } from '../api';
import '../admin-portal.css';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'students', label: 'Students', icon: Users },
  { id: 'rooms', label: 'Rooms & Beds', icon: BedDouble },
  { id: 'fees', label: 'Fees & Payments', icon: IndianRupee },
  { id: 'complaints', label: 'Complaints', icon: MessageSquareWarning },
  { id: 'leaves', label: 'Leaves & Visitors', icon: CalendarCheck },
  { id: 'announcements', label: 'Announcements', icon: BellRing },
  { id: 'expenses', label: 'Expenses & Mess', icon: Wallet },
];

function statusBadge(status) {
  const map = {
    paid: 'badge-success',
    active: 'badge-success',
    approved: 'badge-success',
    resolved: 'badge-success',
    available: 'badge-info',
    pending: 'badge-warning',
    in_progress: 'badge-warning',
    full: 'badge-warning',
    overdue: 'badge-danger',
    rejected: 'badge-danger',
    inactive: 'badge-neutral',
    open: 'badge-danger',
    maintenance: 'badge-neutral',
  };
  return <span className={`badge ${map[status] || 'badge-neutral'}`}>{status?.replace('_', ' ')}</span>;
}

export default function AdminPortal({ user, onLogout }) {
  const [tab, setTab] = useState('dashboard');
  const [toast, setToast] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [students, setStudents] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [buildings, setBuildings] = useState([]);
  const [allocations, setAllocations] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [payments, setPayments] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [visitors, setVisitors] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [mess, setMess] = useState({ menu: [], feedback: [] });
  const [emailData, setEmailData] = useState({ smtpConfigured: false, senderEmail: 'ramcharangoud045@gmail.com', emails: [] });
  const [gateLogs, setGateLogs] = useState([]);

  // Filters
  const [searchQ, setSearchQ] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [blockFilter, setBlockFilter] = useState('all');
  const [feeView, setFeeView] = useState('invoices');
  const [complaintStatus, setComplaintStatus] = useState('all');
  const [complaintSearch, setComplaintSearch] = useState('');

  // Modals
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [showAssignRoom, setShowAssignRoom] = useState(null); // student object
  const [showAssignBed, setShowAssignBed] = useState(null); // { room, bedNumber }
  const [showAddRoom, setShowAddRoom] = useState(false);
  const [showAddInvoice, setShowAddInvoice] = useState(false);
  const [selectedStudentId, setSelectedStudentId] = useState(null);

  function notify(message, type = 'success') {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  }

  async function loadAll() {
    try {
      const [d, s, r, b, a, inv, pay, c, l, v, n, e, m, em, gl] = await Promise.all([
        apiFetch('/admin/dashboard'),
        apiFetch(`/admin/students?q=${encodeURIComponent(searchQ)}&branch=${encodeURIComponent(branchFilter)}&year=${encodeURIComponent(yearFilter)}`),
        apiFetch('/admin/rooms'),
        apiFetch('/admin/buildings'),
        apiFetch('/admin/allocations'),
        apiFetch('/admin/invoices'),
        apiFetch('/admin/payments'),
        apiFetch('/admin/complaints'),
        apiFetch('/admin/leaves'),
        apiFetch('/admin/visitors'),
        apiFetch('/admin/notifications'),
        apiFetch('/admin/expenses'),
        apiFetch('/admin/mess'),
        apiFetch('/admin/emails'),
        apiFetch('/admin/gate/logs'),
      ]);
      setDashboard(d);
      setStudents(s.students);
      setRooms(r.rooms);
      setBuildings(b.buildings);
      setAllocations(a.allocations);
      setInvoices(inv.invoices);
      setPayments(pay.payments);
      setComplaints(c.complaints);
      setLeaves(l.leaves);
      setVisitors(v.visitors);
      setNotifications(n.notifications);
      setExpenses(e.expenses);
      setMess(m);
      setEmailData(em);
      setGateLogs(gl.logs || []);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  useEffect(() => {
    loadAll();
  }, [searchQ, branchFilter, yearFilter]);

  useEffect(() => {
    const unsubscribe = subscribeToRealtimeEvents({
      onPaymentCompleted: (evt) => {
        notify(`Real-time payment received: ${formatINR(evt.payment?.amount)} (${evt.payment?.receipt_number})`);
        loadAll();
      },
      onAdminUpdate: (evt) => {
        notify(`New ${evt.type} submitted by ${evt.studentName}`);
        loadAll();
      },
    });
    return unsubscribe;
  }, []);

  async function handleApprovePayment(paymentId) {
    try {
      const res = await apiFetch(`/admin/payments/${paymentId}/approve`, { method: 'POST' });
      notify(res.message);
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleRejectPayment(paymentId) {
    if (!window.confirm('Reject this pending UTR submission?')) return;
    try {
      const res = await apiFetch(`/admin/payments/${paymentId}/reject`, { method: 'POST' });
      notify(res.message);
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleRunReminders() {
    try {
      const res = await apiFetch('/admin/reminders/run', { method: 'POST' });
      notify(
        `Reminder job ran: checked ${res.unpaidChecked} unpaid invoices, sent ${res.remindersSent} new reminders, marked ${res.markedOverdue} overdue.`
      );
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleToggleStudentStatus(s) {
    const next = s.status === 'active' ? 'inactive' : 'active';
    try {
      await apiFetch(`/admin/students/${s.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      });
      notify(`Student ${s.name} marked ${next}`);
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleDeleteStudent(s) {
    if (!window.confirm(`Permanently remove ${s.name} (${s.student_code})?`)) return;
    try {
      await apiFetch(`/admin/students/${s.id}`, { method: 'DELETE' });
      notify(`Removed ${s.name}`);
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleResetStudentPassword(s) {
    if (!window.confirm(`Reset login password for ${s.name} (${s.student_code}) to "student@123"?`)) return;
    try {
      const res = await apiFetch(`/admin/students/${s.id}/reset-password`, { method: 'POST' });
      notify(res.message);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleVacateBed(studentId, studentName) {
    if (!window.confirm(`Vacate bed currently assigned to ${studentName}?`)) return;
    try {
      await apiFetch('/admin/rooms/vacate', {
        method: 'POST',
        body: JSON.stringify({ student_id: studentId }),
      });
      notify(`Vacated bed for ${studentName}`);
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleComplaintUpdate(id, status, assigned_to, admin_notes) {
    try {
      await apiFetch(`/admin/complaints/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, assigned_to, admin_notes }),
      });
      notify('Complaint updated');
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleLeaveDecision(id, status) {
    const admin_remarks = window.prompt(`Optional remarks for ${status}:`) || '';
    try {
      await apiFetch(`/admin/leaves/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, admin_remarks }),
      });
      notify(`Leave ${status}`);
      loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  const m = dashboard?.metrics;
  const occPct = m && m.totalBeds > 0 ? Math.round((m.occupiedBeds / m.totalBeds) * 100) : 0;
  const totalBilled = m ? m.feesCollected + m.pendingFees : 0;
  const collPct = totalBilled > 0 ? Math.round((m.feesCollected / totalBilled) * 100) : 100;

  return (
    <div className="ap-root">
      <aside className="ap-sidebar">
        <div className="ap-brand">
          <div className="ap-brand-icon">
            <Building2 size={20} />
          </div>
          <div>
            <div className="ap-brand-title">HostelHub</div>
            <div className="ap-brand-sub">Warden Command</div>
          </div>
        </div>

        <nav className="ap-nav-list">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            let badge = null;
            if (item.id === 'complaints' && m?.openComplaints > 0) badge = m.openComplaints;
            if (item.id === 'leaves' && m?.pendingLeaves > 0) badge = m.pendingLeaves;
            return (
              <button
                key={item.id}
                className={`ap-nav-item ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
                title={item.label}
              >
                <span className="nav-left">
                  <Icon size={17} />
                  {item.label}
                </span>
                {badge !== null && <span className="ap-nav-badge">{badge}</span>}
              </button>
            );
          })}
        </nav>

        <div className="ap-sidebar-footer">
          <div className="ap-user-chip">
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>{user.name}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>@{user.username || user.email}</div>
          </div>
          <button className="ap-nav-item" style={{ width: '100%' }} onClick={onLogout}>
            <span className="nav-left">
              <LogOut size={16} /> Sign Out
            </span>
          </button>
        </div>
      </aside>

      <div className="ap-main-wrap">
        <header className="ap-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="ap-live-pill">
              <span className="ap-live-dot" /> Real-Time IST Active
            </span>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
              {new Intl.DateTimeFormat('en-IN', {
                timeZone: 'Asia/Kolkata',
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(new Date())}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setTab('leaves')}>
              <QrCode size={14} /> Gate Scanner
            </button>
            <button className="btn btn-secondary btn-sm" onClick={handleRunReminders}>
              <RefreshCw size={14} /> Run Reminders
            </button>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => downloadCsvReport('/admin/reports/fees.csv', 'hostel-fee-report.csv')}
            >
              <Download size={14} /> Export Fee CSV
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm ap-mobile-logout"
              onClick={onLogout}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={14} /> Sign Out
            </button>
          </div>
        </header>

        <main className="ap-content" key={tab}>
          {toast && (
            <div className={`alert ${toast.type === 'error' ? 'alert-error' : 'alert-success'}`}>
              {toast.message}
            </div>
          )}

          {tab === 'dashboard' && m && (
            <>
              <section className="admin-command-hero">
                <div className="admin-command-copy">
                  <span className="admin-command-kicker">Operations command center</span>
                  <h1>Good day, Warden</h1>
                  <p>Everything happening across your residence is live and organized here.</p>
                  <div className="admin-command-actions">
                    <button type="button" className="admin-command-primary" onClick={() => setShowAddStudent(true)}>
                      <Plus size={15} /> Add resident
                    </button>
                    <button type="button" className="admin-command-secondary" onClick={() => setShowAddInvoice(true)}>
                      <IndianRupee size={15} /> Create invoice
                    </button>
                  </div>
                </div>
                <div className="admin-command-orbit">
                  <div className="admin-command-ring" style={{ '--orbit-value': `${occPct}%` }}>
                    <div>
                      <strong>{occPct}%</strong>
                      <span>Occupied</span>
                    </div>
                  </div>
                  <div className="admin-command-live"><span /> {m.activeVisitors} visitors inside</div>
                </div>
              </section>

              <section className="admin-kpi-grid" aria-label="Operational overview">
                <button type="button" className="admin-kpi admin-kpi-residents" onClick={() => setTab('students')}>
                  <span className="admin-kpi-icon"><Users size={19} /></span>
                  <div>
                    <span className="admin-kpi-label">Active residents</span>
                    <strong>{m.totalStudents}</strong>
                    <small>{m.inactiveStudents} inactive profiles</small>
                  </div>
                  <span className="admin-kpi-arrow">View</span>
                </button>

                <button type="button" className="admin-kpi admin-kpi-beds" onClick={() => setTab('rooms')}>
                  <span className="admin-kpi-icon"><BedDouble size={19} /></span>
                  <div>
                    <span className="admin-kpi-label">Bed occupancy</span>
                    <strong>{m.occupiedBeds}<em>/{m.totalBeds}</em></strong>
                    <small>{m.vacantRooms} rooms with availability</small>
                  </div>
                  <div className="admin-kpi-meter"><span style={{ width: `${occPct}%` }} /></div>
                </button>

                <button type="button" className="admin-kpi admin-kpi-fees" onClick={() => setTab('fees')}>
                  <span className="admin-kpi-icon"><IndianRupee size={19} /></span>
                  <div>
                    <span className="admin-kpi-label">Fees collected</span>
                    <strong>{formatINR(m.feesCollected)}</strong>
                    <small>{m.paidStudentsCount} residents paid · {collPct}%</small>
                  </div>
                  <div className="admin-kpi-meter"><span style={{ width: `${collPct}%` }} /></div>
                </button>

                <button type="button" className="admin-kpi admin-kpi-alert" onClick={() => setTab('fees')}>
                  <span className="admin-kpi-icon"><BellRing size={19} /></span>
                  <div>
                    <span className="admin-kpi-label">Payment attention</span>
                    <strong>{formatINR(m.pendingFees)}</strong>
                    <small>{m.unpaidStudentsCount} unpaid · {m.overdueStudentsCount} overdue</small>
                  </div>
                  <span className="admin-kpi-arrow">Review</span>
                </button>
              </section>

              <section className="admin-dashboard-grid">
                <div className="admin-dashboard-card admin-rooms-card">
                  <div className="admin-card-header">
                    <div>
                      <span className="admin-card-kicker">Live inventory</span>
                      <h3>Room occupancy</h3>
                    </div>
                    <button type="button" className="admin-card-action" onClick={() => setTab('rooms')}>
                      Manage rooms
                    </button>
                  </div>
                  <div className="admin-room-list">
                    {dashboard.roomsSummary.slice(0, 6).map((room) => {
                      const roomPct = room.capacity ? Math.round((room.occupied_beds / room.capacity) * 100) : 0;
                      const full = room.occupied_beds >= room.capacity;
                      return (
                        <button type="button" className="admin-room-row" key={room.id} onClick={() => setTab('rooms')}>
                          <span className="admin-room-code">{room.room_number}</span>
                          <span className="admin-room-location">{room.building_name}<small>Floor {room.floor}</small></span>
                          <span className="admin-room-meter"><span style={{ width: `${roomPct}%` }} /></span>
                          <span className="admin-room-count">{room.occupied_beds}/{room.capacity}</span>
                          <span className={`admin-room-status ${full ? 'full' : ''}`}>{full ? 'Full' : 'Available'}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="admin-dashboard-card admin-payments-card">
                  <div className="admin-card-header">
                    <div>
                      <span className="admin-card-kicker">Verified transactions</span>
                      <h3>Recent payments</h3>
                    </div>
                    <button type="button" className="admin-card-action" onClick={() => setTab('fees')}>
                      View ledger
                    </button>
                  </div>
                  <div className="admin-payment-list">
                    {dashboard.recentPayments.slice(0, 5).map((payment) => (
                      <div className="admin-payment-row" key={payment.id}>
                        <span className="admin-payment-avatar">{payment.student_name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>
                        <div className="admin-payment-person">
                          <strong>{payment.student_name}</strong>
                          <small>{payment.receipt_number}</small>
                        </div>
                        <div className="admin-payment-meta">
                          <strong>{formatINR(payment.amount)}</strong>
                          <small>{(payment.method || '').replace('_', ' ')}</small>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <section className="admin-quick-grid">
                <button type="button" onClick={() => setTab('complaints')}>
                  <span><MessageSquareWarning size={18} /></span>
                  <div><strong>{m.openComplaints}</strong><small>Open complaints</small></div>
                </button>
                <button type="button" onClick={() => setTab('leaves')}>
                  <span><CalendarCheck size={18} /></span>
                  <div><strong>{m.pendingLeaves}</strong><small>Pending leaves</small></div>
                </button>
                <button type="button" onClick={() => setTab('leaves')}>
                  <span><QrCode size={18} /></span>
                  <div><strong>Gate desk</strong><small>Scan entry / exit</small></div>
                </button>
                <button type="button" onClick={handleRunReminders}>
                  <span><RefreshCw size={18} /></span>
                  <div><strong>Reminders</strong><small>Run fee reminder job</small></div>
                </button>
              </section>
          </>
        )}

        {tab === 'students' && (
          <>
            <section className="as-directory-hero">
              <div className="as-directory-copy">
                <span className="as-directory-kicker">Resident directory</span>
                <h1>Students</h1>
                <p>Manage profiles, accommodation, fee status, and account access.</p>
              </div>
              <div className="as-directory-actions">
                <div className="as-directory-count">
                  <strong>{students.length}</strong>
                  <span>Records shown</span>
                </div>
                <button className="as-directory-add" type="button" onClick={() => setShowAddStudent(true)}>
                  <Plus size={16} /> Add student
                </button>
              </div>
            </section>

            <section className="as-directory-summary" aria-label="Student status summary">
              {[
                ['active', 'Active residents', students.filter((s) => s.status === 'active').length, Users],
                ['assigned', 'Room assigned', students.filter((s) => s.room_number).length, BedDouble],
                ['fees', 'Fees cleared', students.filter((s) => Number(s.pending_amount) <= 0).length, IndianRupee],
                ['attention', 'Needs attention', students.filter((s) => s.status !== 'active' || Number(s.overdue_count) > 0).length, BellRing],
              ].map(([key, label, value, Icon]) => (
                <div className={`as-summary-card as-summary-${key}`} key={key}>
                  <span><Icon size={17} /></span>
                  <div><strong>{value}</strong><small>{label}</small></div>
                </div>
              ))}
            </section>

            <section className="as-directory-shell">
              <div className="as-directory-toolbar">
                <div className="as-search">
                  <Search size={16} />
                  <input
                    placeholder="Search name, student ID, or email..."
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    aria-label="Search students"
                  />
                  {searchQ && (
                    <button type="button" onClick={() => setSearchQ('')} aria-label="Clear student search">
                      <X size={14} />
                    </button>
                  )}
                </div>
                <select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} aria-label="Filter by branch">
                  <option value="">All branches</option>
                  <option value="Computer Science">Computer Science</option>
                  <option value="Electronics">Electronics</option>
                  <option value="Mechanical">Mechanical</option>
                  <option value="Information Tech">Information Tech</option>
                  <option value="Civil Engineering">Civil Engineering</option>
                </select>
                <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} aria-label="Filter by year">
                  <option value="">All years</option>
                  {[1, 2, 3, 4].map((y) => <option key={y} value={y}>Year {y}</option>)}
                </select>
              </div>

              <div className="as-table-wrap table-wrap">
                <table className="as-directory-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Academic profile</th>
                      <th>Accommodation</th>
                      <th>Fee Balance</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <button type="button" className="as-student-profile" onClick={() => setSelectedStudentId(s.id)} title="View complete student history">
                            <span className="as-student-avatar">
                              {s.name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}
                            </span>
                            <span>
                              <strong>{s.name}</strong>
                              <small>{s.student_code}</small>
                            </span>
                          </button>
                        </td>
                        <td>
                          <div className="as-academic-profile">
                            <strong>{s.branch}</strong>
                            <small>Year {s.year} · {s.gender || 'Resident'}</small>
                            <span>{s.email}</span>
                          </div>
                        </td>
                        <td>
                          {s.room_number ? (
                            <div className="as-room-profile">
                              <span><BedDouble size={14} /></span>
                              <div><strong>{s.room_number}</strong><small>Bed {s.bed_number} · {s.building_name}</small></div>
                            </div>
                          ) : (
                            <button type="button" className="as-unassigned" onClick={() => setShowAssignRoom(s)}>
                              <Plus size={13} /> Assign room
                            </button>
                          )}
                        </td>
                        <td>
                          {s.pending_amount > 0 ? (
                            <div className={`as-fee-status ${s.overdue_count > 0 ? 'overdue' : ''}`}>
                              <strong>{formatINR(s.pending_amount)}</strong>
                              <small>{s.overdue_count > 0 ? 'Overdue' : 'Pending'}</small>
                            </div>
                          ) : (
                            <div className="as-fee-status cleared"><strong>Cleared</strong><small>No dues</small></div>
                          )}
                        </td>
                        <td><span className={`as-status ${s.status === 'active' ? 'active' : 'inactive'}`}><i />{s.status}</span></td>
                        <td>
                          <div className="as-row-actions">
                            <button type="button" onClick={() => setShowAssignRoom(s)} title="Assign or transfer room"><BedDouble size={14} /></button>
                            <button type="button" onClick={() => handleResetStudentPassword(s)} title="Reset password"><KeyRound size={14} /></button>
                            <button type="button" onClick={() => handleToggleStudentStatus(s)} title={s.status === 'active' ? 'Deactivate student' : 'Activate student'}>
                              {s.status === 'active' ? <UserX size={14} /> : <UserCheck size={14} />}
                            </button>
                            <button type="button" className="danger" onClick={() => handleDeleteStudent(s)} title="Delete student"><Trash2 size={14} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {tab === 'rooms' && (
          <RoomsAndBedsTab
            rooms={rooms}
            allocations={allocations}
            blockFilter={blockFilter}
            setBlockFilter={setBlockFilter}
            onAddRoom={() => setShowAddRoom(true)}
            onAssignBed={(room, bedNumber) => setShowAssignBed({ room, bedNumber })}
            onVacateBed={handleVacateBed}
          />
        )}

        {tab === 'fees' && (
          <>
            <section className="fee-command">
              <div className="fee-command-copy">
                <span className="fee-command-kicker">Finance workspace</span>
                <h1>Fees &amp; Payments</h1>
                <p>Create invoices, track dues, and verify every resident transaction.</p>
              </div>
              <div className="fee-command-actions">
                <button type="button" className="fee-action-secondary" onClick={handleRunReminders}>
                  <RefreshCw size={15} /> Run reminders
                </button>
                <button type="button" className="fee-action-secondary" onClick={() => downloadCsvReport('/admin/reports/fees.csv', 'hostel-fee-report.csv')}>
                  <Download size={15} /> Export CSV
                </button>
                <button type="button" className="fee-action-primary" onClick={() => setShowAddInvoice(true)}>
                  <Plus size={15} /> Create invoice
                </button>
              </div>
            </section>

            <section className="fee-kpi-grid" aria-label="Fee summary">
              <article className="fee-kpi fee-kpi-collected">
                <span><IndianRupee size={18} /></span>
                <div><small>Collected</small><strong>{formatINR(m?.feesCollected || 0)}</strong></div>
              </article>
              <article className="fee-kpi fee-kpi-pending">
                <span><Wallet size={18} /></span>
                <div><small>Pending</small><strong>{formatINR(m?.pendingFees || 0)}</strong></div>
              </article>
              <article className="fee-kpi fee-kpi-invoices">
                <span><CalendarCheck size={18} /></span>
                <div><small>Invoices</small><strong>{invoices.length}</strong></div>
              </article>
              <article className="fee-kpi fee-kpi-payments">
                <span><QrCode size={18} /></span>
                <div><small>Payments</small><strong>{payments.length}</strong></div>
              </article>
            </section>

            <section className="fee-workspace">
              <div className="fee-workspace-head">
                <div>
                  <span>Financial records</span>
                  <h2>{feeView === 'invoices' ? 'Fee invoices' : 'Verified payments'}</h2>
                </div>
                <nav className="fee-view-tabs" aria-label="Fee record view">
                  <button type="button" className={feeView === 'invoices' ? 'active' : ''} onClick={() => setFeeView('invoices')}>
                    Invoices <strong>{invoices.length}</strong>
                  </button>
                  <button type="button" className={feeView === 'payments' ? 'active' : ''} onClick={() => setFeeView('payments')}>
                    Payments <strong>{payments.length}</strong>
                  </button>
                </nav>
              </div>

              {feeView === 'invoices' ? (
                <div className="fee-table-wrap table-wrap">
                  <table className="fee-table">
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Invoice</th>
                        <th>Amount</th>
                        <th>Due date</th>
                        <th>Status</th>
                        <th>Paid at</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td>
                            <div className="fee-student">
                              <span>{inv.student_name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
                              <div><strong>{inv.student_name}</strong><small>{inv.student_code} · Room {inv.room_number || 'N/A'}</small></div>
                            </div>
                          </td>
                          <td><strong className="fee-invoice-title">{inv.title}</strong></td>
                          <td><strong className="fee-amount">{formatINR(inv.amount)}</strong></td>
                          <td><span className="fee-date">{inv.due_date}</span></td>
                          <td><span className={`fee-status ${inv.status}`}>{inv.status}</span></td>
                          <td><span className="fee-paid-at">{inv.paid_at || 'Not paid'}</span></td>
                        </tr>
                      ))}
                      {invoices.length === 0 && (
                        <tr><td colSpan={6}><div className="fee-empty"><IndianRupee size={24} /><strong>No invoices found</strong><span>Create an invoice to begin.</span></div></td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="fee-table-wrap table-wrap">
                  <table className="fee-table">
                    <thead>
                      <tr>
                        <th>Receipt</th>
                        <th>Student</th>
                        <th>Invoice</th>
                        <th>Amount</th>
                        <th>Method</th>
                        <th>Transaction</th>
                        <th>Paid at</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.map((p) => (
                        <tr key={p.id}>
                          <td><strong className="fee-receipt">{p.receipt_number}</strong></td>
                          <td><strong>{p.student_name}</strong></td>
                          <td>{p.invoice_title}</td>
                          <td><strong className="fee-paid-amount">{formatINR(p.amount)}</strong></td>
                          <td><span className="fee-method">{(p.method || '').replace('_', ' ')}</span></td>
                          <td><span className="fee-transaction">{p.transaction_ref}</span></td>
                          <td><span className="fee-date">{p.paid_at}</span></td>
                          <td>
                            <span className={`badge ${p.verified === 1 ? 'badge-success' : 'badge-warning'}`}>
                              {p.verified === 1 ? 'Verified' : 'Pending'}
                            </span>
                          </td>
                          <td>
                            {p.verified !== 1 && (
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                <button type="button" className="btn btn-success btn-sm" onClick={() => handleApprovePayment(p.id)}>
                                  Approve
                                </button>
                                <button type="button" className="btn btn-danger btn-sm" onClick={() => handleRejectPayment(p.id)}>
                                  Reject
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                      {payments.length === 0 && (
                        <tr><td colSpan={9}><div className="fee-empty"><QrCode size={24} /><strong>No payments</strong><span>Payment submissions and verification records will appear here.</span></div></td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'complaints' && (
          <>
            <section className="support-command">
              <div className="support-command-copy">
                <span className="support-command-kicker">Maintenance operations</span>
                <h1>Student complaints</h1>
                <p>Review resident requests, assign teams, and track every resolution.</p>
              </div>
              <div className="support-command-actions">
                <span className="support-live-dot" />
                <div><strong>{complaints.filter((c) => c.status !== 'resolved').length}</strong><small>Active requests</small></div>
              </div>
            </section>

            <section className="support-kpi-grid" aria-label="Complaint summary">
              {[
                ['open', 'Open', complaints.filter((c) => c.status === 'open').length, MessageSquareWarning],
                ['progress', 'In progress', complaints.filter((c) => c.status === 'in_progress').length, RefreshCw],
                ['resolved', 'Resolved', complaints.filter((c) => c.status === 'resolved').length, UserCheck],
                ['high', 'High priority', complaints.filter((c) => c.priority === 'high').length, BellRing],
              ].map(([key, label, value, Icon]) => (
                <button
                  type="button"
                  key={key}
                  className={`support-kpi support-kpi-${key}`}
                  onClick={() => {
                    if (key === 'open' || key === 'progress' || key === 'resolved') setComplaintStatus(key === 'progress' ? 'in_progress' : key);
                    if (key === 'high') setComplaintStatus('all');
                  }}
                >
                  <span><Icon size={17} /></span>
                  <div><strong>{value}</strong><small>{label}</small></div>
                </button>
              ))}
            </section>

            <section className="support-workspace">
              <div className="support-toolbar">
                <div className="support-search">
                  <Search size={15} />
                  <input
                    value={complaintSearch}
                    onChange={(event) => setComplaintSearch(event.target.value)}
                    placeholder="Search student, issue, or category..."
                    aria-label="Search complaints"
                  />
                  {complaintSearch && (
                    <button type="button" onClick={() => setComplaintSearch('')} aria-label="Clear complaint search">
                      <X size={13} />
                    </button>
                  )}
                </div>
                <div className="support-status-tabs" aria-label="Complaint status filter">
                  {[
                    ['all', 'All'],
                    ['open', 'Open'],
                    ['in_progress', 'In progress'],
                    ['resolved', 'Resolved'],
                  ].map(([value, label]) => (
                    <button type="button" key={value} className={complaintStatus === value ? 'active' : ''} onClick={() => setComplaintStatus(value)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="support-kanban">
                {[
                  { id: 'open', label: 'Needs review', tone: 'open' },
                  { id: 'in_progress', label: 'Work in progress', tone: 'progress' },
                  { id: 'resolved', label: 'Resolved', tone: 'resolved' },
                ].map((lane) => {
                  const laneItems = complaints.filter((c) => {
                    const statusMatch =
                      (complaintStatus === 'all' || complaintStatus === lane.id) && c.status === lane.id;
                    const query = complaintSearch.trim().toLowerCase();
                    const searchMatch =
                      !query ||
                      `${c.student_name} ${c.student_code || ''} ${c.category} ${c.title} ${c.description} ${c.room_number || ''}`
                        .toLowerCase()
                        .includes(query);
                    return statusMatch && searchMatch;
                  });
                  return (
                    <section className={`support-lane support-lane-${lane.tone}`} key={lane.id}>
                      <header className="support-lane-header">
                        <div><i /><strong>{lane.label}</strong></div>
                        <span>{laneItems.length}</span>
                      </header>
                      <div className="support-lane-list">
                        {laneItems.map((c) => (
                          <article className={`support-card support-priority-${c.priority || 'medium'}`} key={c.id}>
                            <header className="support-card-header">
                              <div className="support-student">
                                <span>{c.student_name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
                                <div>
                                  <strong>{c.student_name}</strong>
                                  <small>Room {c.room_number || 'N/A'} · {c.student_code || 'Resident'}</small>
                                </div>
                              </div>
                              <span className={`support-status support-status-${c.status}`}>
                                <i /> {c.status?.replace('_', ' ')}
                              </span>
                            </header>
                            <div className="support-card-body">
                              <div className="support-category">
                                <span>{(c.category || 'other').toUpperCase()}</span>
                                <span className={`support-priority support-priority-label-${c.priority || 'medium'}`}>{c.priority || 'medium'} priority</span>
                              </div>
                              <h3>{c.title}</h3>
                              <p>{c.description}</p>
                            </div>
                            <div className="support-card-meta">
                              <div><span>Assigned team</span><strong>{c.assigned_to || 'Unassigned'}</strong></div>
                              <div><span>Created</span><strong>{c.created_at || 'Recently'}</strong></div>
                            </div>
                            {c.admin_notes && (
                              <div className="support-note"><MessageSquareWarning size={13} /><span>{c.admin_notes}</span></div>
                            )}
                            <footer className="support-card-actions">
                              {c.status !== 'in_progress' && c.status !== 'resolved' && (
                                <button type="button" className="support-start" onClick={() =>
                                  handleComplaintUpdate(c.id, 'in_progress', 'Maintenance Team', 'Work started')
                                }>
                                  <RefreshCw size={14} /> Start work
                                </button>
                              )}
                              {c.status !== 'resolved' && (
                                <button type="button" className="support-resolve" onClick={() =>
                                  handleComplaintUpdate(c.id, 'resolved', c.assigned_to || 'Warden', 'Issue resolved')
                                }>
                                  <UserCheck size={14} /> Resolve
                                </button>
                              )}
                              {c.status === 'resolved' && (
                                <span className="support-completed"><UserCheck size={14} /> Completed</span>
                              )}
                            </footer>
                          </article>
                        ))}
                        {laneItems.length === 0 && (
                          <div className="support-lane-empty">
                            <MessageSquareWarning size={20} />
                            <span>No matching requests</span>
                          </div>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {tab === 'leaves' && (
          <LeavesAndVisitorsTab
            leaves={leaves}
            visitors={visitors}
            students={students}
            gateLogs={gateLogs}
            onLeaveDecision={handleLeaveDecision}
            onRefresh={loadAll}
            notify={notify}
          />
        )}

        {tab === 'announcements' && (
          <AnnouncementsTab
            students={students}
            notifications={notifications}
            emailData={emailData}
            onRefresh={loadAll}
            notify={notify}
          />
        )}

        {tab === 'expenses' && (
          <ExpensesAndMessTab
            expenses={expenses}
            metrics={m}
            mess={mess}
            onRefresh={loadAll}
            notify={notify}
          />
        )}
        </main>
      </div>

      {showAddStudent && (
        <AddStudentModal
          rooms={rooms}
          onClose={() => setShowAddStudent(false)}
          onSuccess={(created) => {
            setShowAddStudent(false);
            notify(
              created?.student_code
                ? `Student added! Unique Login ID: ${created.student_code} | Default Password: ${created.defaultPassword}`
                : 'Student added successfully'
            );
            loadAll();
          }}
          notify={notify}
        />
      )}

      {showAssignRoom && (
        <AssignRoomModal
          student={showAssignRoom}
          rooms={rooms}
          onClose={() => setShowAssignRoom(null)}
          onSuccess={() => {
            setShowAssignRoom(null);
            notify('Room assigned');
            loadAll();
          }}
          notify={notify}
        />
      )}

      {showAssignBed && (
        <AssignBedModal
          room={showAssignBed.room}
          bedNumber={showAssignBed.bedNumber}
          students={students}
          onClose={() => setShowAssignBed(null)}
          onSuccess={() => {
            setShowAssignBed(null);
            notify('Bed assigned successfully');
            loadAll();
          }}
          notify={notify}
        />
      )}

      {showAddRoom && (
        <AddRoomModal
          buildings={buildings}
          onClose={() => setShowAddRoom(false)}
          onSuccess={() => {
            setShowAddRoom(false);
            notify('Room added');
            loadAll();
          }}
          notify={notify}
        />
      )}

      {showAddInvoice && (
        <AddInvoiceModal
          students={students}
          onClose={() => setShowAddInvoice(false)}
          onSuccess={() => {
            setShowAddInvoice(false);
            notify('Invoice(s) created and reminder check executed');
            loadAll();
          }}
          notify={notify}
        />
      )}

      {selectedStudentId && (
        <StudentHistoryModal
          studentId={selectedStudentId}
          onClose={() => setSelectedStudentId(null)}
          notify={notify}
        />
      )}
    </div>
  );
}

function LeavesAndVisitorsTab({ leaves, visitors, students, gateLogs, onLeaveDecision, onRefresh, notify }) {
  const [scanInput, setScanInput] = useState('');
  const [scanReason, setScanReason] = useState('');
  const [lastScanResult, setLastScanResult] = useState(null);
  const [movementView, setMovementView] = useState('leaves');
  const [vForm, setVForm] = useState({
    student_id: '',
    visitor_name: '',
    visitor_phone: '',
    relation: '',
    purpose: '',
  });

  async function handleGateScan(e) {
    e.preventDefault();
    try {
      const res = await apiFetch('/admin/gate/scan', {
        method: 'POST',
        body: JSON.stringify({ qrPayload: scanInput, reason: scanReason }),
      });
      setLastScanResult(res);
      setScanInput('');
      setScanReason('');
      notify(
        `${res.student.name} (${res.student.student_code}) — ${res.direction === 'out' ? 'CHECKED OUT' : 'CHECKED IN'} at ${res.recordedAt}`
      );
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function addVisitor(e) {
    e.preventDefault();
    try {
      await apiFetch('/admin/visitors', { method: 'POST', body: JSON.stringify(vForm) });
      setVForm({ student_id: '', visitor_name: '', visitor_phone: '', relation: '', purpose: '' });
      notify('Visitor entry logged');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function markExit(id) {
    await apiFetch(`/admin/visitors/${id}/exit`, { method: 'PATCH' });
    notify('Visitor exit logged');
    onRefresh();
  }

  return (
    <>
      <section className="lv-command">
        <div>
          <span>Movement operations</span>
          <h1>Leaves &amp; Visitors</h1>
          <p>Control resident movement, approve leave requests, and manage front-desk entries.</p>
        </div>
        <div className="lv-live">
          <i />
          <div><strong>Gate desk live</strong><small>{gateLogs.length} recent scans</small></div>
        </div>
      </section>

      <section className="lv-gate-grid">
        <div className="lv-gate-panel">
          <div className="lv-gate-icon"><QrCode size={22} /></div>
          <div>
            <span>Quick gate scan</span>
            <h2>Record student movement</h2>
          </div>
          <form onSubmit={handleGateScan}>
            <label>
              <span>Gate pass / Student ID</span>
              <input required value={scanInput} onChange={(e) => setScanInput(e.target.value)} placeholder="HOSTELHUB:GP:... or CS2024001" />
            </label>
            <label>
              <span>Reason / destination</span>
              <input value={scanReason} onChange={(e) => setScanReason(e.target.value)} placeholder="Library, market, home..." />
            </label>
            <button type="submit"><QrCode size={16} /> Scan &amp; record</button>
          </form>
          {lastScanResult && (
            <div className="lv-gate-result">
              <strong>{lastScanResult.student.name}</strong>
              <span>{lastScanResult.direction === 'out' ? 'Checked out' : 'Checked in'} · {lastScanResult.recordedAt}</span>
            </div>
          )}
        </div>
        <div className="lv-feed">
          <div className="lv-panel-head"><div><span>Live activity</span><h2>Recent gate scans</h2></div><strong>{gateLogs.length}</strong></div>
          <div className="lv-feed-list">
            {gateLogs.slice(0, 8).map((g) => (
              <article className="lv-feed-row" key={g.id}>
                <span className={`lv-direction ${g.direction}`}>{g.direction === 'in' ? <UserCheck size={14} /> : <LogOut size={14} />}</span>
                <div><strong>{g.student_name}</strong><small>{g.student_code} · Room {g.room_number || 'N/A'}</small></div>
                <div><strong>{g.direction === 'in' ? 'Checked in' : 'Checked out'}</strong><small>{g.recorded_at}</small></div>
              </article>
            ))}
            {gateLogs.length === 0 && <div className="lv-empty"><QrCode size={24} /><strong>No gate activity</strong></div>}
          </div>
        </div>
      </section>

      <section className="lv-workspace">
        <nav className="lv-tabs">
          <button type="button" className={movementView === 'leaves' ? 'active' : ''} onClick={() => setMovementView('leaves')}>
            <CalendarCheck size={15} /> Leave requests <strong>{leaves.length}</strong>
          </button>
          <button type="button" className={movementView === 'visitors' ? 'active' : ''} onClick={() => setMovementView('visitors')}>
            <Users size={15} /> Visitors <strong>{visitors.length}</strong>
          </button>
        </nav>

        {movementView === 'leaves' ? (
          <div className="lv-leave-list">
            {leaves.map((l) => (
              <article className={`lv-leave lv-leave-${l.status}`} key={l.id}>
                <div className="lv-date"><strong>{l.from_date?.slice(8, 10) || '--'}</strong><span>{l.from_date?.slice(5, 7) || 'MO'}</span></div>
                <div className="lv-leave-main">
                  <div><strong>{l.student_name}</strong><small>{l.student_code} · {l.request_type === 'outing' ? 'Outing' : 'Leave'}</small></div>
                  <h3>{l.destination}</h3>
                  <p>{l.reason}</p>
                  <span>{l.from_date} → {l.to_date}</span>
                </div>
                <span className={`lv-leave-status lv-status-${l.status}`}>{l.status}</span>
                {l.status === 'pending' && (
                  <div className="lv-leave-actions">
                    <button type="button" onClick={() => onLeaveDecision(l.id, 'rejected')}><X size={14} /> Reject</button>
                    <button type="button" onClick={() => onLeaveDecision(l.id, 'approved')}><UserCheck size={14} /> Approve</button>
                  </div>
                )}
              </article>
            ))}
            {leaves.length === 0 && <div className="lv-empty"><CalendarCheck size={24} /><strong>No leave requests</strong></div>}
          </div>
        ) : (
          <div className="lv-visitor-layout">
            <form onSubmit={addVisitor} className="lv-visitor-form">
              <div className="lv-panel-head"><div><span>Front desk</span><h2>Register visitor</h2></div></div>
              <label><span>Student being visited</span><select required value={vForm.student_id} onChange={(e) => setVForm({ ...vForm, student_id: e.target.value })}><option value="">Select student</option>{students.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.student_code})</option>)}</select></label>
              <div className="lv-form-grid">
                <label><span>Visitor name</span><input required value={vForm.visitor_name} onChange={(e) => setVForm({ ...vForm, visitor_name: e.target.value })} /></label>
                <label><span>Phone</span><input required value={vForm.visitor_phone} onChange={(e) => setVForm({ ...vForm, visitor_phone: e.target.value })} /></label>
              </div>
              <div className="lv-form-grid">
                <label><span>Relation</span><input required value={vForm.relation} onChange={(e) => setVForm({ ...vForm, relation: e.target.value })} /></label>
                <label><span>Purpose</span><input required value={vForm.purpose} onChange={(e) => setVForm({ ...vForm, purpose: e.target.value })} /></label>
              </div>
              <button type="submit"><Plus size={15} /> Record visitor entry</button>
            </form>
            <div className="lv-visitor-log">
              <div className="lv-panel-head"><div><span>Visitor register</span><h2>Current entries</h2></div><strong>{visitors.length}</strong></div>
              {visitors.map((v) => (
                <article className="lv-visitor-row" key={v.id}>
                  <span>{v.visitor_name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
                  <div><strong>{v.visitor_name}</strong><small>{v.relation} · Visiting {v.student_name}</small></div>
                  <div><strong>{v.exit_time ? 'Exited' : 'Inside'}</strong><small>In {v.entry_time}</small></div>
                  {!v.exit_time && <button type="button" onClick={() => markExit(v.id)}>Mark exit</button>}
                </article>
              ))}
              {visitors.length === 0 && <div className="lv-empty"><Users size={24} /><strong>No visitor entries</strong></div>}
            </div>
          </div>
        )}
      </section>

      <div className="lv-legacy">
      <div className="page-header">
        <div>
          <h1 className="page-title">Gate Scanner, Leaves &amp; Visitors</h1>
          <p className="page-subtitle">Scan student Gate Pass QRs for Out/In logs, approve outings/leaves, and log visitors</p>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 24 }}>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Hostel Gate QR Scanner (Exit &amp; Entry)</h3>
          <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 0 }}>
            Scan a student&apos;s unique Gate Pass QR code (or enter their Student ID) before leaving and after returning.
          </p>
          <form onSubmit={handleGateScan}>
            <div className="field">
              <label>Scan Gate Pass QR / Student ID</label>
              <input
                className="input"
                type="password"
                minLength={8}
                required
                placeholder="Paste HOSTELHUB:GP:... or enter Student ID (e.g. CS2024001)"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Reason / Purpose (Optional)</label>
              <input
                className="input"
                placeholder="e.g. Library, Market, Returning to hostel"
                value={scanReason}
                onChange={(e) => setScanReason(e.target.value)}
              />
            </div>
            <button className="btn btn-primary" type="submit">
              Scan &amp; Record Out / In
            </button>
          </form>

          {lastScanResult && (
            <div className="alert alert-success" style={{ marginTop: 14, marginBottom: 0 }}>
              <strong>{lastScanResult.student.name}</strong> ({lastScanResult.student.student_code}) marked{' '}
              <strong>{lastScanResult.direction === 'out' ? 'CHECK OUT (OUTSIDE)' : 'CHECK IN (INSIDE)'}</strong> at{' '}
              {lastScanResult.recordedAt}
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Live Student Gate Scan Log (IST)</h3>
          <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Direction</th>
                  <th>Timestamp (IST)</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {gateLogs.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{g.student_name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {g.student_code} · {g.room_number || 'N/A'}
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${g.direction === 'in' ? 'badge-success' : 'badge-warning'}`}>
                        {g.direction === 'in' ? 'CHECK IN' : 'CHECK OUT'}
                      </span>
                    </td>
                    <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{g.recorded_at}</td>
                    <td style={{ fontSize: 12 }}>{g.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 24 }}>
        <h3 style={{ marginTop: 0 }}>Leave &amp; Outing Requests</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Type &amp; Schedule</th>
                <th>Destination &amp; Reason</th>
                <th>Out / In Timings</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {leaves.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.student_name} ({l.student_code})
                  </td>
                  <td>
                    <span className={`badge ${l.request_type === 'outing' ? 'badge-info' : 'badge-neutral'}`} style={{ marginBottom: 4 }}>
                      {l.request_type === 'outing' ? 'Outing' : 'Leave'}
                    </span>
                    <div style={{ fontSize: 12 }}>
                      {l.request_type === 'outing'
                        ? `${l.from_date} (${l.out_time || ''} → ${l.in_time || ''})`
                        : `${l.from_date} → ${l.to_date}`}
                    </div>
                  </td>
                  <td>
                    <strong>{l.destination}</strong> — {l.reason}
                  </td>
                  <td style={{ fontSize: 12 }}>
                    {l.actual_out_at ? <div>Out: {l.actual_out_at}</div> : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                    {l.actual_in_at && <div>In: {l.actual_in_at}</div>}
                  </td>
                  <td>{statusBadge(l.status)}</td>
                  <td>
                    {l.status === 'pending' && (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-success btn-sm" onClick={() => onLeaveDecision(l.id, 'approved')}>
                          Approve
                        </button>
                        <button className="btn btn-danger btn-sm" onClick={() => onLeaveDecision(l.id, 'rejected')}>
                          Reject
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Log New Visitor</h3>
          <form onSubmit={addVisitor}>
            <div className="field">
              <label>Student Being Visited</label>
              <select
                required
                value={vForm.student_id}
                onChange={(e) => setVForm({ ...vForm, student_id: e.target.value })}
              >
                <option value="">Select Student</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.student_code})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Visitor Name</label>
                <input
                  className="input"
                  required
                  value={vForm.visitor_name}
                  onChange={(e) => setVForm({ ...vForm, visitor_name: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Phone</label>
                <input
                  className="input"
                  required
                  value={vForm.visitor_phone}
                  onChange={(e) => setVForm({ ...vForm, visitor_phone: e.target.value })}
                />
              </div>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Relation</label>
                <input
                  className="input"
                  required
                  placeholder="Father / Sister / Friend"
                  value={vForm.relation}
                  onChange={(e) => setVForm({ ...vForm, relation: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Purpose</label>
                <input
                  className="input"
                  required
                  value={vForm.purpose}
                  onChange={(e) => setVForm({ ...vForm, purpose: e.target.value })}
                />
              </div>
            </div>
            <button className="btn btn-primary" type="submit">
              Record Entry
            </button>
          </form>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Visitor Log</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Visitor</th>
                  <th>Student</th>
                  <th>Entry / Exit</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {visitors.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {v.visitor_name} ({v.relation})
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{v.purpose}</div>
                    </td>
                    <td>{v.student_name}</td>
                    <td>
                      <div style={{ fontSize: 12 }}>In: {v.entry_time}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Out: {v.exit_time || 'Inside'}</div>
                    </td>
                    <td>
                      {!v.exit_time && (
                        <button className="btn btn-secondary btn-sm" onClick={() => markExit(v.id)}>
                          Mark Exit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      </div>
    </>
  );
}

function AnnouncementsTab({ students, notifications, emailData, onRefresh, notify }) {
  const [form, setForm] = useState({ user_id: '', title: '', message: '', type: 'announcement' });
  const [deliveryView, setDeliveryView] = useState('notices');

  async function handleSend(e) {
    e.preventDefault();
    try {
      const res = await apiFetch('/admin/notifications', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          user_id: form.user_id ? Number(form.user_id) : null,
        }),
      });
      setForm({ user_id: '', title: '', message: '', type: 'announcement' });
      const es = res.emailSummary;
      if (es?.sent > 0) {
        notify(`Notification sent! ${es.sent} email(s) delivered via Gmail.`);
      } else if (es?.failed > 0) {
        notify(`Notification saved, but ${es.failed} email(s) failed SMTP delivery. Check Email Outbox below.`, 'error');
      } else {
        notify(`Notification sent in-app! ${es?.queued || 0} email(s) queued locally (add Gmail App Password in backend/.env for real inbox delivery).`);
      }
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <>
      <section className="broadcast-command">
        <div>
          <span>Communication studio</span>
          <h1>Announcements</h1>
          <p>Compose resident notices and monitor email delivery from one workspace.</p>
        </div>
        <div className="broadcast-delivery">
          <i />
          <div><strong>{emailData.smtpConfigured ? 'SMTP ready' : 'Outbox mode'}</strong><small>{emailData.senderEmail}</small></div>
        </div>
      </section>

      {!emailData.smtpConfigured && (
        <div className="broadcast-smtp-alert">
          <BellRing size={16} />
          <div>
            <strong>Gmail SMTP needs configuration</strong>
            <span>Messages are saved to the local outbox until <code>SMTP_PASS</code> is configured in <code>backend/.env</code>.</span>
          </div>
        </div>
      )}

      <section className="broadcast-grid">
        <div className="broadcast-compose">
          <div className="broadcast-panel-head">
            <div><span>New message</span><h2>Compose announcement</h2></div>
            <span className="broadcast-draft">Draft</span>
          </div>
          <form onSubmit={handleSend}>
            <label>
              <span>Audience</span>
              <select value={form.user_id} onChange={(e) => setForm({ ...form, user_id: e.target.value })}>
                <option value="">All students — broadcast</option>
                {students.map((s) => (
                  <option key={s.id} value={s.user_id}>{s.name} ({s.student_code})</option>
                ))}
              </select>
            </label>
            <div className="broadcast-type-grid">
              {[
                ['announcement', 'Announcement'],
                ['fee_reminder', 'Fee reminder'],
                ['general', 'General'],
              ].map(([value, label]) => (
                <button type="button" key={value} className={form.type === value ? 'active' : ''} onClick={() => setForm({ ...form, type: value })}>
                  {label}
                </button>
              ))}
            </div>
            <label>
              <span>Notice title</span>
              <input
                required
                maxLength={150}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Write a clear headline..."
              />
            </label>
            <label>
              <span>Message</span>
              <textarea
                rows={7}
                required
                maxLength={3000}
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                placeholder="Write the announcement details..."
              />
            </label>
            <div className="broadcast-preview">
              <span>Preview</span>
              <div>
                <strong>{form.title || 'Announcement title'}</strong>
                <p>{form.message || 'Your message preview will appear here.'}</p>
                <small>{form.user_id ? 'Single resident' : 'All resident students'} · {form.type.replace('_', ' ')}</small>
              </div>
            </div>
            <button className="broadcast-send" type="submit">
              <BellRing size={16} /> Publish &amp; send
            </button>
          </form>
        </div>

        <div className="broadcast-log">
          <div className="broadcast-panel-head">
            <div><span>Dispatch monitor</span><h2>Delivery activity</h2></div>
            <nav className="broadcast-view-tabs">
              <button type="button" className={deliveryView === 'notices' ? 'active' : ''} onClick={() => setDeliveryView('notices')}>Notices</button>
              <button type="button" className={deliveryView === 'emails' ? 'active' : ''} onClick={() => setDeliveryView('emails')}>Email log</button>
            </nav>
          </div>

          {deliveryView === 'notices' ? (
            <div className="broadcast-notice-list">
              {notifications.map((n) => (
                <article className="broadcast-notice" key={n.id}>
                  <span className="broadcast-notice-mark"><BellRing size={15} /></span>
                  <div>
                    <div className="broadcast-notice-head">
                      <strong>{n.title}</strong>
                      <span>{n.recipient_name || 'Broadcast'}</span>
                    </div>
                    <p>{n.message}</p>
                  </div>
                </article>
              ))}
              {notifications.length === 0 && (
                <div className="broadcast-empty"><BellRing size={24} /><strong>No announcements yet</strong><span>Published notices will appear here.</span></div>
              )}
            </div>
          ) : (
            <div className="broadcast-email-list">
              {emailData.emails.map((em) => (
                <article className="broadcast-email" key={em.id}>
                  <span className={`broadcast-email-status ${em.status}`}><i /></span>
                  <div className="broadcast-email-main">
                    <strong>{em.recipient_name || 'Student'}</strong>
                    <small>{em.recipient_email}</small>
                    <p>{em.subject}</p>
                  </div>
                  <div className="broadcast-email-meta">
                    <span className={`broadcast-status-${em.status}`}>{em.status}</span>
                    <small>{em.sent_at}</small>
                  </div>
                </article>
              ))}
              {emailData.emails.length === 0 && (
                <div className="broadcast-empty"><Download size={24} /><strong>No email records</strong><span>Delivery records will appear here.</span></div>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}

function ExpensesAndMessTab({ expenses, metrics, mess, onRefresh, notify }) {
  const [expForm, setExpForm] = useState({
    category: 'electricity',
    title: '',
    amount: '',
    expense_date: new Date().toISOString().slice(0, 10),
    notes: '',
  });
  const [ledgerView, setLedgerView] = useState('expenses');
  const [messDayIndex, setMessDayIndex] = useState(0);

  async function addExpense(e) {
    e.preventDefault();
    try {
      await apiFetch('/admin/expenses', { method: 'POST', body: JSON.stringify(expForm) });
      setExpForm({
        category: 'electricity',
        title: '',
        amount: '',
        expense_date: new Date().toISOString().slice(0, 10),
        notes: '',
      });
      notify('Expense recorded');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <>
      <section className="ledger-command">
        <div>
          <span>Operations ledger</span>
          <h1>Expenses &amp; Mess</h1>
          <p>Balance hostel income, operating costs, and weekly dining schedules.</p>
        </div>
        {metrics && (
          <div className="ledger-balance">
            <small>Net balance</small>
            <strong>{formatINR(Math.max(0, metrics.netBalance))}</strong>
            <span>{metrics.netBalance >= 0 ? 'Positive balance' : `Deficit covered: ${formatINR(Math.abs(metrics.netBalance))}`}</span>
          </div>
        )}
      </section>

      {metrics && (
        <section className="ledger-kpi-grid" aria-label="Expense summary">
          <article><span className="ledger-kpi-icon ledger-income"><IndianRupee size={18} /></span><div><small>Collections</small><strong>{formatINR(metrics.feesCollected)}</strong></div></article>
          <article><span className="ledger-kpi-icon ledger-cost"><Wallet size={18} /></span><div><small>Expenses</small><strong>{formatINR(metrics.totalExpenses)}</strong></div></article>
          <article><span className="ledger-kpi-icon ledger-count"><Utensils size={18} /></span><div><small>Mess menu days</small><strong>{mess.menu.length}</strong></div></article>
          <article><span className="ledger-kpi-icon ledger-log"><BellRing size={18} /></span><div><small>Expense entries</small><strong>{expenses.length}</strong></div></article>
        </section>
      )}

      <section className="ledger-workspace">
        <div className="ledger-compose">
          <div className="ledger-panel-head"><div><span>New entry</span><h2>Record expense</h2></div></div>
          <form onSubmit={addExpense}>
            <label><span>Category</span><select value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}><option value="electricity">Electricity</option><option value="water">Water</option><option value="food">Food / Mess</option><option value="maintenance">Maintenance</option><option value="staff">Staff</option><option value="other">Other</option></select></label>
            <div className="ledger-form-grid">
              <label><span>Expense title</span><input required value={expForm.title} onChange={(e) => setExpForm({ ...expForm, title: e.target.value })} placeholder="e.g. Monthly maintenance" /></label>
              <label><span>Amount</span><input className="ledger-amount-input" type="number" required min="1" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} placeholder="₹0" /></label>
            </div>
            <label><span>Date</span><input type="date" required value={expForm.expense_date} onChange={(e) => setExpForm({ ...expForm, expense_date: e.target.value })} /></label>
            <label><span>Notes</span><textarea rows={3} value={expForm.notes} onChange={(e) => setExpForm({ ...expForm, notes: e.target.value })} placeholder="Optional explanation..." /></label>
            <button type="submit"><Plus size={15} /> Add expense</button>
          </form>
        </div>

        <div className="ledger-main">
          <div className="ledger-panel-head">
            <div><span>Operations log</span><h2>{ledgerView === 'expenses' ? 'Recent expenses' : 'Weekly mess menu'}</h2></div>
            <nav className="ledger-tabs">
              <button type="button" className={ledgerView === 'expenses' ? 'active' : ''} onClick={() => setLedgerView('expenses')}>Expenses</button>
              <button type="button" className={ledgerView === 'mess' ? 'active' : ''} onClick={() => setLedgerView('mess')}>Mess menu</button>
            </nav>
          </div>
          {ledgerView === 'expenses' ? (
            <div className="ledger-list">
              {expenses.map((ex) => (
                <article className="ledger-row" key={ex.id}>
                  <span className={`ledger-category ledger-category-${ex.category}`}>
                    {ex.category === 'food' ? <Utensils size={15} /> : ex.category === 'electricity' ? <Wallet size={15} /> : <BellRing size={15} />}
                  </span>
                  <div className="ledger-row-main"><strong>{ex.title}</strong><small>{ex.category} · {ex.expense_date}</small></div>
                  <strong className="ledger-row-amount">{formatINR(ex.amount)}</strong>
                </article>
              ))}
              {expenses.length === 0 && <div className="ledger-empty"><Wallet size={24} /><strong>No expenses recorded</strong></div>}
            </div>
          ) : (
            <MessCarousel menu={mess.menu} activeIndex={messDayIndex} onChange={setMessDayIndex} />
          )}
        </div>
      </section>
    </>
  );
}

const TELANGANA_MENU = [
  { breakfast: 'Idli, Sambar, Coconut Chutney', lunch: 'Rice, Tomato Pappu, Beans Curry, Rasam, Curd', snacks: 'Mirchi Bajji', dinner: 'Chapati, Aloo Curry, Rice' },
  { breakfast: 'Poori, Potato Masala', lunch: 'Rice, Pappu, Bendakaya Fry, Rasam, Curd', snacks: 'Punugulu', dinner: 'Veg Pulao, Raita' },
  { breakfast: 'Dosa, Peanut Chutney', lunch: 'Rice, Sambar, Cabbage Fry, Rasam, Curd', snacks: 'Onion Pakoda', dinner: 'Chicken Biryani / Paneer Biryani, Raita' },
  { breakfast: 'Upma, Chutney', lunch: 'Rice, Palakura Pappu, Potato Fry, Rasam, Curd', snacks: 'Bonda', dinner: 'Bagara Rice, Veg Curry' },
  { breakfast: 'Pesarattu, Ginger Chutney', lunch: 'Rice, Dal, Dosakaya Curry, Rasam, Curd', snacks: 'Samosa', dinner: 'Chapati, Chana Masala, Rice' },
  { breakfast: 'Pongal, Sambar, Chutney', lunch: 'Rice, Sambar, Brinjal Curry, Rasam, Curd', snacks: 'Masala Vada', dinner: 'Veg Fried Rice, Veg Manchurian' },
  { breakfast: 'Masala Dosa, Chutney', lunch: 'Chicken Biryani / Veg Biryani, Raita, Sweet', snacks: 'Fruits', dinner: 'Chicken Biryani / Paneer Biryani, Raita' },
];

function MessCarousel({ menu, activeIndex, onChange }) {
  const days = menu.length ? menu : [
    { day_of_week: 'Monday' }, { day_of_week: 'Tuesday' }, { day_of_week: 'Wednesday' },
    { day_of_week: 'Thursday' }, { day_of_week: 'Friday' }, { day_of_week: 'Saturday' },
    { day_of_week: 'Sunday' },
  ];
  const safeIndex = days.length ? Math.min(Math.max(activeIndex, 0), days.length - 1) : 0;
  const backendDay = days[safeIndex];
  const telanganaDay = TELANGANA_MENU[safeIndex] || TELANGANA_MENU[0];
  const day = {
    day_of_week: backendDay.day_of_week,
    breakfast: backendDay.breakfast || telanganaDay.breakfast,
    lunch: backendDay.lunch || telanganaDay.lunch,
    snacks: backendDay.snacks || telanganaDay.snacks,
    dinner: backendDay.dinner || telanganaDay.dinner,
  };
  const previous = () => onChange((safeIndex - 1 + days.length) % days.length);
  const next = () => onChange((safeIndex + 1) % days.length);

  return (
    <div className="mess-carousel">
      <button type="button" className="mess-arrow mess-arrow-left" onClick={previous} aria-label="Previous mess day">
        <span>‹</span>
      </button>
      <article className="mess-feature-card" key={day.day_of_week}>
        <header>
          <div>
            <span>Hostel mess menu</span>
            <h3>{day.day_of_week}</h3>
          </div>
          <div className="mess-day-count">{safeIndex + 1}<span>/ {days.length}</span></div>
        </header>
        <div className="mess-meal-grid">
          {[
            ['Breakfast', 'Morning', day.breakfast, '☀'],
            ['Lunch', 'Afternoon', day.lunch, '♨'],
            ['Snacks', 'Evening', day.snacks, '◉'],
            ['Dinner', 'Night', day.dinner, '☾'],
          ].map(([title, time, meal, icon]) => (
            <div className="mess-meal" key={title}>
              <div className="mess-meal-icon">{icon}</div>
              <div>
                <span>{time}</span>
                <h4>{title}</h4>
                <p>{meal}</p>
              </div>
            </div>
          ))}
        </div>
      </article>
      <button type="button" className="mess-arrow mess-arrow-right" onClick={next} aria-label="Next mess day">
        <span>›</span>
      </button>
      <div className="mess-dots">
        {days.map((item, index) => (
          <button type="button" key={`${item.day_of_week}-${index}`} className={index === safeIndex ? 'active' : ''} onClick={() => onChange(index)} aria-label={`Show ${item.day_of_week}`} />
        ))}
      </div>
    </div>
  );
}

function AddStudentModal({ rooms, onClose, onSuccess, notify }) {
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    student_code: '',
    password: 'student@123',
    branch: 'Computer Science',
    year: 1,
    gender: 'male',
    guardian_name: '',
    guardian_phone: '',
    room_id: '',
  });

  async function submit(e) {
    e.preventDefault();
    try {
      const res = await apiFetch('/admin/students', {
        method: 'POST',
        body: JSON.stringify({ ...form, room_id: form.room_id ? Number(form.room_id) : null }),
      });
      onSuccess(res);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <div className="modal-header">
          <h3 className="modal-title">Add New Student</h3>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="form-grid">
            <div className="field">
              <label>Full Name</label>
              <input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="field">
              <label>Unique Student ID (Optional — auto-generated if blank)</label>
              <input
                className="input"
                placeholder="Auto-generated (e.g. STU-2026-0007)"
                maxLength={30}
                value={form.student_code}
                onChange={(e) => setForm({ ...form, student_code: e.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label>Default Login Password</label>
            <input
              className="input"
              type="password"
              minLength={8}
              required
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Email</label>
              <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="field">
              <label>Phone</label>
              <input
                className="input"
                type="tel"
                inputMode="numeric"
                pattern="[0-9]{10}"
                minLength={10}
                maxLength={10}
                placeholder="10-digit mobile number"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
              />
            </div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Guardian Name (Optional)</label>
              <input
                className="input"
                value={form.guardian_name}
                onChange={(e) => setForm({ ...form, guardian_name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Guardian Phone (Optional)</label>
              <input
                className="input"
                type="tel"
                inputMode="numeric"
                pattern="[0-9]{10}"
                minLength={10}
                maxLength={10}
                placeholder="10-digit mobile number"
                value={form.guardian_phone}
                onChange={(e) => setForm({ ...form, guardian_phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
              />
            </div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Branch</label>
              <select value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value })}>
                <option>Computer Science</option>
                <option>Electronics</option>
                <option>Mechanical</option>
                <option>Information Tech</option>
                <option>Civil Engineering</option>
              </select>
            </div>
            <div className="field">
              <label>Year</label>
              <select value={form.year} onChange={(e) => setForm({ ...form, year: Number(e.target.value) })}>
                {[1, 2, 3, 4].map((y) => (
                  <option key={y} value={y}>
                    Year {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Gender (Determines Boys / Girls Block)</label>
              <select
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value, room_id: '' })}
              >
                <option value="male">Male (Boys Block)</option>
                <option value="female">Female (Girls Block)</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label>Assign Room (Optional — {form.gender === 'female' ? 'Girls Block' : 'Boys Block'})</label>
            <select value={form.room_id} onChange={(e) => setForm({ ...form, room_id: e.target.value })}>
              <option value="">Unassigned</option>
              {rooms
                .filter((r) => r.vacant_beds > 0 && r.block_type === (form.gender === 'female' ? 'girls' : 'boys'))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.building_name} {r.room_number} ({r.vacant_beds} beds vacant)
                  </option>
                ))}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Add Student
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AssignRoomModal({ student, rooms, onClose, onSuccess, notify }) {
  const requiredBlock = student.gender === 'female' ? 'girls' : 'boys';
  const eligibleRooms = rooms.filter((r) => r.block_type === requiredBlock);
  const [roomId, setRoomId] = useState(student.room_id || '');
  const [bedNumber, setBedNumber] = useState(student.bed_number || '');
  const [notes, setNotes] = useState('Room transfer / allocation');

  const selectedRoom = eligibleRooms.find((r) => r.id === Number(roomId));

  async function submit(e) {
    e.preventDefault();
    try {
      await apiFetch('/admin/rooms/assign', {
        method: 'POST',
        body: JSON.stringify({
          student_id: student.id,
          room_id: Number(roomId),
          bed_number: bedNumber ? Number(bedNumber) : null,
          notes,
        }),
      });
      onSuccess();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Assign Room — {student.name}</h3>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {student.student_code} · {requiredBlock === 'girls' ? 'Girls Block Eligible' : 'Boys Block Eligible'}
            </div>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="field">
            <label>Select {requiredBlock === 'girls' ? 'Girls Block' : 'Boys Block'} Room</label>
            <select
              required
              value={roomId}
              onChange={(e) => {
                setRoomId(e.target.value);
                setBedNumber('');
              }}
            >
              <option value="">Choose Room</option>
              {eligibleRooms.map((r) => (
                <option key={r.id} value={r.id} disabled={r.vacant_beds === 0 && r.id !== student.room_id}>
                  {r.building_name} {r.room_number} (Floor {r.floor}) — {r.occupied_beds}/{r.capacity} occupied
                </option>
              ))}
            </select>
          </div>

          {selectedRoom && (
            <div className="field">
              <label>Select Bed in {selectedRoom.room_number}</label>
              <div className="bed-selector-grid">
                {Array.from({ length: selectedRoom.capacity }, (_, idx) => {
                  const b = idx + 1;
                  const occupant = selectedRoom.occupants.find((o) => o.bed_number === b && o.id !== student.id);
                  const isSelected = Number(bedNumber) === b;
                  return (
                    <button
                      type="button"
                      key={b}
                      disabled={Boolean(occupant)}
                      className={`bed-choice ${isSelected ? 'selected' : ''}`}
                      onClick={() => setBedNumber(b)}
                    >
                      Bed {b} {occupant ? `(${occupant.name.split(' ')[0]})` : '(Vacant)'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="field">
            <label>Allocation Notes</label>
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Save Assignment
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AssignBedModal({ room, bedNumber, students, onClose, onSuccess, notify }) {
  const requiredGender = room.block_type === 'girls' ? 'female' : 'male';
  const eligibleStudents = students.filter(
    (s) => s.status === 'active' && (s.gender || 'male') === requiredGender
  );
  const [studentId, setStudentId] = useState('');
  const [notes, setNotes] = useState(`Assigned to ${room.room_number} Bed ${bedNumber}`);

  async function submit(e) {
    e.preventDefault();
    try {
      await apiFetch('/admin/rooms/assign', {
        method: 'POST',
        body: JSON.stringify({
          student_id: Number(studentId),
          room_id: room.id,
          bed_number: bedNumber,
          notes,
        }),
      });
      onSuccess();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <div className="modal-header">
          <div>
            <h3 className="modal-title">
              Assign {room.room_number} · Bed {bedNumber}
            </h3>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {room.building_name} ({room.block_type === 'girls' ? 'Girls Block' : 'Boys Block'})
            </div>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="field">
            <label>Select {requiredGender === 'female' ? 'Female' : 'Male'} Student</label>
            <select required value={studentId} onChange={(e) => setStudentId(e.target.value)}>
              <option value="">Choose Student</option>
              {eligibleStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.student_code}) {s.room_number ? `— Currently in ${s.room_number}` : '— Unassigned'}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Allocation Notes</label>
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Confirm Bed Assignment
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RoomsAndBedsTab({ rooms, allocations, blockFilter, setBlockFilter, onAddRoom, onAssignBed, onVacateBed }) {
  const [roomSearch, setRoomSearch] = useState('');
  const [roomStatus, setRoomStatus] = useState('all');
  const [floorFilter, setFloorFilter] = useState('all');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const boysRooms = rooms.filter((r) => r.block_type !== 'girls');
  const girlsRooms = rooms.filter((r) => r.block_type === 'girls');

  const summarize = (list) => ({
    rooms: list.length,
    totalBeds: list.reduce((a, r) => a + r.capacity, 0),
    occupiedBeds: list.reduce((a, r) => a + r.occupied_beds, 0),
    vacantBeds: list.reduce((a, r) => a + r.vacant_beds, 0),
  });

  const allStats = summarize(rooms);
  const boysStats = summarize(boysRooms);
  const girlsStats = summarize(girlsRooms);
  const allFloors = [...new Set(rooms.map((room) => room.floor))].sort((a, b) => a - b);
  const renderSection = (title, blockType, list, stats) => {
    const filteredList = list.filter((room) => {
      const searchMatch =
        !roomSearch ||
        room.room_number.toLowerCase().includes(roomSearch.toLowerCase()) ||
        room.occupants.some((occupant) =>
          `${occupant.name} ${occupant.student_code}`.toLowerCase().includes(roomSearch.toLowerCase())
        );
      const statusMatch =
        roomStatus === 'all' ||
        (roomStatus === 'available' && room.vacant_beds > 0) ||
        (roomStatus === 'full' && room.vacant_beds === 0);
      const floorMatch = floorFilter === 'all' || String(room.floor) === floorFilter;
      return searchMatch && statusMatch && floorMatch;
    });

    return (
      <section className={`rr-section rr-${blockType}`} style={{ marginBottom: 24 }}>
        <div className="rr-section-heading">
          <div className="rr-section-title">
            <span className="rr-section-icon"><Building2 size={18} /></span>
            <div>
              <span>{blockType === 'girls' ? 'Residence Wing B' : 'Residence Wing A'}</span>
              <h2>{title}</h2>
            </div>
          </div>
          <div className="rr-section-stats">
            <div><strong>{stats.rooms}</strong><span>Rooms</span></div>
            <div><strong>{stats.occupiedBeds}/{stats.totalBeds}</strong><span>Filled</span></div>
            <div><strong>{stats.vacantBeds}</strong><span>Available</span></div>
          </div>
        </div>

        {filteredList.length ? (
          <div className="rr-room-grid">
            {filteredList.map((room) => {
              const pct = room.capacity ? Math.round((room.occupied_beds / room.capacity) * 100) : 0;
              const isFull = room.occupied_beds >= room.capacity;
              return (
                <article className={`rr-room-card ${isFull ? 'rr-room-full' : ''}`} key={room.id}>
                  <header className="rr-room-header">
                    <div className="rr-room-name">
                      <span>{room.room_number.slice(0, 1)}</span>
                      <div>
                        <h3>{room.room_number}</h3>
                        <p>Floor {room.floor} · {room.building_name}</p>
                      </div>
                    </div>
                    <span className={`rr-status ${isFull ? 'full' : ''}`}>
                      {isFull ? 'Fully occupied' : `${room.vacant_beds} vacant`}
                    </span>
                  </header>

                  <div className="rr-occupancy">
                    <div className="rr-occupancy-copy">
                      <span>Occupancy</span>
                      <strong>{room.occupied_beds}/{room.capacity} beds</strong>
                    </div>
                    <div className="rr-progress"><span style={{ width: `${pct}%` }} /></div>
                  </div>

                  <div className="rr-beds">
                    {Array.from({ length: room.capacity }, (_, idx) => {
                      const bedNo = idx + 1;
                      const occ = room.occupants.find((o) => o.bed_number === bedNo);
                      return occ ? (
                        <div className="rr-bed rr-bed-occupied" key={bedNo}>
                          <span className="rr-bed-number">{bedNo}</span>
                          <div className="rr-bed-person">
                            <strong>{occ.name}</strong>
                            <small>{occ.student_code}</small>
                          </div>
                          <button type="button" onClick={() => onVacateBed(occ.id, occ.name)} title={`Vacate bed ${bedNo}`}>
                            <X size={12} />
                          </button>
                        </div>
                      ) : (
                        <button type="button" className="rr-bed rr-bed-vacant" key={bedNo} onClick={() => onAssignBed(room, bedNo)}>
                          <span className="rr-bed-number">{bedNo}</span>
                          <div className="rr-bed-person">
                            <strong>Available</strong>
                            <small>Assign resident</small>
                          </div>
                          <span className="rr-plus"><Plus size={12} /></span>
                        </button>
                      );
                    })}
                  </div>

                  <footer className="rr-room-footer">
                    <span>Monthly rent</span>
                    <strong>{formatINR(room.monthly_fee)}</strong>
                  </footer>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="rr-empty">
            <BedDouble size={28} />
            <strong>No rooms match these filters</strong>
            <span>Try another block, floor, or availability state.</span>
          </div>
        )}
      </section>
    );
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Room &amp; Bed Allocation</h1>
          <p className="page-subtitle">Separated Boys Block &amp; Girls Block with interactive bed assignment</p>
        </div>
        <div className="rr-page-actions">
          <button className="rr-history-button" type="button" onClick={() => setHistoryOpen(true)}>
            <CalendarCheck size={15} />
            <span>Allocation history</span>
            <strong>{allocations.length}</strong>
          </button>
          <button className="btn btn-primary" onClick={onAddRoom}>
            <Plus size={16} /> Add Room
          </button>
        </div>
      </div>

      <section className="rb-overview" aria-label="Room overview">
        <div className="rb-overview-main">
          <div className="rb-overview-ring" style={{ '--rb-progress': `${allStats.totalBeds ? Math.round((allStats.occupiedBeds / allStats.totalBeds) * 100) : 0}%` }}>
            <span>{allStats.totalBeds ? Math.round((allStats.occupiedBeds / allStats.totalBeds) * 100) : 0}%</span>
          </div>
          <div>
            <span className="rb-overview-kicker">Overall occupancy</span>
            <strong>{allStats.occupiedBeds} of {allStats.totalBeds} beds filled</strong>
            <p>{allStats.vacantBeds} beds currently available across {allStats.rooms} rooms</p>
          </div>
        </div>
        <div className="rb-overview-stats">
          <div><span>Boys Block</span><strong>{boysStats.occupiedBeds}/{boysStats.totalBeds}</strong></div>
          <div><span>Girls Block</span><strong>{girlsStats.occupiedBeds}/{girlsStats.totalBeds}</strong></div>
          <div><span>Available</span><strong>{allStats.vacantBeds}</strong></div>
        </div>
      </section>

      <section className="rb-control-deck" aria-label="Room filters">
        <div className="rb-search">
          <Search size={16} />
          <input
            value={roomSearch}
            onChange={(event) => setRoomSearch(event.target.value)}
            placeholder="Search room or resident..."
            aria-label="Search rooms"
          />
          {roomSearch && (
            <button type="button" onClick={() => setRoomSearch('')} aria-label="Clear room search">
              <X size={14} />
            </button>
          )}
        </div>
        <div className="rb-filter-pills" aria-label="Room status">
          {[
            ['all', 'All rooms'],
            ['available', 'Available'],
            ['full', 'Full'],
          ].map(([value, label]) => (
            <button
              type="button"
              key={value}
              className={roomStatus === value ? 'active' : ''}
              onClick={() => setRoomStatus(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          className="rb-floor-select"
          value={floorFilter}
          onChange={(event) => setFloorFilter(event.target.value)}
          aria-label="Filter by floor"
        >
          <option value="all">All floors</option>
          {allFloors.map((floor) => (
            <option value={String(floor)} key={floor}>Floor {floor}</option>
          ))}
        </select>
      </section>

      <div className="block-tabs">
        <button
          type="button"
          className={`block-tab ${blockFilter === 'all' ? 'active-all' : ''}`}
          onClick={() => setBlockFilter('all')}
        >
          All Blocks ({allStats.occupiedBeds}/{allStats.totalBeds} beds)
        </button>
        <button
          type="button"
          className={`block-tab ${blockFilter === 'boys' ? 'active-boys' : ''}`}
          onClick={() => setBlockFilter('boys')}
        >
          Boys Block ({boysStats.occupiedBeds}/{boysStats.totalBeds} beds)
        </button>
        <button
          type="button"
          className={`block-tab ${blockFilter === 'girls' ? 'active-girls' : ''}`}
          onClick={() => setBlockFilter('girls')}
        >
          Girls Block ({girlsStats.occupiedBeds}/{girlsStats.totalBeds} beds)
        </button>
      </div>

      {(blockFilter === 'all' || blockFilter === 'boys') &&
        renderSection('Boys Block', 'boys', boysRooms, boysStats)}

      {(blockFilter === 'all' || blockFilter === 'girls') &&
        renderSection('Girls Block', 'girls', girlsRooms, girlsStats)}

      {historyOpen && (
        <div className="rr-history-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setHistoryOpen(false);
        }}>
          <aside className="rr-history-drawer" role="dialog" aria-modal="true" aria-label="Room allocation history">
            <header className="rr-history-header">
              <div>
                <span>Complete residence record</span>
                <h2>Allocation history</h2>
              </div>
              <button type="button" onClick={() => setHistoryOpen(false)} aria-label="Close allocation history">
                <X size={18} />
              </button>
            </header>

            <div className="rr-history-search">
              <Search size={15} />
              <input
                value={historySearch}
                onChange={(event) => setHistorySearch(event.target.value)}
                placeholder="Search student or room..."
                aria-label="Search allocation history"
              />
              {historySearch && (
                <button type="button" onClick={() => setHistorySearch('')} aria-label="Clear history search">
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="rr-history-summary">
              <div><strong>{allocations.filter((a) => !a.vacated_at).length}</strong><span>Current</span></div>
              <div><strong>{allocations.filter((a) => a.vacated_at).length}</strong><span>Vacated</span></div>
              <div><strong>{allocations.length}</strong><span>Total records</span></div>
            </div>

            <div className="rr-history-list">
              {allocations
                .filter((a) => {
                  const query = historySearch.trim().toLowerCase();
                  return !query || `${a.student_name} ${a.student_code} ${a.building_name} ${a.room_number}`.toLowerCase().includes(query);
                })
                .map((a) => (
                  <article className="rr-history-item" key={a.id}>
                    <div className="rr-history-avatar">
                      {a.student_name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}
                    </div>
                    <div className="rr-history-main">
                      <div className="rr-history-person">
                        <strong>{a.student_name}</strong>
                        <span className={a.vacated_at ? 'vacated' : 'current'}>{a.vacated_at ? 'Vacated' : 'Current'}</span>
                      </div>
                      <p>{a.student_code} · {a.building_name} · Room {a.room_number} · Bed {a.bed_number}</p>
                      <div className="rr-history-dates">
                        <span><small>Allocated</small><strong>{a.allocated_at || 'Not recorded'}</strong></span>
                        <span><small>Vacated</small><strong>{a.vacated_at || 'Still assigned'}</strong></span>
                      </div>
                      {a.notes && <div className="rr-history-note">{a.notes}</div>}
                    </div>
                  </article>
                ))}
              {!allocations.filter((a) => {
                const query = historySearch.trim().toLowerCase();
                return !query || `${a.student_name} ${a.student_code} ${a.building_name} ${a.room_number}`.toLowerCase().includes(query);
              }).length && (
                <div className="rr-history-empty">
                  <Search size={24} />
                  <strong>No matching allocation records</strong>
                  <span>Try a different student or room search.</span>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

function AddRoomModal({ buildings, onClose, onSuccess, notify }) {
  const [form, setForm] = useState({
    building_id: buildings[0]?.id || '',
    floor: 1,
    room_number: '',
    capacity: 3,
    monthly_fee: 6500,
  });

  async function submit(e) {
    e.preventDefault();
    try {
      await apiFetch('/admin/rooms', { method: 'POST', body: JSON.stringify(form) });
      onSuccess();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <div className="modal-header">
          <h3 className="modal-title">Add New Room</h3>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="field">
            <label>Building</label>
            <select required value={form.building_id} onChange={(e) => setForm({ ...form, building_id: Number(e.target.value) })}>
              {buildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Room Number</label>
              <input className="input" required placeholder="A-301" value={form.room_number} onChange={(e) => setForm({ ...form, room_number: e.target.value })} />
            </div>
            <div className="field">
              <label>Floor</label>
              <input className="input" type="number" required min="1" value={form.floor} onChange={(e) => setForm({ ...form, floor: Number(e.target.value) })} />
            </div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Capacity (Beds)</label>
              <select value={form.capacity} onChange={(e) => setForm({ ...form, capacity: Number(e.target.value) })}>
                <option value={2}>2-Sharing</option>
                <option value={3}>3-Sharing</option>
                <option value={4}>4-Sharing</option>
              </select>
            </div>
            <div className="field">
              <label>Monthly Fee (₹)</label>
              <input className="input" type="number" required value={form.monthly_fee} onChange={(e) => setForm({ ...form, monthly_fee: Number(e.target.value) })} />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Create Room
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddInvoiceModal({ students, onClose, onSuccess, notify }) {
  const [form, setForm] = useState({
    bulk_all: true,
    student_id: '',
    title: 'Hostel & Mess Fee - Jan 2027',
    amount: 6500,
    due_date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
  });

  async function submit(e) {
    e.preventDefault();
    try {
      await apiFetch('/admin/invoices', { method: 'POST', body: JSON.stringify(form) });
      onSuccess();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <div className="modal-header">
          <h3 className="modal-title">Generate Fee Invoice</h3>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="field">
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={form.bulk_all} onChange={(e) => setForm({ ...form, bulk_all: e.target.checked })} />
              Generate for all active students
            </label>
          </div>
          {!form.bulk_all && (
            <div className="field">
              <label>Student</label>
              <select required value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })}>
                <option value="">Select Student</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.student_code})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label>Invoice Title</label>
            <input className="input" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Amount (₹)</label>
              <input className="input" type="number" required value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label>Due Date</label>
              <input className="input" type="date" required value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Create Invoice
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}


function StudentHistoryModal({ studentId, onClose, notify }) {
  const [data, setData] = useState(null);
  const [subTab, setSubTab] = useState('timings');
  const [gateForm, setGateForm] = useState({ direction: 'out', reason: '' });
  const [loading, setLoading] = useState(true);

  async function fetchHistory() {
    setLoading(true);
    try {
      const res = await apiFetch(`/admin/students/${studentId}/history`);
      setData(res);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchHistory();
  }, [studentId]);

  async function logGate(e) {
    e.preventDefault();
    try {
      await apiFetch(`/admin/students/${studentId}/gate-log`, {
        method: 'POST',
        body: JSON.stringify(gateForm),
      });
      setGateForm({ direction: gateForm.direction === 'out' ? 'in' : 'out', reason: '' });
      notify(`Logged ${gateForm.direction.toUpperCase()} timing (IST)`);
      fetchHistory();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  const st = data?.student;
  const sm = data?.summary;

  return (
    <div className="modal-backdrop sh-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="modal sh-modal">
        <div className="sh-modal-header">
          <div className="sh-profile">
            <span className="sh-avatar">
              {st ? st.name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() : 'SH'}
            </span>
            <div>
              <span className="sh-kicker">Student record</span>
              <h3>{st ? st.name : 'Loading student history...'}</h3>
              {st && (
                <p>{st.student_code} · {st.branch} · Year {st.year}</p>
              )}
            </div>
          </div>
          <button type="button" className="sh-close" onClick={onClose} aria-label="Close student history">
            <X size={18} />
          </button>
        </div>

        {loading && !data ? (
          <div className="sh-loading"><span /><p>Loading complete student history...</p></div>
        ) : (
          data && (
            <>
              <div className="sh-summary">
                <div className="sh-summary-card">
                  <span className="sh-summary-icon sh-summary-paid"><IndianRupee size={16} /></span>
                  <div><small>Total paid</small><strong>{formatINR(sm.totalPaid)}</strong></div>
                </div>
                <div className="sh-summary-card">
                  <span className="sh-summary-icon sh-summary-fees"><CreditCard size={16} /></span>
                  <div><small>Pending fees</small><strong className={sm.pendingFees > 0 ? 'is-alert' : 'is-clear'}>{formatINR(sm.pendingFees)}</strong></div>
                </div>
                <div className="sh-summary-card">
                  <span className="sh-summary-icon sh-summary-gate"><DoorOpen size={16} /></span>
                  <div><small>Gate logs</small><strong>{sm.totalGateLogs}</strong></div>
                </div>
                <div className="sh-summary-card">
                  <span className="sh-summary-icon sh-summary-record"><CalendarCheck size={16} /></span>
                  <div><small>Leaves / complaints</small><strong>{sm.totalLeaves} / {sm.totalComplaints}</strong></div>
                </div>
              </div>

              <nav className="sh-tabs" aria-label="Student history sections">
                {[
                  { id: 'timings', label: 'Gate & leaves', icon: Clock3 },
                  { id: 'payments', label: 'Fees', icon: CreditCard },
                  { id: 'rooms', label: 'Accommodation', icon: BedDouble },
                  { id: 'complaints', label: 'Support', icon: MessageSquareWarning },
                  { id: 'profile', label: 'Profile', icon: UserRound },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={subTab === t.id ? 'active' : ''}
                      onClick={() => setSubTab(t.id)}
                    >
                      <Icon size={15} /> {t.label}
                    </button>
                  );
                })}
              </nav>

              <div className="sh-content">
              {subTab === 'timings' && (
                <div>
                  <form onSubmit={logGate} className="toolbar" style={{ background: 'var(--surface-alt)', padding: 12, borderRadius: 10 }}>
                    <select
                      value={gateForm.direction}
                      onChange={(e) => setGateForm({ ...gateForm, direction: e.target.value })}
                    >
                      <option value="out">Check Out (Leaving Hostel)</option>
                      <option value="in">Check In (Returning to Hostel)</option>
                    </select>
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 200 }}
                      placeholder="Reason / Destination (e.g. Library, Market, Home)"
                      value={gateForm.reason}
                      onChange={(e) => setGateForm({ ...gateForm, reason: e.target.value })}
                    />
                    <button type="submit" className="btn btn-primary btn-sm">
                      Log Timing (IST)
                    </button>
                  </form>

                  <h4>Hostel Gate In / Out Timings</h4>
                  <div className="table-wrap" style={{ marginBottom: 16 }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Direction</th>
                          <th>Timestamp (IST)</th>
                          <th>Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.gateLogs.length === 0 ? (
                          <tr>
                            <td colSpan={3} style={{ color: 'var(--text-muted)' }}>No gate logs recorded yet.</td>
                          </tr>
                        ) : (
                          data.gateLogs.map((g) => (
                            <tr key={g.id}>
                              <td>
                                <span className={`badge ${g.direction === 'in' ? 'badge-success' : 'badge-warning'}`}>
                                  {g.direction === 'in' ? 'CHECK IN' : 'CHECK OUT'}
                                </span>
                              </td>
                              <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{g.recorded_at}</td>
                              <td>{g.reason}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <h4>Leave Departure &amp; Return Dates</h4>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Out Date → Return Date</th>
                          <th>Destination &amp; Reason</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.leaves.length === 0 ? (
                          <tr>
                            <td colSpan={3} style={{ color: 'var(--text-muted)' }}>No leave requests.</td>
                          </tr>
                        ) : (
                          data.leaves.map((l) => (
                            <tr key={l.id}>
                              <td>{l.from_date} → {l.to_date}</td>
                              <td><strong>{l.destination}</strong> — {l.reason}</td>
                              <td>{statusBadge(l.status)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {subTab === 'payments' && (
                <div>
                  <h4>Verified Payments</h4>
                  <div className="table-wrap" style={{ marginBottom: 16 }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Receipt #</th>
                          <th>Invoice</th>
                          <th>Amount</th>
                          <th>Method</th>
                          <th>Paid At (IST)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.payments.length === 0 ? (
                          <tr>
                            <td colSpan={5} style={{ color: 'var(--text-muted)' }}>No payments recorded.</td>
                          </tr>
                        ) : (
                          data.payments.map((p) => (
                            <tr key={p.id}>
                              <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{p.receipt_number}</td>
                              <td>{p.invoice_title}</td>
                              <td style={{ fontWeight: 700, color: 'var(--success)' }}>{formatINR(p.amount)}</td>
                              <td>{(p.method || '').toUpperCase()}</td>
                              <td>{p.paid_at}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <h4>All Fee Invoices</h4>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Title</th>
                          <th>Amount</th>
                          <th>Due Date</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.invoices.map((i) => (
                          <tr key={i.id}>
                            <td>{i.title}</td>
                            <td style={{ fontWeight: 700 }}>{formatINR(i.amount)}</td>
                            <td>{i.due_date}</td>
                            <td>{statusBadge(i.status)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {subTab === 'rooms' && (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Building &amp; Room</th>
                        <th>Bed</th>
                        <th>Allocated At</th>
                        <th>Vacated At</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.roomAllocations.map((a) => (
                        <tr key={a.id}>
                          <td>{a.building_name} {a.room_number}</td>
                          <td>Bed {a.bed_number}</td>
                          <td>{a.allocated_at}</td>
                          <td>{a.vacated_at || <span className="badge badge-success">Current</span>}</td>
                          <td>{a.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {subTab === 'complaints' && (
                <div>
                  <h4>Complaints</h4>
                  <div className="table-wrap" style={{ marginBottom: 16 }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Issue</th>
                          <th>Status</th>
                          <th>Created</th>
                          <th>Resolution Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.complaints.length === 0 ? (
                          <tr>
                            <td colSpan={4} style={{ color: 'var(--text-muted)' }}>No complaints raised.</td>
                          </tr>
                        ) : (
                          data.complaints.map((c) => (
                            <tr key={c.id}>
                              <td><strong>[{(c.category || '').toUpperCase()}] {c.title}</strong></td>
                              <td>{statusBadge(c.status)}</td>
                              <td>{c.created_at}</td>
                              <td>{c.admin_notes || '—'}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <h4>Visitor Entry / Exit Timings</h4>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Visitor</th>
                          <th>Purpose</th>
                          <th>Entry Time</th>
                          <th>Exit Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.visitors.length === 0 ? (
                          <tr>
                            <td colSpan={4} style={{ color: 'var(--text-muted)' }}>No visitor records.</td>
                          </tr>
                        ) : (
                          data.visitors.map((v) => (
                            <tr key={v.id}>
                              <td><strong>{v.visitor_name}</strong> ({v.relation})</td>
                              <td>{v.purpose}</td>
                              <td>{v.entry_time}</td>
                              <td>{v.exit_time || <span className="badge badge-warning">Inside</span>}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {subTab === 'profile' && (
                <div>
                  <table style={{ marginBottom: 16 }}>
                    <tbody>
                      <tr><td style={{ color: 'var(--text-muted)' }}>Full Name</td><td style={{ fontWeight: 600 }}>{st.name}</td></tr>
                      <tr><td style={{ color: 'var(--text-muted)' }}>Unique Login ID</td><td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{st.student_code}</td></tr>
                      <tr><td style={{ color: 'var(--text-muted)' }}>Email</td><td>{st.email}</td></tr>
                      <tr><td style={{ color: 'var(--text-muted)' }}>Phone</td><td>{st.phone || '—'}</td></tr>
                      <tr><td style={{ color: 'var(--text-muted)' }}>Guardian</td><td>{st.guardian_name || '—'} ({st.guardian_phone || '—'})</td></tr>
                      <tr><td style={{ color: 'var(--text-muted)' }}>Status</td><td>{statusBadge(st.status)}</td></tr>
                    </tbody>
                  </table>
                  <h4>Recent Notifications</h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 200, overflowY: 'auto' }}>
                    {data.notifications.map((n) => (
                      <div key={n.id} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', fontSize: 12 }}>
                        <strong>{n.title}</strong> — {n.message}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              </div>
            </>
          )
        )}
      </div>
    </div>
  );
}
