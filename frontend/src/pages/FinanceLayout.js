import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LayoutDashboard, LogOut, Menu, Wallet, CalendarDays, HandCoins, ReceiptText, ClipboardCheck, ScrollText } from 'lucide-react';
import { api, clearAuthToken } from '../api';
import { Spinner } from '../components';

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
  const Link = ({ to, icon: Icon, children }) => (
    <NavLink to={to} end onClick={() => setOpen(false)}><Icon size={18} />{children}</NavLink>
  );
  return (
    <div className="admin">
      <header className="topbar">
        <button className="icon-btn" onClick={() => setOpen(!open)} aria-label="Menu"><Menu /></button>
        <strong>RUTAZIGURWA Finance</strong>
      </header>
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <h2>RUTAZIGURWA Finance</h2>
        <p className="finance-user">{user.username} · {user.role.replace('_', ' ')}</p>
        <nav>
          <Link to="/finance" icon={LayoutDashboard}>Overview</Link>
          {user.role !== 'expense_approver' && <Link to="/finance/seasons" icon={CalendarDays}>Seasons & Contributions</Link>}
          {user.role !== 'expense_approver' && <Link to="/finance/donations" icon={HandCoins}>Donations</Link>}
          <Link to="/finance/expenses" icon={ReceiptText}>Expenses</Link>
          {user.role === 'expense_approver' && <Link to="/finance/approvals" icon={ClipboardCheck}>Expense Approvals</Link>}
          <Link to="/finance/ledger" icon={Wallet}>Ledger & Transactions</Link>
          <Link to="/finance/audit" icon={ScrollText}>Audit History</Link>
        </nav>
        <button className="btn link light" onClick={logout}><LogOut size={16} /> Log out</button>
      </aside>
      <section className="content"><Outlet context={{ user }} /></section>
    </div>
  );
}
