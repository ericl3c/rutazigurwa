import React, { useEffect, useState } from 'react';
import { api, fmtDate } from '../api';
import { Alert, Spinner } from '../components';

const money = (value) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export default function AdminExpenseApprovals() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [reasons, setReasons] = useState({});

  async function load() {
    setError('');
    try {
      const result = await api.get('/admin/finance/expenses');
      setRows(result.data || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function approve(id) {
    setBusyId(id); setError(''); setMessage('');
    try {
      await api.patch('/admin/finance/expenses/' + id + '/approve', {});
      setMessage('Expense approved. Your Admin username has been recorded.');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusyId(null); }
  }

  async function reject(id) {
    const reason = String(reasons[id] || '').trim();
    if (!reason) { setError('Enter a reason before rejecting an expense.'); return; }
    setBusyId(id); setError(''); setMessage('');
    try {
      await api.patch('/admin/finance/expenses/' + id + '/reject', { reason });
      setMessage('Expense rejected. Your Admin username and reason have been recorded.');
      setReasons((old) => ({ ...old, [id]: '' }));
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusyId(null); }
  }

  if (loading) return <Spinner />;
  return (
    <>
      <h1>Expense Approvals</h1>
      <p className="muted">Admin can approve or reject pending expenses. The Admin username and decision are saved in the audit history.</p>
      <Alert>{error}</Alert>
      {message && <Alert kind="success">{message}</Alert>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Expense</th><th>Submitted by</th><th>Amount</th><th>Payment method</th><th>Status</th><th>Approved / rejected by</th><th>Action</th></tr></thead>
          <tbody>
            {rows.map((row) => <tr key={row.id}>
              <td>{fmtDate(row.created_at)}</td>
              <td>{row.title}<small>{row.purpose}</small></td>
              <td>{row.recorded_by_name || 'Financial staff'}</td>
              <td>{money(row.expense_amount)} RWF</td>
              <td>{row.payment_method}</td>
              <td><span className="pill">{row.status}</span>{row.rejection_reason && <small>{row.rejection_reason}</small>}</td>
              <td>{row.approved_by_name ? <>{row.approved_by_name}<small>{row.approver_role || 'approver'}</small></> : '-'}</td>
              <td>{row.status === 'pending_approval' ? <>
                <button className="btn primary" disabled={busyId === row.id} onClick={() => approve(row.id)}>Approve</button>
                <input className="inline-reason" placeholder="Reason to reject" value={reasons[row.id] || ''} onChange={(e) => setReasons((old) => ({ ...old, [row.id]: e.target.value }))} />
                <button className="btn danger" disabled={busyId === row.id} onClick={() => reject(row.id)}>Reject</button>
              </> : '-'}</td>
            </tr>)}
            {!rows.length && <tr><td colSpan="8">No expenses found.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
