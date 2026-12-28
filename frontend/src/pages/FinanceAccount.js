import React, { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { api, clearAuthToken } from '../api';
import { Alert } from '../components';

const roleLabels = {
  financialist: 'Financialist',
  expense_approver: 'Expense Approver',
  auditor: 'Auditor',
};

function displayName(username = '') {
  const clean = String(username).replace(/[._-]+/g, ' ').trim().replace(/\s+/g, ' ');
  if (!clean) return 'Finance Staff';
  return clean.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function initials(name = '') {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length > 1) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] || 'FS').slice(0, 2).toUpperCase();
}

export default function FinanceAccount() {
  const { user } = useOutletContext();
  const name = displayName(user?.username);
  const role = roleLabels[user?.role] || 'Finance Staff';
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const result = await api.patch('/finance/account/password', {
        current_password: currentPassword,
        new_password: newPassword,
      });
      setMessage(result.message || 'Password updated.');
      clearAuthToken('finance');
      setTimeout(() => navigate('/finance/login', { replace: true }), 900);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="finance-account-page">
      <div className="finance-account-heading">
        <span className="finance-eyebrow">YOUR PROFILE</span>
        <h1>My Account</h1>
        <p className="muted">View your financial staff profile and manage your password.</p>
      </div>
      <section className="card finance-account-profile">
        <div className="finance-avatar finance-avatar-large">{initials(name)}</div>
        <div className="finance-account-identity">
          <h2>{name}</h2>
          <span className={`finance-role-badge role-${user?.role}`}>{role}</span>
          <p className="muted">@{user?.username}</p>
        </div>
        <span className="finance-active-status"><i /> Active account</span>
      </section>
      <div className="card narrow finance-password-card">
        <h2>Security</h2>
        <p className="muted">Change your own password. Your role and account status are managed by the Admin.</p>
        <Alert>{error}</Alert>
        {message && <Alert kind="success">{message}</Alert>}
        <form onSubmit={submit}>
          <label htmlFor="current-password">Current password</label>
          <input id="current-password" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
          <label htmlFor="new-password">New password (at least 10 characters)</label>
          <input id="new-password" type="password" autoComplete="new-password" minLength={10} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          <label htmlFor="confirm-password">Confirm new password</label>
          <input id="confirm-password" type="password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
          <button className="btn primary block" disabled={busy}>{busy ? 'Updating...' : 'Change password'}</button>
        </form>
      </div>
    </div>
  );
}
