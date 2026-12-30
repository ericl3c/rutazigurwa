import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Alert, Spinner } from '../components';

const money = (value) => Number(value || 0).toLocaleString(undefined, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export default function Dashboard() {
  const [d, setD] = useState(null);
  const [finance, setFinance] = useState(null);
  const [financeSeason, setFinanceSeason] = useState(null);
  const [err, setErr] = useState('');
  const [financeErr, setFinanceErr] = useState('');
  const [loadingFinance, setLoadingFinance] = useState(true);

  const loadDashboard = useCallback(async () => {
    try {
      setD(await api.get('/admin/dashboard'));
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);

  const loadFinancialOverview = useCallback(async () => {
    setLoadingFinance(true);
    setFinanceErr('');
    try {
      const result = await api.get('/admin/finance/seasons');
      const seasons = result.data || [];
      const selected = seasons.find((season) => season.status === 'active') || seasons[0] || null;
      setFinanceSeason(selected);
      if (!selected) {
        setFinance(null);
        return;
      }
      const report = await api.get('/admin/finance/reports/' + selected.id);
      setFinance(report);
    } catch (e) {
      setFinanceErr(e.message);
      setFinance(null);
    } finally {
      setLoadingFinance(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    loadFinancialOverview();
  }, [loadDashboard, loadFinancialOverview]);

  if (!d && !err) return <Spinner />;

  const cards = d ? [
    ['Current round', d.round_number || 1],
    ['Total members', d.total_members],
    ['Active males', d.active_male],
    ['Active females', d.active_female],
    ['Male votes', d.male_votes],
    ['Female votes', d.female_votes],
    ['Have voted', d.drawn],
    ['Not voted yet', d.not_drawn],
    ['Lottery status', (d.lottery_status || 'not_started').replace('_', ' ')],
  ] : [];

  const summary = finance?.summary;
  const recentTransactions = (finance?.ledger || []).slice(0, 6);

  return (
    <>
      <div className="row between">
        <div>
          <h1>Administrator Dashboard</h1>
          <p className="muted">Lottery operations and financial overview.</p>
        </div>
        <button className="btn" onClick={() => { loadDashboard(); loadFinancialOverview(); }}>
          Refresh dashboard
        </button>
      </div>
      <Alert>{err}</Alert>
      {d && <div className="grid">{cards.map(([k, v]) => (
        <div className="stat" key={k}><span>{k}</span><strong>{v ?? 0}</strong></div>
      ))}</div>}

      <div className="row between">
        <div>
          <h2>Financial Overview</h2>
          <p className="muted">
            {financeSeason ? financeSeason.name + ' · ' + financeSeason.status : 'Current semester financial summary'}
          </p>
        </div>
        <Link className="btn primary" to="/admin/financial-reports">View full financial reports</Link>
      </div>
      <Alert>{financeErr}</Alert>
      {loadingFinance ? <Spinner /> : summary ? (
        <>
          <div className="grid finance-stats">
            <div className="stat"><span>Available balance</span><strong>{money(summary.available_balance)} RWF</strong></div>
            <div className="stat"><span>Opening balance</span><strong>{money(summary.opening_balance)} RWF</strong></div>
            <div className="stat"><span>Contributions received</span><strong>{money(summary.contributions)} RWF</strong></div>
            <div className="stat"><span>Donations received</span><strong>{money(summary.donations)} RWF</strong></div>
            <div className="stat"><span>Expenses paid</span><strong>{money(summary.expenses)} RWF</strong></div>
            <div className="stat"><span>Transaction charges</span><strong>{money(summary.transaction_charges)} RWF</strong></div>
            <div className="stat"><span>Pending expense approvals</span><strong>{summary.pending_expenses || 0}</strong></div>
            <div className="stat"><span>Members with outstanding balance</span><strong>{summary.members_with_balance || 0}</strong></div>
          </div>
          <div className="card">
            <div className="row between">
              <h2>Recent financial transactions</h2>
              <Link to="/admin/financial-reports">Open financial report</Link>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Direction</th><th>Amount</th></tr></thead>
                <tbody>
                  {recentTransactions.map((item) => (
                    <tr key={item.id}>
                      <td>{item.created_at ? new Date(item.created_at).toLocaleString() : '-'}</td>
                      <td>{String(item.transaction_type || '').replace(/_/g, ' ')}</td>
                      <td>{item.description || item.source_type + ' #' + item.source_id}</td>
                      <td>{item.direction}</td>
                      <td>{money(item.amount)} RWF</td>
                    </tr>
                  ))}
                  {!recentTransactions.length && <tr><td colSpan="5">No financial transactions recorded for this semester.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : !financeErr ? (
        <div className="card"><p>No financial semester has been created yet.</p></div>
      ) : null}
    </>
  );
}
