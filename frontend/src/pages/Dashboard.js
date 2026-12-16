import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Alert, Spinner } from '../components';

export default function Dashboard() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');

  const loadDashboard = useCallback(async () => {
    try { setD(await api.get('/admin/dashboard')); setErr(''); }
    catch (e) { setErr(e.message); }
  }, []);

  useEffect(() => { loadDashboard(); }, [loadDashboard]);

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
    ['Lottery status', (d.lottery_status || 'not_started').replace('_', ' ')]
  ] : [];

  return (
    <>
      <h1>Dashboard</h1>
      <Alert>{err}</Alert>
      {d && <div className="grid">{cards.map(([k, v]) => <div className="stat" key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>}
    </>
  );
}
