import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Wallet } from 'lucide-react';
import { api } from '../api';
import { Alert } from '../components';

export default function FinanceLogin() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/finance/login', { username, password });
      navigate('/finance', { replace: true, state: { role: result.user.role } });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="center-page">
      <form className="card narrow" onSubmit={submit}>
        <div className="logo"><Wallet size={36} /></div>
        <h1>Financial Staff Login</h1>
        <p className="muted">RUT. ALUMNI MIS Financial Management</p>
        <label htmlFor="finance-username">Username</label>
        <input id="finance-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
        <label htmlFor="finance-password">Password</label>
        <input id="finance-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <Alert>{error}</Alert>
        <button className="btn primary block" disabled={busy}>{busy ? 'Signing in...' : 'Login'}</button>
      </form>
    </main>
  );
}
