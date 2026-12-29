# Developer login provisioning

The Developer login is available at `/developer/login`. It authenticates one
email/password account, then issues a four-hour signed session for the chosen
Admin, Financialist, Auditor, or Expense Approver role. Role checks stay on the
API. Developer identities remain separate from Admin and finance staff IDs;
requests are captured in `developer_audit_logs`, including rejected API calls.
The expense approval path also stores the Developer ID separately so a
Developer cannot submit an expense as Financialist and approve it after
switching to Expense Approver.

## Render setup

1. Deploy the code so the normal backend startup migration runner applies
   `013_developer_accounts.sql`. This migration only creates Developer account
   and audit tables and adds two nullable Developer attribution columns to
   `expenses`; it does not update or delete existing rows.
2. In the Render backend service, set these environment variables:

   - `DEVELOPER_INITIAL_EMAIL` — the unique login email.
   - `DEVELOPER_INITIAL_PASSWORD` — a unique password with at least 12 characters.

3. Run `npm run create-developer` from the backend service shell once. The
   script hashes the password with bcrypt and inserts the account. It refuses
   to replace an existing account with the same email.
4. Remove `DEVELOPER_INITIAL_PASSWORD` from the Render environment after the
   command succeeds. `DEVELOPER_INITIAL_EMAIL` is not needed at runtime either.

The same variables can be used locally after applying migrations with
`npm run migrate`; then provision locally with `npm run create-developer`.
Do not put either value in source control.
