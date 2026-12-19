import React, { useEffect, useState, useCallback } from 'react';
import { api, fmtDate } from '../api';
import { Modal, Alert, Spinner } from '../components';

const WARN = {
  start: 'Start the lottery? Every active member can draw one random person, regardless of gender.',
  pause: 'Pause the lottery? Nobody can draw until you resume.',
  resume: 'Resume the lottery?',
  close: 'Close the lottery for now? Members will not be able to draw while it is closed.',
  new_round: 'Prepare a new round? Previous round results will remain in history.',
};

export default function LotteryControl() {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get('/admin/settings')
    .then(setS)
    .catch((e) => setErr(e.message)), []);

  useEffect(() => { load(); }, [load]);

  async function run(body) {
    setBusy(true);
    setErr('');
    try {
      await api.patch('/admin/settings', body);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
      setAsk(null);
    }
  }

  if (!s) return err ? <Alert>{err}</Alert> : <Spinner />;
  const pre = s.status === 'not_started';
  const activeCount = Number(s.active_male || 0) + Number(s.active_female || 0);

  return (
    <>
      <h1>Lottery control</h1>
      <div className="card">
        <p>Status: <span className={`status ${s.status || 'not_started'}`}>{(s.status || 'not_started').replace('_', ' ')}</span></p>
        <p>Round: <strong>{s.round_number || 1}</strong></p>
        <p>Active members: <strong>{activeCount}</strong> (Male: {s.active_male}, Female: {s.active_female})</p>
        {pre && activeCount < 2 && <div className="alert warn">Add at least two active members before starting the lottery.</div>}
        {s.started_at && <p className="muted">Started: {fmtDate(s.started_at)}</p>}
        {s.closed_at && <p className="muted">Closed: {fmtDate(s.closed_at)}</p>}
        <Alert>{err}</Alert>
        <p className="muted">Matching is fully random. Men and women can draw any other active member. Each person draws once, and each person can be selected once per round.</p>
        <div className="row gap">
          {pre && <button className="btn primary" disabled={busy || activeCount < 2} onClick={() => setAsk('start')}>Start lottery</button>}
          {s.status === 'open' && <button className="btn" disabled={busy} onClick={() => setAsk('pause')}>Pause</button>}
          {s.status === 'paused' && <button className="btn primary" disabled={busy} onClick={() => setAsk('resume')}>Resume</button>}
          {s.status === 'closed' && <button className="btn primary" disabled={busy} onClick={() => setAsk('new_round')}>Prepare new round</button>}
          {(s.status === 'open' || s.status === 'paused') && <button className="btn danger" disabled={busy} onClick={() => setAsk('close')}>Close lottery</button>}
        </div>
      </div>
      {ask && (
        <Modal title="Please confirm" onClose={() => setAsk(null)}
          actions={<><button className="btn" onClick={() => setAsk(null)}>Cancel</button><button className={`btn ${ask === 'close' ? 'danger' : 'primary'}`} disabled={busy} onClick={() => run({ action: ask })}>Yes, {ask}</button></>}>
          <p>{WARN[ask]}</p>
        </Modal>
      )}
    </>
  );
}
