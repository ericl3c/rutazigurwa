import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import MemberLogin from './pages/MemberLogin';
import MemberRegister from './pages/MemberRegister';
import MemberLottery from './pages/MemberLottery';
import AdminLogin from './pages/AdminLogin';
import AdminLayout from './pages/AdminLayout';
import Dashboard from './pages/Dashboard';
import Members from './pages/Members';
import LotteryControl from './pages/LotteryControl';
import Results from './pages/Results';
import AuditLog from './pages/AuditLog';
import AdminAccount from './pages/AdminAccount';
import FinanceLogin from './pages/FinanceLogin';
import FinanceLayout from './pages/FinanceLayout';
import FinanceWorkspace from './pages/FinanceWorkspace';
import FinancialUsers from './pages/FinancialUsers';
import FinanceAccount from './pages/FinanceAccount';
import FinancialAuditHistory from './pages/FinancialAuditHistory';
import AdminExpenseApprovals from './pages/AdminExpenseApprovals';
import AdminFinancialReports from './pages/AdminFinancialReports';
import DeveloperLogin from './pages/DeveloperLogin';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<MemberLogin />} />
      <Route path="/register" element={<MemberRegister />} />
      <Route path="/lottery" element={<MemberLottery />} />
      <Route path="/admin/login" element={<AdminLogin />} />
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="members" element={<Members />} />
        <Route path="lottery" element={<LotteryControl />} />
        <Route path="results" element={<Results />} />
        <Route path="audit" element={<AuditLog />} />
        <Route path="account" element={<AdminAccount />} />
        <Route path="financial-users" element={<FinancialUsers />} />
        <Route path="financial-audit" element={<FinancialAuditHistory />} />
        <Route path="financial-reports" element={<AdminFinancialReports />} />
        <Route path="expense-approvals" element={<AdminExpenseApprovals />} />
      </Route>
      <Route path="/finance/login" element={<FinanceLogin />} />
      <Route path="/developer/login" element={<DeveloperLogin />} />
      <Route path="/finance" element={<FinanceLayout />}>
        <Route index element={<FinanceWorkspace />} />
        <Route path="seasons" element={<FinanceWorkspace />} />
        <Route path="donations" element={<FinanceWorkspace />} />
        <Route path="members" element={<FinanceWorkspace />} />
        <Route path="expenses" element={<FinanceWorkspace />} />
        <Route path="reports" element={<FinanceWorkspace />} />
        <Route path="approvals" element={<FinanceWorkspace />} />
        <Route path="ledger" element={<FinanceWorkspace />} />
        <Route path="audit" element={<FinanceWorkspace />} />
        <Route path="account" element={<FinanceAccount />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
