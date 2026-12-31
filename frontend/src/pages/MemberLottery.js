import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { PartyPopper } from 'lucide-react';
import { api, clearAuthToken } from '../api';
import { Modal, Alert, Spinner } from '../components';

const STATUS_TEXT = {
  not_started: 'The lottery has not started yet. Please come back later.',
  open: 'The lottery is open. You can draw now!',
  paused: 'The lottery is paused for now. Please try again later.',
  closed: 'The lottery is closed. Participation has ended.',
};
const PAYMENT_STATUS_TEXT = { paid: 'Paid', partially_paid: 'Partially paid', unpaid: 'Unpaid' };
const money = (value) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function MemberLottery() {
  const nav = useNavigate();
  const [me, setMe] = useState(null); const [results, setResults] = useState([]);
  const [openDetails, setOpenDetails] = useState('');
  const [confirm, setConfirm] = useState(false); const [drawing, setDrawing] = useState(false); const [wheelSpinning, setWheelSpinning] = useState(false); const [err, setErr] = useState('');
  const [wheelRotation, setWheelRotation] = useState(0); const rotationRef = useRef(0);

  const load = useCallback(async () => {
    try {
      const m = await api.get('/member/me'); setMe(m);
      if (m.has_drawn) setResults((await api.get('/member/my-result')).results || []);
      else setResults([]);
    } catch (e) { if (e.status === 401) nav('/'); else setErr(e.message); }
  }, [nav]);
  useEffect(() => { load(); }, [load]);

  async function draw() {
    setConfirm(false); setErr(''); setDrawing(true); setWheelSpinning(true);
    rotationRef.current += 360 * 8 + Math.floor(Math.random() * 360);
    setWheelRotation(rotationRef.current);
    const drawRequest = api.post('/lottery/draw').then((data) => ({ data })).catch((error) => ({ error }));
    try {
      await new Promise((resolve) => setTimeout(() => { setWheelSpinning(false); resolve(); }, 5000));
      const { error } = await drawRequest;
      if (error) {
        if (error.status === 401) nav('/');
        else { setErr(error.message); await load(); }
      } else {
        const updated = await api.get('/member/me');
        const result = await api.get('/member/my-result');
        setMe(updated); setResults(result.results);
      }
    } finally { setDrawing(false); setWheelSpinning(false); }
  }
  function logout() { clearAuthToken('member'); nav('/'); }

  if (!me && !err) return <main className="center-page"><Spinner /></main>;
  if (!me) return <main className="center-page"><div className="card narrow"><Alert>{err}</Alert><button className="btn" onClick={() => nav('/')}>Back</button></div></main>;

  return (
    <main className="center-page">
      <div className="card narrow">
        <h1>Your member account</h1>
        <p>Welcome, {me.name}!</p>
        <div className="card" aria-label="Your account details">
          <p><strong>Member ID:</strong> {me.member_code}</p>
          <p><strong>Full name:</strong> {me.name}</p>
          <p><strong>Gender:</strong> {me.gender ? me.gender[0].toUpperCase() + me.gender.slice(1) : '-'}</p>
          <p><strong>Phone:</strong> {me.phone_number || 'Not provided'}</p>
        </div>

        <div className="account-detail-actions" aria-label="Account detail sections">
          <button className={`btn ${openDetails === 'lottery' ? 'primary' : ''}`} aria-expanded={openDetails === 'lottery'} onClick={() => setOpenDetails(openDetails === 'lottery' ? '' : 'lottery')}>Lottery</button>
          <button className={`btn ${openDetails === 'payment' ? 'primary' : ''}`} aria-expanded={openDetails === 'payment'} onClick={() => setOpenDetails(openDetails === 'payment' ? '' : 'payment')}>Contribution payment</button>
        </div>
        {openDetails === 'lottery' && <div className="card" aria-label="Lottery details">
          <h2>Lottery details</h2>
          <p><strong>Lottery round:</strong> {me.lottery_round || 1}</p>
          <p><strong>Status:</strong> {STATUS_TEXT[me.lottery_status] || me.lottery_status}</p>
          <p><strong>Drawn:</strong> {me.has_drawn ? 'Yes' : 'No'}</p>
        </div>}
        {openDetails === 'payment' && <div className="card" aria-label="Contribution payment details">
          <h2>Contribution payment details</h2>
          {me.contribution ? <>
            <p><strong>Season:</strong> {me.contribution.season_name}</p>
            <p><strong>Required amount:</strong> {money(me.contribution.required_amount)} RWF</p>
            <p><strong>Amount paid:</strong> {money(me.contribution.amount_paid)} RWF</p>
            {me.contribution.payment_status !== 'paid' && <p><strong>Amount remaining to pay:</strong> {money(Math.max(0, Number(me.contribution.required_amount || 0) - Number(me.contribution.credit_applied || 0) - Number(me.contribution.amount_paid || 0)))} RWF</p>}
            <p><strong>Payment status:</strong> <span className={`pill ${me.contribution.payment_status === 'paid' ? 'ok' : 'off'}`}>{PAYMENT_STATUS_TEXT[me.contribution.payment_status] || me.contribution.payment_status}</span></p>
          </> : <p className="muted">No active season contribution is available.</p>}
        </div>}

        <p>Welcome to RUT.ALUMNI IMS. Are you ready to discover your assigned family member?</p>
        <section className="tombora-section" aria-busy={drawing}>
          <div className="wheel-stage" aria-label="TOMBORA roulette wheel">
            <div className="wheel-pointer" aria-hidden="true" />
            <div className="wheel-rim">
              <div className="wheel-disc" style={{ transform: `rotate(${wheelRotation}deg)` }}>
              </div>
              <div className="wheel-center"><span>RUT.ALUMNI IMS</span><strong>TOMBORA</strong></div>
            </div>
          </div>

          {drawing && <div className="wheel-loading" role="status"><span className="wheel-loader" aria-hidden="true" /><span>{wheelSpinning ? 'The wheel is spinning...' : 'Finishing your draw...'}</span></div>}

          {!drawing && results.length > 0 && (
            <div className="winner-card" aria-live="polite">
              <PartyPopper size={34} color="#d4a017" />
              <p className="winner-eyebrow">YOUR TOMBORA RESULT{results.length === 1 ? '' : 'S'}</p>
              <h2>Congratulations, {me.name}!</h2>
              {results.map((result) => <div className="drawn-name" key={result.draw_number}>Vote {result.draw_number}: {result.assigned_name}</div>)}
              {me.can_draw
                ? <><p className="muted">The administrator granted you one additional vote. It can only be used once.</p><button className="btn tombora" disabled={me.lottery_status !== 'open'} onClick={() => setConfirm(true)}>Use extra vote</button></>
                : <p className="muted">{results.length > 1 ? 'Your extra vote has been used. You cannot draw again this round.' : 'Your result is saved. You cannot draw again unless the administrator grants you an extra vote.'}</p>}
            </div>
          )}

          {!drawing && results.length === 0 && (
            <>
              <p className={`status ${me.lottery_status}`}>{STATUS_TEXT[me.lottery_status]}</p>
              <ol className="steps"><li>Press the TOMBORA button.</li><li>Confirm that you are ready.</li><li>Your result appears on the screen.</li></ol>
              <Alert>{err}</Alert>
              <button className="btn tombora" disabled={me.lottery_status !== 'open' || !me.can_draw} onClick={() => setConfirm(true)}>TOMBORA</button>
            </>
          )}
        </section>
        <button className="btn link" onClick={logout}>Log out</button>
      </div>
      {confirm && (
        <Modal title="Are you ready to draw your family member?" onClose={() => setConfirm(false)}
          actions={<><button className="btn" onClick={() => setConfirm(false)}>Cancel</button><button className="btn primary" onClick={draw}>Yes, TOMBORA!</button></>}>
          <p>{me.vote_count === 1
            ? 'The administrator granted one extra vote. This will use it, and you cannot draw a third time.'
            : 'You can draw once. The result cannot be changed.'}</p>
        </Modal>
      )}
    </main>
  );
}
