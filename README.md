This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Student Admissions

Apply `supabase/migrations/20261114054007_student_admission_collection.sql` before using the updated Add Student page. School owners and admins can enter optional family and admission details and download an A4 admission form after saving.

When an admission fee is entered, the full amount is collected using the selected active school cash or bank account. A manual bill number, receipt number, and payment date are required. The student, fee bill, payment, and accounting journal are saved together; an error rolls back the admission. A zero fee creates a student without a bill or payment. An A4 fee receipt is available after a paid admission.

Optional medical information is stored separately and is accessible only to active owners and admins of the student's school. Treat downloaded admission forms as confidential.

## Director-managed school branches

Apply `supabase/migrations/20270101090000_director_school_branches.sql`, `supabase/migrations/20270101100000_groups_mous_recycle_bin.sql`, and `supabase/migrations/20270101130000_restrict_school_creation.sql` before using group management. Super Admins can create Director accounts from **School Branches**, setting the Director's mobile number and password. Only Super Admins and active Sales Representatives can create schools and assign their permitted schools to a group. Each school remains a separate tenant with its own subscription and Principal login.

Directors sign in through the regular login page and see group-level student, staff, and pending-admission totals. They can generate and enable admission links for their branches. The group admission URL at `/director-admission/<group-token>` shows parents only branches with an enabled form and lets them choose an area/branch before opening its existing school-specific application form.

Apply `supabase/migrations/20270101120000_director_branch_financial_reports.sql` to enable read-only branch reports. Directors can open a linked branch to see daily receipts and payments and academic-year income and expenditure. Daily receipts follow the existing school receipt-history definition; academic-year income follows the school statistics report, so the two measures can differ.

Group and individual MOU generation uses the existing published MOU terms and per-school subscriptions. Deleting a school or Director moves the school data and affected school memberships to the Super Admin Recycle Bin for 30 days; deleting a Director also archives the schools in that Director's group. To enable automatic expiry cleanup, configure `CRON_SECRET` as a server-only Vercel environment variable. The daily Vercel Cron job in `vercel.json` calls the protected purge endpoint and permanently removes expired records and retained admission-upload files.

## Annual pricing for new schools

Apply `supabase/migrations/20270101140000_new_school_annual_tier_pricing.sql` before deploying the matching application. Older school-creation clients must refresh after the migration; the new client refuses to create schools until it is applied. New agreements use a negotiated annual school price selected by student strength, excluding applicable GST. Above 3,000 students requires a custom quotation. Confirming student strength retains the agreed annual price; existing agreements retain their original pricing basis. Plans 3 and 4 are advertised as forthcoming and cannot yet be purchased. The legacy price editor no longer controls new-school pricing; tier changes require a database migration.

## Fee Balance Reconciliation

Apply `supabase/migrations/20261216110000_reconcile_fee_bill_balances_with_receipts.sql` to reconcile existing bill paid and pending balances against recorded fee receipts. Fee summaries and reports use receipt totals when present and bill paid totals only when no receipt records exist.

## Manual Journals

Apply `supabase/migrations/20261114055807_manual_journal_book_consistency.sql` before deploying the updated journal page. Linked manual journals appear once in the cash and bank books; legacy-only entries remain visible. Saving or deleting a journal updates its accounting records atomically. Journals included in a bank reconciliation cannot be changed until the reconciliation is corrected.

## Offline Staff Attendance

To enable offline GPS check-in/out:

1. Apply `supabase/migrations/20260930130000_offline_staff_attendance.sql` to the Supabase project.
2. Configure `SUPABASE_SERVICE_ROLE_KEY` as a server-only environment variable. Do not expose it with a `NEXT_PUBLIC_` prefix.
3. Choose **Offline — save GPS locally and sync later** in Add Staff (or the staff edit page).
4. Have the staff member sign in, open **My Attendance**, and open the offline attendance screen once while connected. Allow location access; the browser caches the screen for later use.
5. If the connection drops, open the cached offline attendance screen and record check-in/out. Reconnect and open the regular attendance page before the end of that school day to sync.

Offline records are pending until the server accepts them. Sync rechecks the configured school geofence and school-day deadline; rejected events are shown and are not reported as official attendance. GPS and device time are collected by the browser and are not cryptographic proof of physical presence. Service workers and browser geolocation require HTTPS, except on localhost.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn more about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - learn more about Next.js.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy this app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app) for deployment.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
