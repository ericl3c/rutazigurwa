import React, { useEffect, useState } from 'react';
import { api, fmtDate } from '../api';
import { Alert, Spinner } from '../components';

export default function FinancialAuditHistory() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/admin/financial-audit-logs')
      .then((result) => setRows(result.data || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Spinner />;
  return (
    <>
      <h1>Financial Audit History</h1>
      <p className="muted">Administrator-only record of financial staff activity and financial changes.</p>
      <Alert>{error}</Alert>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Username / ID</th><th>Role</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
          <tbody>
            {rows.map((row) => <tr key={row.id}>
              <td>{fmtDate(row.created_at)}</td>
              <td>{row.actor_username || row.details?.approver_name || row.details?.username || row.actor_user_id || 'System/Admin'}</td>
              <td>{row.actor_role}</td>
              <td>{row.action}</td>
              <td>{row.entity_type} #{row.entity_id || '-'}</td>
              <td><pre>{JSON.stringify(row.details || {}, null, 2)}</pre></td>
            </tr>)}
            {!rows.length && <tr><td colSpan="6">No financial audit activity found.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
