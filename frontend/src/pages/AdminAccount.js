import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Alert } from '../components';

function displayName(username = '') {
  const clean = String(username).replace(/[._-]+/g, ' ').trim().replace(/\\s+/g, ' ');
  if (!clean) return 'Administrator';
  return clean.replace(/\\b\\w/g, (letter) => letter.toUpperCase());
}

function initials(name = '') {
  const parts = name.split(/\\s+/).filter(Boolean);
  if (parts.length > 1) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] || 'AD').slice(0, 2).toUpperCase();
}

export default function AdminAccount() {
  const [username, setUsername] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get('/admin/account').then((account) => setUsername(account.username)).catch((e) => setError(e.message)); }, []);

  async function save(e) {
    e.preventDefault(); setError(''); setMessage('');
    if (newPassword !== confirmPassword) { setError('New passwords do not match.'); return; }
    setBusy(true);
    try {
      const account = await api.patch('/admin/account', { username, current_password: currentPassword, new_password: newPassword });
      setUsername(account.username); setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      setMessage('Administrator login details updated.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const name = displayName(username);

  return <div className="finance-account-page">
    <div className="finance-account-heading">
      <span className="finance-eyebrow">ADMINISTRATOR PROFILE</span>
      <h1>My Account</h1>
      <p className="muted">View your administrator profile and manage your login details.</p>
    </div>
    <section className="card finance-account-profile">
      <div className="finance-avatar finance-avatar-large">{initials(name)}</div>
      <div className="finance-account-identity">
        <h2>{name}</h2>
        <span className="finance-role-badge role-admin">Administrator</span>
        <p className="muted">@{username || 'Loading...'}</p>
      </div>
      <span className="finance-active-status"><i /> Active account</span>
    </section>
    <form className="card account-form" onSubmit={save}>
      <h2>Account security</h2>
      <p className="muted">Update the username and password used to sign in to the admin area.</p>
      <label htmlFor="admin-username">Username</label>
      <input id="admin-username" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={50} autoComplete="username" required />
      <label htmlFor="admin-current-password">Current password</label>
      <input id="admin-current-password" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" required />
      <label htmlFor="admin-new-password">New password</label>
      <input id="admin-new-password" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} maxLength={200} autoComplete="new-password" required />
      <label htmlFor="admin-confirm-password">Confirm new password</label>
      <input id="admin-confirm-password" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} minLength={8} maxLength={200} autoComplete="new-password" required />
      <Alert>{error}</Alert>
      {message && <p className="success-message" role="status">{message}</p>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Saving...' : 'Update login details'}</button>
    </form>
  </div>;
}
