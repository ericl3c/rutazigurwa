import React, { useEffect, useState } from 'react';
import { api, fmtDate } from '../api';
import { Alert, Spinner } from '../components';
import { downloadReportPdf } from '../utils/reportPdf';

const money = (value) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export default function AdminFinancialReports() {
  const [seasons, setSeasons] = useState([]);
  const [seasonId, setSeasonId] = useState('');
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/admin/finance/seasons').then((result) => {
      const items = result.data || [];
      setSeasons(items);
      const season = items.find((item) => item.status === 'active') || items[0];
      if (season) setSeasonId(String(season.id));
    }).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!seasonId) { setReport(null); return; }
    let active = true;
    setLoading(true); setError('');
    api.get('/admin/finance/reports/' + seasonId)
      .then((data) => { if (active) setReport(data); })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [seasonId]);

  function download() {
    if (!report) return;
    const { summary, season } = report;
    const rows = [
      ['Summary', 'Opening balance', '', money(summary.opening_balance) + ' RWF'],
      ['Summary', 'Contributions received', '', money(summary.contributions) + ' RWF'],
      ['Summary', 'Donations received', '', money(summary.donations) + ' RWF'],
      ['Summary', 'Expenses paid', '', money(summary.expenses) + ' RWF'],
      ['Summary', 'Transaction charges', '', money(summary.transaction_charges) + ' RWF'],
      ['Summary', 'Available balance', '', money(summary.available_balance) + ' RWF'],
      ...report.contributions.map((item) => ['Contribution', item.full_name + ' (' + item.member_code + ')', item.payment_status, money(item.amount_paid) + ' RWF paid; ' + money(item.remaining) + ' RWF remaining']),
      ...report.donations.map((item) => ['Donation', item.donor_name + ' · ' + item.payment_method, fmtDate(item.created_at), money(item.amount) + ' RWF · ' + (item.transaction_reference || '-')]),
      ...report.expenses.map((item) => ['Expense', item.title + ' · ' + (item.purpose || '') + ' · ' + (item.transaction_reference || '-'), item.status, money(item.expense_amount) + ' RWF · charge ' + money(item.transaction_charge)]),
      ...report.ledger.map((item) => ['Ledger · ' + item.transaction_type, fmtDate(item.created_at) + ' · ' + (item.description || item.source_type + ' #' + item.source_id), item.direction, money(item.amount) + ' RWF']),
    ];
    downloadReportPdf({
      title: 'Administrator financial report', subtitle: season.name + ' · ' + season.status,
      footerLabel: 'Confidential · Administrator financial report',
      filename: 'admin-financial-report-' + season.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.pdf',
      columns: [{ header: 'Record', dataKey: 'type' }, { header: 'Details', dataKey: 'details' }, { header: 'Status / date', dataKey: 'status' }, { header: 'Amount', dataKey: 'amount' }],
      rows: rows.map(([type, details, status, amount]) => ({ type, details, status, amount })),
    });
  }

  if (loading && !report) return <Spinner />;
  const summary = report?.summary;
  return <>
    <div className="row between"><div><h1>Financial Reports</h1><p className="muted">Read-only semester financial reports.</p></div>
      <div className="season-select"><label htmlFor="admin-report-season">Semester</label><select id="admin-report-season" value={seasonId} onChange={(e) => setSeasonId(e.target.value)}><option value="">Select semester</option>{seasons.map((season) => <option key={season.id} value={season.id}>{season.name} · {season.status}</option>)}</select></div>
    </div>
    <Alert>{error}</Alert>
    {!seasons.length && !error && <div className="card"><p>No semesters are available yet.</p></div>}
    {summary && <>
      <div className="grid finance-stats">
        <div className="stat"><span>Available balance</span><strong>{money(summary.available_balance)} RWF</strong></div>
        <div className="stat"><span>Opening balance</span><strong>{money(summary.opening_balance)} RWF</strong></div>
        <div className="stat"><span>Contributions</span><strong>{money(summary.contributions)} RWF</strong></div>
        <div className="stat"><span>Donations</span><strong>{money(summary.donations)} RWF</strong></div>
        <div className="stat"><span>Expenses paid</span><strong>{money(summary.expenses)} RWF</strong></div>
        <div className="stat"><span>Transaction charges</span><strong>{money(summary.transaction_charges)} RWF</strong></div>
        <div className="stat"><span>Pending approvals</span><strong>{summary.pending_expenses}</strong></div>
        <div className="stat"><span>Members with balance</span><strong>{summary.members_with_balance}</strong></div>
      </div>
      <div className="card"><div className="row between"><div><h2>{report.season.name}</h2><p className="muted">{report.season.start_date} – {report.season.end_date} · {report.season.status}</p></div><button className="btn primary" onClick={download}>Download PDF</button></div></div>
      <div className="card"><h2>Member contributions</h2><div className="table-wrap"><table><thead><tr><th>Member</th><th>Required</th><th>Paid</th><th>Remaining</th><th>Status</th></tr></thead><tbody>{report.contributions.map((item) => <tr key={item.contribution_id}><td>{item.full_name}<small>{item.member_code}</small></td><td>{money(item.required_amount)}</td><td>{money(item.amount_paid)}</td><td>{money(item.remaining)}</td><td>{item.payment_status}</td></tr>)}{!report.contributions.length && <tr><td colSpan="5">No contribution records.</td></tr>}</tbody></table></div></div>
      <div className="card"><h2>Donations</h2><div className="table-wrap"><table><thead><tr><th>Date</th><th>Donor</th><th>Amount</th><th>Method</th><th>Reference</th></tr></thead><tbody>{report.donations.map((item) => <tr key={item.id}><td>{fmtDate(item.created_at)}</td><td>{item.donor_name}</td><td>{money(item.amount)} RWF</td><td>{item.payment_method}</td><td>{item.transaction_reference || '-'}</td></tr>)}{!report.donations.length && <tr><td colSpan="5">No donations.</td></tr>}</tbody></table></div></div>
      <div className="card"><h2>Expenses</h2><div className="table-wrap"><table><thead><tr><th>Date</th><th>Expense</th><th>Amount</th><th>Charge</th><th>Reference</th><th>Status</th></tr></thead><tbody>{report.expenses.map((item) => <tr key={item.id}><td>{fmtDate(item.created_at)}</td><td>{item.title}<small>{item.purpose}</small></td><td>{money(item.expense_amount)} RWF</td><td>{money(item.transaction_charge)} RWF</td><td>{item.transaction_reference || '-'}</td><td>{item.status}</td></tr>)}{!report.expenses.length && <tr><td colSpan="6">No expenses.</td></tr>}</tbody></table></div></div>
      <div className="card"><h2>Ledger transactions</h2><div className="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Direction</th><th>Amount</th></tr></thead><tbody>{report.ledger.map((item) => <tr key={item.id}><td>{fmtDate(item.created_at)}</td><td>{item.transaction_type}</td><td>{item.description || item.source_type + ' #' + item.source_id}</td><td>{item.direction}</td><td>{money(item.amount)} RWF</td></tr>)}{!report.ledger.length && <tr><td colSpan="5">No ledger transactions.</td></tr>}</tbody></table></div></div>
    </>}
  </>;
}
