import React, { useEffect, useState, useCallback } from 'react';
import { api, fmtDate } from '../api';
import { Modal, Alert, Spinner } from '../components';

const WARN = {
  start: 'Start the lottery? Members will be able to draw immediately.',
  pause: 'Pause the lottery? Nobody can draw until you resume.',
  resume: 'Resume the lottery?',
  close: 'Close the lottery for now? Members will not be able to draw while it is closed.',
  new_round: 'Prepare a new round? After setup, press Start lottery to let every member draw again. Previous round results will remain in the results history.',
};
export default function LotteryControl() {
  const [s, setS] = useState(null); const [err, setErr] = useState(''); const [ask, setAsk] = useState(null); const [busy, setBusy] = useState(false);
  const [selectedMode, setSelectedMode] = useState('one_to_one');
  const [repeatMembers, setRepeatMembers] = useState([]); const [selectedRepeatIds, setSelectedRepeatIds] = useState([]);
  const load = useCallback(() => Promise.all([api.get('/admin/settings'), api.get('/admin/repeat-match/members')])
    .then(([settings, permissions]) => {
      setS(settings); setSelectedMode(settings.matching_mode); setRepeatMembers(permissions.members);
      setSelectedRepeatIds(permissions.members.filter((m) => m.repeat_allowed).map((m) => m.id));
    }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  async function run(body) {
    setBusy(true); setErr('');
    try { await api.patch('/admin/settings', body); await load(); } catch (e) { setErr(e.message); } finally { setBusy(false); setAsk(null); }
  }
  async function saveRepeatPermissions() {
    setBusy(true); setErr('');
    try { await api.put('/admin/repeat-match/permissions', { member_ids: selectedRepeatIds }); await load(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  if (!s) return err ? <Alert>{err}</Alert> : <Spinner />;
  const pre = s.status === 'not_started'; const oneToOne = s.matching_mode === 'one_to_one';
  const hasBothGenders = s.active_male > 0 && s.active_female > 0;
  const mismatchNeedsApproval = oneToOne && !s.counts_match;
  const repeatGenderNeeded = s.active_male > s.active_female ? 'female' : 'male';
  const hasRepeatTarget = repeatMembers.some((m) => m.repeat_allowed && m.gender === repeatGenderNeeded);
  const repeatSelectionUnchanged = selectedRepeatIds.length === repeatMembers.filter((m) => m.repeat_allowed).length &&
    repeatMembers.every((m) => m.repeat_allowed === selectedRepeatIds.includes(m.id));
  const canStart = selectedMode === s.matching_mode && hasBothGenders && (!mismatchNeedsApproval || s.mismatch_approved || hasRepeatTarget);
  return (
    <>
      <h1>Lottery control</h1>
      <div className="card">
        <p>Status: <span className={`status ${s.status || 'not_started'}`}>{(s.status || 'not_started').replace('_', ' ')}</span></p>
        <p>Round: <strong>{s.round_number || 1}</strong></p>
        <p>Active males: <strong>{s.active_male}</strong> &nbsp; Active females: <strong>{s.active_female}</strong></p>
        {pre && !hasBothGenders && <div className="alert warn">Add at least one active male and one active female member before starting the lottery.</div>}
        {s.started_at && <p className="muted">Started: {fmtDate(s.started_at)}</p>}
        {s.closed_at && <p className="muted">Closed: {fmtDate(s.closed_at)}</p>}
        <Alert>{err}</Alert>

        {pre && (<>
          <label>Matching mode</label>
          <select value={selectedMode} onChange={(e) => setSelectedMode(e.target.value)} disabled={busy}>
            <option value="one_to_one">One-to-one with selected repeat-match members</option>
            <option value="open">Allow repeat matches (everyone can draw an opposite-gender member)</option>
          </select>
          {selectedMode !== s.matching_mode && <button className="btn" disabled={busy} onClick={() => run({ action: 'set_mode', matching_mode: selectedMode })}>Save matching mode</button>}
          {!s.counts_match && selectedMode === 'open' && (
            <div className="alert warn">
              Save this choice to let members draw anyone of the opposite gender, including someone already drawn by another member. With {s.active_male} active males and {s.active_female} active females, this lets everyone participate despite the gender imbalance.
            </div>)}
          {selectedMode === 'one_to_one' && (
            <section className="repeat-match-panel">
              <h2>Allow selected members to be drawn more than once</h2>
              <p className="muted">Choose active members who may receive repeat matches. Everyone can still draw only one person, and every draw remains between opposite genders.</p>
              {!s.counts_match && <p>With {s.active_male} males and {s.active_female} females, select at least one active {repeatGenderNeeded} member so the larger group can all draw.</p>}
              <div className="repeat-match-list">
                {repeatMembers.filter((m) => s.counts_match || m.gender === repeatGenderNeeded).map((m) => (
                  <label key={m.id} className="repeat-match-member">
                    <input type="checkbox" checked={selectedRepeatIds.includes(m.id)} disabled={!pre || busy}
                      onChange={(e) => setSelectedRepeatIds((ids) => e.target.checked ? [...ids, m.id] : ids.filter((id) => id !== m.id))} />
                    <span>{m.full_name} <span className="muted">({m.gender})</span></span>
                  </label>
                ))}
              </div>
              {pre && <button className="btn" disabled={busy || repeatSelectionUnchanged}
                onClick={saveRepeatPermissions}>Save repeat-match members</button>}
            </section>
          )}
          {selectedMode === 'one_to_one' && selectedMode === s.matching_mode && !s.counts_match && (
            <div className="alert warn">
              {hasRepeatTarget
                ? <>A repeat-match member has been saved for the smaller gender group. Members may draw that person more than once, while all draws remain between opposite genders.</>
                : <>There are {s.active_male} active males and {s.active_female} active females. Select and save at least one active {repeatGenderNeeded} member below to let the larger group draw, or approve the one-to-one limitation; without either choice some members may see "no eligible people left".</>}
              {s.mismatch_approved && !hasRepeatTarget ? <p><strong>You approved this policy.</strong></p> : !hasRepeatTarget && <p><button className="btn" disabled={busy} onClick={() => run({ action: 'approve_mismatch' })}>I have reviewed the numbers and approve</button></p>}
            </div>)}
          {selectedMode === 'one_to_one' && selectedMode !== s.matching_mode && !s.counts_match && (
            <div className="alert warn">Save one-to-one mode, then save the selected repeat-match members below or approve the one-to-one limitation.</div>)}
        </>)}

        <div className="row gap">
          {pre && <button className="btn primary" disabled={busy || !canStart} onClick={() => setAsk('start')}>Start lottery</button>}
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
        </Modal>)}
    </>
  );
}
