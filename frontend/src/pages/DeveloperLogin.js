import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Code2, ShieldCheck } from 'lucide-react';
import { api, clearAuthToken } from '../api';
import { Alert } from '../components';

const ROLES = [
  ['admin', 'Admin', '/admin'],
  ['financialist', 'Financialist', '/finance'],
  ['auditor', 'Auditor', '/finance'],
  ['expense_approver', 'Expense Approver', '/finance'],
];

export default function DeveloperLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function login(event) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      await api.post('/developer/login', { email, password });
      setRole('choose');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function chooseRole(selected) {
    setBusy(true); setError('');
    try {
      await api.post('/developer/select-role', { role: selected });
      navigate(ROLES.find(([key]) => key === selected)[2], { replace: true });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  function cancel() {
    clearAuthToken('developer');
    setRole(''); setPassword(''); setError('');
  }

  return (
    <main className="center-page">
      <section className="card narrow">
        <div className="logo">{role ? <ShieldCheck size={36} /> : <Code2 size={36} />}</div>
        <h1>Developer {role ? 'Role Selection' : 'Login'}</h1>
        {!role ? (
          <form onSubmit={login}>
            <label htmlFor="developer-email">Email</label>
            <input id="developer-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" maxLength="254" required />
            <label htmlFor="developer-password">Password</label>
            <input id="developer-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" maxLength="200" required />
            <Alert>{error}</Alert>
            <button className="btn primary block" disabled={busy}>{busy ? 'Signing in...' : 'Login'}</button>
          </form>
        ) : (
          <>
            <p className="muted">Choose the role for this session.</p>
            <Alert>{error}</Alert>
            <div className="stack">
              {ROLES.map(([key, label]) => <button key={key} className="btn primary block" disabled={busy} onClick={() => chooseRole(key)}>{label}</button>)}
              <button className="btn block" disabled={busy} onClick={cancel}>Cancel</button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
