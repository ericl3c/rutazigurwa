import React, { useEffect, useState } from 'react';
import { api, fmtDate } from '../api';
import { Alert, Spinner } from '../components';

export default function FinancialUsers() {
  const [users, setUsers] = useState(null);
  const [seasons, setSeasons] = useState([]);
  const [form, setForm] = useState({ username: '', password: '', role: 'financialist' });
  const [closing, setClosing] = useState({ season_id: '', next_name: '', next_start_date: '', next_end_date: '', next_contribution_amount: '' });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const roleLabel = (role) => role === 'financialist' ? 'Accountant' : role.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

  async function load() {
    const [u, s] = await Promise.all([api.get('/admin/financial-users'), api.get('/admin/finance/seasons')]);
    setUsers(u.data || []);
    setSeasons(s.data || []);
  }
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  async function createUser(e) {
    e.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      await api.post('/admin/financial-users', form);
      setForm({ username: '', password: '', role: 'financialist' });
      setMessage('Financial staff account created. Share its credentials securely.');
      await load();
    } catch (e2) { setError(e2.message); }
    finally { setBusy(false); }
  }
  async function toggle(user) {
    setError(''); setMessage('');
    try {
      await api.patch('/admin/financial-users/' + user.id + '/status', { is_active: !user.is_active });
      setMessage('Staff account status updated.');
      await load();
    } catch (e) { setError(e.message); }
  }
  async function closeSeason(e) {
    e.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      const result = await api.post('/admin/finance/seasons/' + closing.season_id + '/close', {
        next_name: closing.next_name,
        next_start_date: closing.next_start_date,
        next_end_date: closing.next_end_date,
        next_contribution_amount: closing.next_contribution_amount,
      });
      setMessage('Semester closed. ' + Number(result.carried_forward_amount).toLocaleString() + ' RWF was carried forward to ' + result.next_season.name + '.');
      setClosing({ season_id: '', next_name: '', next_start_date: '', next_end_date: '', next_contribution_amount: '' });
      await load();
    } catch (e2) { setError(e2.message); }
    finally { setBusy(false); }
  }

  if (!users && !error) return <Spinner />;
  return <>
    <h1>Financial Staff & Semester Closing</h1>
    <p className="muted">Create Accountant, Expense Approver and Auditor accounts. Only the Admin can manage staff and close semesters.</p>
    <Alert>{error}</Alert>
    {message && <Alert kind="success">{message}</Alert>}
    <form className="card" onSubmit={createUser}>
      <h2>Create financial staff account</h2>
      <div className="filters">
        <input placeholder="Username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required maxLength="60" />
        <input type="password" placeholder="Temporary password (min 10 characters)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength="10" required />
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          <option value="financialist">Accountant</option>
          <option value="expense_approver">Expense Approver</option>
          <option value="auditor">Auditor</option>
        </select>
      </div>
      <button className="btn primary" disabled={busy}>Create account</button>
    </form>
    <div className="card"><h2>Financial staff accounts</h2>
      <div className="table-wrap"><table><thead><tr><th>Username</th><th>Role</th><th>Created</th><th>Status</th><th>Action</th></tr></thead><tbody>
        {(users || []).map((u) => <tr key={u.id}><td>{u.username}</td><td>{roleLabel(u.role)}</td><td>{fmtDate(u.created_at)}</td><td>{u.is_active ? 'Active' : 'Disabled'}</td><td><button className="btn" onClick={() => toggle(u)}>{u.is_active ? 'Disable' : 'Enable'}</button></td></tr>)}
      </tbody></table></div>
    </div>
    <form className="card" onSubmit={closeSeason}>
      <h2>Close semester and carry forward balance</h2>
      <p className="muted">This creates the next semester in one database transaction. The closing balance becomes the next semester opening balance. Pending or approved-but-unpaid expenses must be resolved first.</p>
      <div className="filters">
        <select value={closing.season_id} onChange={(e) => setClosing({ ...closing, season_id: e.target.value })} required>
          <option value="">Select active semester to close</option>
          {seasons.filter((s) => s.status === 'active').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <input placeholder="Next semester name" value={closing.next_name} onChange={(e) => setClosing({ ...closing, next_name: e.target.value })} required />
        <input type="date" aria-label="Next semester start date" value={closing.next_start_date} onChange={(e) => setClosing({ ...closing, next_start_date: e.target.value })} required />
        <input type="date" aria-label="Next semester end date" value={closing.next_end_date} onChange={(e) => setClosing({ ...closing, next_end_date: e.target.value })} required />
        <input type="number" min="0" step="0.01" placeholder="Contribution per member" value={closing.next_contribution_amount} onChange={(e) => setClosing({ ...closing, next_contribution_amount: e.target.value })} required />
      </div>
      <button className="btn primary" disabled={busy || !seasons.some((s) => s.status === 'active')}>Close and create next semester</button>
    </form>
  </>;
}
