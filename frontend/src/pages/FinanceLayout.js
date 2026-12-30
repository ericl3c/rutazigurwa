import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LayoutDashboard, LogOut, Menu, Wallet, CalendarDays, HandCoins, ReceiptText, ClipboardCheck, UserCircle, FileDown, UserPlus } from 'lucide-react';
import { api, clearAuthToken } from '../api';
import { Spinner } from '../components';

const roleLabels = {
  financialist: 'Accountant',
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

export default function FinanceLayout() {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api.get('/finance/me').then(setUser).catch(() => {
      clearAuthToken('finance');
      navigate('/finance/login', { replace: true });
    });
  }, [navigate]);
  function logout() {
    clearAuthToken('finance');
    navigate('/finance/login', { replace: true });
  }
  if (!user) return <main className="center-page"><Spinner /></main>;
  const name = displayName(user.username);
  const role = roleLabels[user.role] || 'Finance Staff';
  const Link = ({ to, icon: Icon, children }) => (
    <NavLink to={to} end onClick={() => setOpen(false)}><Icon size={18} />{children}</NavLink>
  );
  return (
    <div className="admin">
      <header className="topbar">
        <button className="icon-btn" onClick={() => setOpen(!open)} aria-label="Menu"><Menu /></button>
        <strong>RUT. ALUMNI MIS Finance</strong>
      </header>
      <aside className={`sidebar finance-sidebar ${open ? 'open' : ''}`}>
        <h2>RUT. ALUMNI MIS Finance</h2>
        <div className="finance-profile">
          <div className="finance-avatar">{initials(name)}</div>
          <div className="finance-profile-copy">
            <strong>{name}</strong>
            <span className={`finance-role-badge role-${user.role}`}>{role}</span>
            <small>@{user.username}</small>
          </div>
        </div>
        <nav>
          <Link to="/finance" icon={LayoutDashboard}>Overview</Link>
          {user.role !== 'expense_approver' && <Link to="/finance/seasons" icon={CalendarDays}>Semester</Link>}
          {user.role !== 'expense_approver' && <Link to="/finance/donations" icon={HandCoins}>Donations</Link>}
          {user.role === 'financialist' && <Link to="/finance/members" icon={UserPlus}>Add member</Link>}
          {user.role === 'financialist' && <Link to="/finance/reports" icon={FileDown}>Semester Reports</Link>}
          <Link to="/finance/expenses" icon={ReceiptText}>Expenses</Link>
          {user.role === 'expense_approver' && <Link to="/finance/approvals" icon={ClipboardCheck}>Expense Approvals</Link>}
          <Link to="/finance/ledger" icon={Wallet}>Ledger & Transactions</Link>
          <Link to="/finance/account" icon={UserCircle}>My Account</Link>
        </nav>
        <button className="btn link light" onClick={logout}><LogOut size={16} /> Log out</button>
      </aside>
      <section className="content"><Outlet context={{ user }} /></section>
    </div>
  );
}
