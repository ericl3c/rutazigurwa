import React, { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { Alert, Spinner } from '../components';
import { downloadReportPdf } from '../utils/reportPdf';

const money = (value) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const blank = { title: '', purpose: '', expense_amount: '', transaction_charge: '0', payment_method: 'momo', category_id: '', comment: '' };

export default function FinanceWorkspace() {
  const location = useLocation();
  const [user, setUser] = useState(null);
  const [seasons, setSeasons] = useState([]);
  const [seasonId, setSeasonId] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [contributions, setContributions] = useState([]);
  const [donations, setDonations] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [ledger, setLedger] = useState([]);
  const [categories, setCategories] = useState([]);
  const [query, setQuery] = useState('');
  const [selectedContribution, setSelectedContribution] = useState(null);
  const [payment, setPayment] = useState({ amount: '', payment_method: 'momo', transaction_reference: '', comment: '' });
  const [donation, setDonation] = useState({ donor_type: 'external', member_id: '', full_name: '', phone_number: '', amount: '', payment_method: 'momo', transaction_reference: '', comment: '' });
  const [seasonForm, setSeasonForm] = useState({ name: '', start_date: '', end_date: '', contribution_amount: '' });
  const [memberForm, setMemberForm] = useState({ full_name: '', gender: 'male', phone_number: '' });
  const [createdMember, setCreatedMember] = useState(null);
  const [expenseForm, setExpenseForm] = useState(blank);
  const [editingExpense, setEditingExpense] = useState(null);
  const [payingExpense, setPayingExpense] = useState(null);
  const [charge, setCharge] = useState('0');
  const [expenseReference, setExpenseReference] = useState('');
  const [rejectReasons, setRejectReasons] = useState({});
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reportingSeason, setReportingSeason] = useState('');

  const role = user?.role;
  const canRecord = role === 'financialist';
  const canApprove = role === 'expense_approver';
  const section = location.pathname.split('/')[2] || 'dashboard';

  const loadSeasons = useCallback(async () => {
    const r = await api.get('/finance/seasons');
    setSeasons(r.data || []);
    if (!seasonId && r.data?.length) {
      const active = r.data.find((s) => s.status === 'active') || r.data[0];
      setSeasonId(String(active.id));
    }
  }, [seasonId]);

  const loadData = useCallback(async () => {
    if (!seasonId) return;
    const canViewContributionsAndDonations = role !== 'expense_approver';
    const [d, c, dn, ex, l] = await Promise.all([
      api.get('/finance/dashboard?season_id=' + seasonId),
      canViewContributionsAndDonations ? api.get('/finance/contributions?season_id=' + seasonId) : Promise.resolve({ data: [] }),
      canViewContributionsAndDonations ? api.get('/finance/donations?season_id=' + seasonId) : Promise.resolve({ data: [] }),
      api.get('/finance/expenses?season_id=' + seasonId),
      api.get('/finance/ledger?season_id=' + seasonId),
    ]);
    setDashboard(d);
    setContributions(c.data || []);
    setDonations(dn.data || []);
    setExpenses(ex.data || []);
    setLedger(l.data || []);
  }, [seasonId, role]);

  useEffect(() => {
    let active = true;
    Promise.all([api.get('/finance/me'), api.get('/finance/seasons'), api.get('/finance/expense-categories')])
      .then(([me, ss, cats]) => {
        if (!active) return;
        setUser(me);
        setSeasons(ss.data || []);
        setCategories(cats.data || []);
        const selected = (ss.data || []).find((s) => s.status === 'active') || (ss.data || [])[0];
        if (selected) setSeasonId(String(selected.id));
      })
      .catch((e) => setError(e.message));
    return () => { active = false; };
  }, []);

  useEffect(() => { loadData().catch((e) => setError(e.message)); }, [loadData]);

  async function refresh() {
    setError('');
    await loadSeasons();
    if (seasonId) await loadData();
  }
  async function submit(work, success) {
    setBusy(true); setError(''); setMessage('');
    try { const result = await work(); setMessage(typeof success === 'function' ? success(result) : success); await refresh(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function createSeason(e) {
    e.preventDefault();
    await submit(async () => {
      const created = await api.post('/finance/seasons', seasonForm);
      await api.patch('/finance/seasons/' + created.id + '/activate', {});
      setSeasonForm({ name: '', start_date: '', end_date: '', contribution_amount: '' });
      setSeasonId(String(created.id));
      await loadSeasons();
      }, 'Semester created and activated. Member contribution records were generated.');
  }
  async function recordPayment(e) {
    e.preventDefault();
    if (!selectedContribution) return;
    await submit(async () => {
      return api.post('/finance/payments', { ...payment, contribution_id: selectedContribution.contribution_id });
    }, (saved) => {
      setPayment({ amount: '', payment_method: 'momo', transaction_reference: '', comment: '' });
      setSelectedContribution(null);
      return `Contribution recorded. System reference: ${saved.transaction_reference}`;
    });
  }
  async function createMember(e) {
    e.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      const member = await api.post('/finance/members', memberForm);
      setCreatedMember(member);
      setMemberForm({ full_name: '', gender: 'male', phone_number: '' });
      setMessage('Member added successfully.');
    } catch (e2) { setError(e2.message); }
    finally { setBusy(false); }
  }
  async function recordDonation(e) {
    e.preventDefault();
    await submit(async () => {
      return api.post('/finance/donations', { ...donation, season_id: Number(seasonId) });
    }, (saved) => {
      setDonation({ donor_type: 'external', member_id: '', full_name: '', phone_number: '', amount: '', payment_method: 'momo', transaction_reference: '', comment: '' });
      return `Donation recorded. System reference: ${saved.transaction_reference}`;
    });
  }
  async function recordExpense(e) {
    e.preventDefault();
    await submit(async () => {
      await api.post('/finance/expenses', { ...expenseForm, season_id: Number(seasonId), category_id: expenseForm.category_id || null });
      setExpenseForm(blank);
    }, 'Expense submitted for approval. Balance has not been reduced.');
  }
  async function saveExpense(e) {
    e.preventDefault();
    if (!editingExpense) return;
    await submit(async () => {
      await api.patch('/finance/expenses/' + editingExpense.id, editingExpense.form);
      setEditingExpense(null);
    }, 'Expense updated and resubmitted for approval.');
  }
  async function payExpense(e) {
    e.preventDefault();
    if (!payingExpense) return;
    await submit(async () => {
      return api.post('/finance/expenses/' + payingExpense.id + '/pay', { transaction_charge: charge, transaction_reference: expenseReference || null });
    }, (saved) => {
      setPayingExpense(null); setCharge('0'); setExpenseReference('');
      return `Expense payment recorded. System reference: ${saved.transaction_reference}`;
    });
  }
  async function approveExpense(id) {
    await submit(() => api.patch('/finance/expenses/' + id + '/approve', {}), 'Expense approved. It can now be paid.');
  }
  async function rejectExpense(id) {
    const reason = rejectReasons[id] || '';
    await submit(() => api.patch('/finance/expenses/' + id + '/reject', { reason }), 'Expense rejected. Balance was not changed.');
  }

  async function deleteSeason(season) {
    if (season.status !== 'draft' || !window.confirm(`Delete the draft semester “${season.name}”? This cannot be undone.`)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await api.delete('/finance/seasons/' + season.id);
      const refreshed = await api.get('/finance/seasons');
      const nextSeasons = refreshed.data || [];
      setSeasons(nextSeasons);
      if (String(season.id) === seasonId) {
        const nextSeason = nextSeasons.find((item) => item.status === 'active') || nextSeasons[0];
        setSeasonId(nextSeason ? String(nextSeason.id) : '');
        if (!nextSeason) {
          setDashboard(null); setContributions([]); setDonations([]); setExpenses([]); setLedger([]);
        }
      }
      setMessage(`Draft semester “${season.name}” deleted.`);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function downloadSeasonReport(season) {
    setReportingSeason(String(season.id)); setError('');
    try {
      const seasonId = String(season.id);
      const [summary, contributionsResult, donationsResult, expensesResult, ledgerResult] = await Promise.all([
        api.get('/finance/dashboard?season_id=' + seasonId),
        api.get('/finance/contributions?season_id=' + seasonId),
        api.get('/finance/donations?season_id=' + seasonId),
        api.get('/finance/expenses?season_id=' + seasonId),
        api.get('/finance/ledger?season_id=' + seasonId),
      ]);
      const rows = [
        ['Summary', 'Opening balance', '', money(summary.opening_balance) + ' RWF'],
        ['Summary', 'Contributions received', '', money(summary.contributions) + ' RWF'],
        ['Summary', 'Donations received', '', money(summary.donations) + ' RWF'],
        ['Summary', 'Expenses paid', '', money(summary.expenses) + ' RWF'],
        ['Summary', 'Transaction charges', '', money(summary.transaction_charges) + ' RWF'],
        ['Summary', 'Available balance', '', money(summary.available_balance) + ' RWF'],
        ['Summary', 'Pending expense approvals', '', String(summary.pending_expenses)],
        ['Summary', 'Members with contribution balance', '', String(summary.members_with_balance)],
        ...((contributionsResult.data || []).map((item) => ['Contribution', item.full_name + ' (' + item.member_code + ')', item.payment_status, money(item.amount_paid) + ' RWF paid; ' + money(item.remaining) + ' RWF remaining'])),
        ...((donationsResult.data || []).map((item) => ['Donation', item.donor_name + ' · ' + item.payment_method, fmtDate(item.created_at), money(item.amount) + ' RWF'])),
        ...((expensesResult.data || []).map((item) => ['Expense', item.title + ' · ' + (item.purpose || '') + (item.transaction_reference ? ' · Ref ' + item.transaction_reference : ''), item.status, money(item.expense_amount) + ' RWF; charge ' + money(item.transaction_charge)])),
        ...((ledgerResult.data || []).map((item) => ['Ledger · ' + item.transaction_type, fmtDate(item.created_at) + ' · ' + (item.description || item.source_type + ' #' + item.source_id), item.direction, money(item.amount) + ' RWF'])),
      ];
      downloadReportPdf({
        title: 'Accountant semester report',
        subtitle: season.name + ' · ' + season.status,
        footerLabel: 'Confidential · Accountant report',
        filename: 'accountant-report-' + season.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.pdf',
        columns: [
          { header: 'Record', dataKey: 'type' },
          { header: 'Details', dataKey: 'details' },
          { header: 'Status / date', dataKey: 'status' },
          { header: 'Amount', dataKey: 'amount' },
        ],
        rows: rows.map(([type, details, status, amount]) => ({ type, details, status, amount })),
      });
    } catch (e) { setError(e.message); }
    finally { setReportingSeason(''); }
  }

  if (!user && !error) return <Spinner />;
  const activeSeason = seasons.find((s) => String(s.id) === seasonId);
  const title = {
    dashboard: 'Financial Dashboard', seasons: 'Semester', members: 'Add family member',
    donations: 'Donations', expenses: 'Expense Management',
    approvals: 'Expense Approvals', ledger: 'Ledger & Transactions', reports: 'Semester Reports'
  }[section] || 'Financial Dashboard';

  const allowedSections = role === 'expense_approver'
    ? ['dashboard', 'expenses', 'approvals', 'ledger']
    : ['dashboard', 'seasons', 'donations', 'expenses', 'ledger', ...(role === 'financialist' ? ['members', 'reports'] : [])];

  if (role && !allowedSections.includes(section)) {
    return <div className="card"><h2>Access restricted</h2><p>Your {role.replace('_', ' ')} role does not have access to this section.</p></div>;
  }

  return (
    <>
      <div className="row between">
        <div><h1>{title}</h1><p className="muted">Signed in as {user?.username} · {role === 'financialist' ? 'Accountant' : role?.replaceAll('_', ' ')}</p></div>
        <div className="season-select"><label htmlFor="finance-season">Semester</label><select id="finance-season" value={seasonId} onChange={(e) => setSeasonId(e.target.value)}><option value="">Select semester</option>{seasons.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.status}</option>)}</select></div>
      </div>
      <Alert>{error}</Alert>
      {message && <Alert kind="success">{message}</Alert>}
      {!seasons.length && <div className="card"><h2>No semesters yet</h2><p>Create the first semester to start recording member contributions, donations and expenses.</p></div>}

      {section === 'dashboard' && dashboard && <>
        <div className="grid finance-stats">
          <div className="stat"><span>Available balance</span><strong>{money(dashboard.available_balance)} RWF</strong></div>
          <div className="stat"><span>Opening balance</span><strong>{money(dashboard.opening_balance)} RWF</strong></div>
          <div className="stat"><span>Contributions</span><strong>{money(dashboard.contributions)} RWF</strong></div>
          <div className="stat"><span>Donations</span><strong>{money(dashboard.donations)} RWF</strong></div>
          <div className="stat"><span>Approved expenses paid</span><strong>{money(dashboard.expenses)} RWF</strong></div>
          <div className="stat"><span>Transaction charges</span><strong>{money(dashboard.transaction_charges)} RWF</strong></div>
          <div className="stat"><span>Pending approvals</span><strong>{dashboard.pending_expenses}</strong></div>
          <div className="stat"><span>Members with balance</span><strong>{dashboard.members_with_balance}</strong></div>
        </div>
        <div className="card"><h2>Semester summary</h2><p>{activeSeason?.name || dashboard.season_name} · {dashboard.status}</p><p className="muted">Contribution payments and donations are credited at the full amount. Charges are recorded only when paying an expense.</p></div>
      </>}

      {section === 'members' && canRecord && <form className="card narrow" onSubmit={createMember}>
        <h2>Register a family member</h2>
        <label htmlFor="new-member-name">Full name</label>
        <input id="new-member-name" value={memberForm.full_name} onChange={(e) => setMemberForm({ ...memberForm, full_name: e.target.value })} maxLength="100" required />
        <label htmlFor="new-member-gender">Gender</label>
        <select id="new-member-gender" value={memberForm.gender} onChange={(e) => setMemberForm({ ...memberForm, gender: e.target.value })}><option value="male">Male</option><option value="female">Female</option></select>
        <label htmlFor="new-member-phone">Phone number (optional)</label>
        <input id="new-member-phone" type="tel" value={memberForm.phone_number} onChange={(e) => setMemberForm({ ...memberForm, phone_number: e.target.value })} />
        <button className="btn primary" disabled={busy}>{busy ? 'Saving...' : 'Add member'}</button>
        {createdMember && <p className="muted">Member ID: <strong>{createdMember.member_code}</strong></p>}
      </form>}

      {section === 'reports' && <div className="card">
        <h2>Accountant reports by semester</h2>
        <p className="muted">Download a PDF containing that semester’s financial summary, contribution status, donations, expenses and ledger transactions.</p>
        <div className="table-wrap"><table><thead><tr><th>Semester</th><th>Dates</th><th>Status</th><th>Report</th></tr></thead><tbody>
          {seasons.map((season) => <tr key={season.id}><td>{season.name}</td><td>{season.start_date} – {season.end_date}</td><td>{season.status}</td><td><button className="btn primary" onClick={() => downloadSeasonReport(season)} disabled={Boolean(reportingSeason)}>{reportingSeason === String(season.id) ? 'Preparing…' : 'Download PDF'}</button></td></tr>)}
        </tbody></table></div>
      </div>}

      {section === 'seasons' && <>
        {canRecord && <div className="card"><h2>Manage semesters</h2><div className="table-wrap"><table><thead><tr><th>Semester</th><th>Dates</th><th>Status</th><th>Action</th></tr></thead><tbody>
          {seasons.map((season) => <tr key={season.id}><td>{season.name}</td><td>{season.start_date} – {season.end_date}</td><td>{season.status}</td><td><button className="btn danger" disabled={busy || season.status !== 'draft'} title={season.status !== 'draft' ? 'Only draft semesters without financial activity can be deleted.' : 'Delete draft semester'} onClick={() => deleteSeason(season)}>{season.status === 'draft' ? 'Delete' : 'Protected'}</button></td></tr>)}
        </tbody></table></div><p className="muted">Only draft semesters with no financial records can be deleted. Active and closed semesters are protected.</p></div>}
        {canRecord && <form className="card" onSubmit={createSeason}>
          <h2>Create a semester</h2><div className="filters">
            <input placeholder="Semester name" value={seasonForm.name} onChange={(e) => setSeasonForm({ ...seasonForm, name: e.target.value })} required />
            <input type="date" aria-label="Start date" value={seasonForm.start_date} onChange={(e) => setSeasonForm({ ...seasonForm, start_date: e.target.value })} required />
            <input type="date" aria-label="End date" value={seasonForm.end_date} onChange={(e) => setSeasonForm({ ...seasonForm, end_date: e.target.value })} required />
            <input type="number" min="0" step="0.01" placeholder="Contribution per member" value={seasonForm.contribution_amount} onChange={(e) => setSeasonForm({ ...seasonForm, contribution_amount: e.target.value })} required />
          </div><button className="btn primary" disabled={busy}>Create and activate semester</button>
        </form>}
        <div className="card"><h2>Member contributions</h2><div className="filters"><input placeholder="Search name, phone or member ID" value={query} onChange={(e) => setQuery(e.target.value)} /><button className="btn" onClick={() => api.get('/finance/contributions?season_id=' + seasonId + '&q=' + encodeURIComponent(query)).then((r) => setContributions(r.data)).catch((e) => setError(e.message))}>Search</button>{canRecord && <button className="btn" onClick={() => submit(() => api.post('/finance/seasons/' + seasonId + '/sync-members', {}), 'New active members added to this semester.')}>Sync new members</button>}</div>
          <div className="table-wrap"><table><thead><tr><th>Member</th><th>Phone</th><th>Required</th><th>Paid</th><th>Credit used</th><th>Credit available</th><th>Remaining</th><th>Status</th>{canRecord && <th>Action</th>}</tr></thead><tbody>
            {contributions.map((c) => <tr key={c.contribution_id}><td>{c.full_name}<small>{c.member_code}</small></td><td>{c.phone_number || '-'}</td><td>{money(c.required_amount)}</td><td>{money(c.amount_paid)}</td><td>{money(c.credit_applied)}</td><td>{money(c.credit_available)}</td><td>{money(c.remaining)}</td><td><span className={`pill ${c.payment_status === 'paid' ? 'ok' : 'off'}`}>{c.payment_status}</span></td>{canRecord && <td><button className="btn" disabled={Number(c.remaining) <= 0 || activeSeason?.status !== 'active'} onClick={() => { setSelectedContribution(c); setPayment({ ...payment, amount: String(c.remaining) }); }}>Record payment</button></td>}</tr>)}
          </tbody></table></div>
        </div>
        {selectedContribution && canRecord && <form className="card" onSubmit={recordPayment}>
          <h2>Record contribution · {selectedContribution.full_name}</h2>
          <div className="filters"><input type="number" min="0.01" step="0.01" placeholder="Amount received (can exceed remaining)" value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} required />
            <select value={payment.payment_method} onChange={(e) => setPayment({ ...payment, payment_method: e.target.value })}><option value="momo">MoMo</option><option value="bank">Bank</option><option value="cash">Cash</option><option value="other">Other</option></select>
            <input placeholder="External transaction reference (optional)" value={payment.transaction_reference} onChange={(e) => setPayment({ ...payment, transaction_reference: e.target.value })} />
            <input placeholder="Comment" value={payment.comment} onChange={(e) => setPayment({ ...payment, comment: e.target.value })} />
          </div><p className="muted">Leave the external reference blank and the system will generate one automatically. The full amount received is added to the general balance. Any amount above the remaining contribution is saved as this member's credit for the next semester. It will not be added to the general balance a second time. Incoming MoMo charges are not deducted.</p>
          <button className="btn primary" disabled={busy}>Save payment</button> <button type="button" className="btn" onClick={() => setSelectedContribution(null)}>Cancel</button>
        </form>}
      </>}

      {section === 'donations' && <>
        {canRecord && <form className="card" onSubmit={recordDonation}><h2>Record donation</h2>
          <div className="filters"><select value={donation.donor_type} onChange={(e) => setDonation({ ...donation, donor_type: e.target.value })}><option value="external">External donor</option><option value="member">Registered member</option></select>
            {donation.donor_type === 'member' ? <input type="number" placeholder="Registered member ID" value={donation.member_id} onChange={(e) => setDonation({ ...donation, member_id: e.target.value })} required /> : <input placeholder="Donor full name" value={donation.full_name} onChange={(e) => setDonation({ ...donation, full_name: e.target.value })} required />}
            <input placeholder="Phone number (optional)" value={donation.phone_number} onChange={(e) => setDonation({ ...donation, phone_number: e.target.value })} />
            <input type="number" min="0.01" step="0.01" placeholder="Amount" value={donation.amount} onChange={(e) => setDonation({ ...donation, amount: e.target.value })} required />
            <select value={donation.payment_method} onChange={(e) => setDonation({ ...donation, payment_method: e.target.value })}><option value="momo">MoMo</option><option value="bank">Bank</option><option value="cash">Cash</option><option value="other">Other</option></select>
            <input placeholder="External transaction reference (optional)" value={donation.transaction_reference} onChange={(e) => setDonation({ ...donation, transaction_reference: e.target.value })} />
            <input placeholder="Comment" value={donation.comment} onChange={(e) => setDonation({ ...donation, comment: e.target.value })} />
          </div><p className="muted">Leave the external reference blank and the system will generate one automatically. Donations are credited in full. No incoming transaction fee is deducted.</p><button className="btn primary" disabled={busy}>Save donation</button>
        </form>}
        <div className="table-wrap"><table><thead><tr><th>Date</th><th>Donor</th><th>Type</th><th>Amount</th><th>Method</th><th>Reference</th></tr></thead><tbody>{donations.map((d) => <tr key={d.id}><td>{fmtDate(d.created_at)}</td><td>{d.donor_name}</td><td>{d.donor_type}</td><td>{money(d.amount)} RWF</td><td>{d.payment_method}</td><td>{d.transaction_reference || '-'}</td></tr>)}</tbody></table></div>
      </>}

      {(section === 'expenses' || section === 'approvals') && <>
        {section === 'expenses' && canRecord && <form className="card" onSubmit={recordExpense}><h2>Record new expense</h2>
          <div className="filters"><input placeholder="Expense title" value={expenseForm.title} onChange={(e) => setExpenseForm({ ...expenseForm, title: e.target.value })} required />
            <input placeholder="Purpose / action" value={expenseForm.purpose} onChange={(e) => setExpenseForm({ ...expenseForm, purpose: e.target.value })} required />
            <input type="number" min="0.01" step="0.01" placeholder="Expense amount" value={expenseForm.expense_amount} onChange={(e) => setExpenseForm({ ...expenseForm, expense_amount: e.target.value })} required />
            <label>Estimated transaction charge (RWF)</label><input type="number" min="0" step="0.01" placeholder="Expected MoMo / bank charge" value={expenseForm.transaction_charge} onChange={(e) => setExpenseForm({ ...expenseForm, transaction_charge: e.target.value })} required />
            <select value={expenseForm.category_id} onChange={(e) => setExpenseForm({ ...expenseForm, category_id: e.target.value })}><option value="">Category</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <select value={expenseForm.payment_method} onChange={(e) => setExpenseForm({ ...expenseForm, payment_method: e.target.value })}><option value="momo">MoMo</option><option value="bank">Bank</option><option value="cash">Cash</option><option value="other">Other</option></select>
            <input placeholder="Comment" value={expenseForm.comment} onChange={(e) => setExpenseForm({ ...expenseForm, comment: e.target.value })} />
          </div><p className="muted">Enter an estimated MoMo or bank charge. You can change it when recording the actual payment. This estimate is not deducted until payment is confirmed. Use 0 for cash or no-fee payments.</p><button className="btn primary" disabled={busy}>Submit for approval</button>
        </form>}
        <div className="table-wrap"><table><thead><tr><th>Date</th><th>Expense</th><th>Amount</th><th>Estimated / actual charge</th><th>Total deduction</th><th>Method</th><th>Reference</th><th>Status</th><th>Approved by</th><th>Actions</th></tr></thead><tbody>
          {expenses.map((e) => <tr key={e.id}><td>{fmtDate(e.created_at)}</td><td>{e.title}<small>{e.purpose}</small></td><td>{money(e.expense_amount)}</td><td>{money(e.transaction_charge)}</td><td>{money(e.total_amount_deducted)}</td><td>{e.payment_method}</td><td>{e.transaction_reference || '-'}</td><td><span className="pill">{e.status}</span>{e.rejection_reason && <small>{e.rejection_reason}</small>}</td><td>{e.approved_by_name || '-'}{e.approver_role && <small>{e.approver_role.replace('_', ' ')}</small>}</td><td>
            {canApprove && e.status === 'pending_approval' && <><button className="btn" onClick={() => approveExpense(e.id)} disabled={busy}>Approve</button><input className="inline-reason" placeholder="Reason to reject" value={rejectReasons[e.id] || ''} onChange={(ev) => setRejectReasons({ ...rejectReasons, [e.id]: ev.target.value })} /><button className="btn danger" onClick={() => rejectExpense(e.id)} disabled={busy}>Reject</button></>}
            {canRecord && ['pending_approval','rejected','approved'].includes(e.status) && <button className="btn" onClick={() => setEditingExpense({ id: e.id, form: { title: e.title, purpose: e.purpose, expense_amount: e.expense_amount, transaction_charge: e.transaction_charge ?? '0', payment_method: e.payment_method, category_id: e.category_id || '', comment: e.comment || '', receipt_url: e.receipt_url || '' } })}>Change</button>}
            {canRecord && e.status === 'approved' && <button className="btn primary" onClick={() => { setPayingExpense(e); setCharge(String(e.transaction_charge ?? '0')); }}>Record payment</button>}
          </td></tr>)}
        </tbody></table></div>
        {editingExpense && <form className="card" onSubmit={saveExpense}><h2>Change expense</h2><div className="filters">
          <input value={editingExpense.form.title} onChange={(e) => setEditingExpense({ ...editingExpense, form: { ...editingExpense.form, title: e.target.value } })} required />
          <input value={editingExpense.form.purpose} onChange={(e) => setEditingExpense({ ...editingExpense, form: { ...editingExpense.form, purpose: e.target.value } })} required />
          <input type="number" min="0.01" step="0.01" value={editingExpense.form.expense_amount} onChange={(e) => setEditingExpense({ ...editingExpense, form: { ...editingExpense.form, expense_amount: e.target.value } })} required />
          <label>Estimated transaction charge (RWF)</label><input type="number" min="0" step="0.01" value={editingExpense.form.transaction_charge} onChange={(e) => setEditingExpense({ ...editingExpense, form: { ...editingExpense.form, transaction_charge: e.target.value } })} required />
          <select value={editingExpense.form.payment_method} onChange={(e) => setEditingExpense({ ...editingExpense, form: { ...editingExpense.form, payment_method: e.target.value } })}><option value="momo">MoMo</option><option value="bank">Bank</option><option value="cash">Cash</option><option value="other">Other</option></select>
        </div><p className="muted">Changing an expense sends it back for approval. Paid expenses cannot be edited.</p><button className="btn primary" disabled={busy}>Save and resubmit</button><button type="button" className="btn" onClick={() => setEditingExpense(null)}>Cancel</button></form>}
        {payingExpense && <form className="card" onSubmit={payExpense}><h2>Record expense payment</h2><p>{payingExpense.title} · Expense {money(payingExpense.expense_amount)} RWF</p>
          <label>Actual transaction charge paid (RWF)</label><input type="number" min="0" step="0.01" value={charge} onChange={(e) => setCharge(e.target.value)} required />
          <label>External payment reference (optional)</label><input value={expenseReference} onChange={(e) => setExpenseReference(e.target.value)} placeholder="MoMo / bank reference" />
          <p className="muted">Total balance deduction: {money(Number(payingExpense.expense_amount) + Number(charge))} RWF. The amount is prefilled from the estimate. Confirm or change it to the actual MoMo or bank charge; use 0 for cash or no-fee payments.</p>
          <button className="btn primary" disabled={busy}>Confirm payment and deduct balance</button><button type="button" className="btn" onClick={() => setPayingExpense(null)}>Cancel</button>
        </form>}
      </>}

      {section === 'ledger' && <div className="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Direction</th><th>Amount</th></tr></thead><tbody>{ledger.map((l) => <tr key={l.id}><td>{fmtDate(l.created_at)}</td><td>{l.transaction_type}</td><td>{l.description || l.source_type + ' #' + l.source_id}</td><td>{l.direction}</td><td>{money(l.amount)} RWF</td></tr>)}</tbody></table></div>}

    </>
  );
}
