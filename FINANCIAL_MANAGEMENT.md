# Rutazigurwa Financial Management Module

This module extends the existing Family Lottery application without replacing the lottery workflow.

## Access

- Admin: sign in at `/admin/login`, then open **Financial Staff** to create or disable Financialist, Expense Approver and Auditor accounts.
- Financial staff: sign in at `/finance/login`.
- Financial dashboard: `/finance`.

Financial staff accounts are provisioned by an Admin; there is no public staff self-registration.

## Financial rules

1. **Member contributions:** record the full amount received. Do not deduct an incoming MoMo or bank charge from the contribution.
2. **Donations:** member and external donations are credited at the full amount received. Do not deduct incoming transaction charges.
3. **Expenses:** a Financialist submits an expense. An Expense Approver must approve it before it can be paid.
4. **Expense payment charges:** when the approved expense is actually paid, the Financialist records the outgoing transaction charge. The ledger debits the expense amount and the charge separately. For example, a RWF 10,000 MoMo expense with a RWF 250 charge deducts RWF 10,250.
5. **Cash expenses:** cash expenses cannot have a mobile/bank transaction charge.
6. **Changing expenses:** an unpaid expense can be edited. Editing an approved expense returns it to pending approval. A paid expense cannot be silently edited.
7. **Season balance:** opening balance + full contributions + full donations - paid expenses - outgoing transaction charges.
8. **Carry-forward:** an Admin closes the active season and creates the next season in one database transaction. The remaining balance becomes the next season's opening balance. A transfer is recorded once; it is not treated as new income.
9. **Audit:** ledger entries and season transfer records are immutable. Corrections should be made through auditable adjustment/reversal workflows, not by editing history.
10. **Auditor:** can view financial reports, transactions and audit history but cannot record or approve transactions.

## Main screens

- `/finance`: financial overview.
- `/finance/seasons`: seasons, contribution status, partial payments and new-member sync.
- `/finance/donations`: member and external donations.
- `/finance/expenses`: expense submission, changes and payment recording.
- `/finance/approvals`: expense approval and rejection.
- `/finance/ledger`: immutable ledger.
- `/finance/audit`: financial audit history.
- `/admin/financial-users`: staff provisioning and season closing.

## Database migrations

The module adds:

- `008_financial_management.sql`
- `009_financial_ledger_immutability.sql`

The existing backend start script runs `npm run migrate` before starting the API. Verify migrations against a staging database and take a database backup before production deployment.

## Important deployment/testing note

This feature branch has not yet been merged into `main`. A live PostgreSQL migration and full React production build still need to be run before merging. Keep the pull request open until the Vercel preview and backend migration/tests are verified.
