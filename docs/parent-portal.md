# Parent portal rollout

Apply `20270101150000_parent_portal.sql` through the normal reviewed Supabase
migration process before deploying the application. It temporarily disables
the school module guard and normalizes existing module values, which can remove
unrecognized entitlements. Review existing data and back it up before applying
it to another database. Do not replay it on a database where it has already
been applied; reconcile migration history through the normal deployment
process. It does not create a commercial pricing plan. Configure Plan 3 pricing
and the sales catalogue separately before selling it through the commercial
workflow.

Apply `20270101160000_provision_parent_access.sql` before deploying the
provisioning API. If it was applied manually, reconcile the migration history
through the normal deployment process. School administrators can provision
access from the dashboard or student profile after independently verifying that the mobile
belongs to an authorized guardian of every selected student. Links are
explicit; they are never inferred from `students.parent_phone`.
Callers of `POST /api/admin/parents/provision` must perform the same
verification before supplying `schoolId`, `mobile`, `tempPassword`, and
`studentIds`. The API authorizes the caller and validates school ownership,
but cannot independently verify a guardian relationship.

New accounts receive the temporary password entered by the administrator,
which must be shared securely with the verified parent. The parent must change
it on first sign-in. Existing active accounts retain their credentials and
links, including links in other schools; inactive accounts are rejected.
The temporary password is optional for an existing account; if supplied, it
must contain at least eight characters and will not replace its password.
Both mapping tables and the provisioning function are service-role-only.
Never expose the service key to the browser.

Auth user creation and database linking are separate operations. If a
provisioning response reports a recovery reference, the result may have
committed even though the response failed. Check the account and student links
before cleaning up any Auth user or retrying. An Auth creation request that
fails before returning a user ID may also require investigation in Auth logs.

Only linked students whose schools have `parent_portal`, an active school,
and a current active subscription are shown. Expiry dates are inclusive and
compared in UTC. Access is checked again on parent-page requests and password
changes. No parent account can sign in until it has at least one eligible
student link. When multiple schools qualify, the first authenticated login
request returns their IDs and names without setting a session. The client
resubmits the credentials with `schoolId`; eligibility is checked again before
cookies are issued. The dashboard and password page validate supplied school
and child selections against current account links and entitlements on every
request. They accept `school` / `child` or `schoolId` / `studentId` query
parameters; conflicting or unauthorized selections are rejected.

Ensure Supabase Auth's password-sign-in rate limits and the deployment's abuse
controls are configured before exposing the login. A multi-school sign-in
performs two password-sign-in requests.

## Class teacher assignments

Apply `20270101170000_class_teacher_assignments.sql` after the parent portal
migrations and before deploying this feature. It requires the Supabase
Realtime publication. Assignment events expose no student records or handover
reasons; their RLS permits only the affected active teacher or linked parents
in an eligible Plan 3 school. Confirm Realtime is enabled for the project.

An active staff member can own multiple sections. Each section has at most one
active class teacher per academic year; a whole-class assignment is available
only while the class has no sections. Creating a section closes any existing
whole-class assignment, preserving its history. Changes and removals retain
the previous row, actor, timestamps, reason, and name snapshots. Assignment
identifiers do not block existing staff, class, section, or year deletion.

Administrators can select multiple classes or sections for one active teacher.
Each assignment is saved separately and its result is shown individually; a
partial failure does not undo successful changes. If an assignment changed
concurrently, reload the latest assignments, review the current teachers, and
retry or re-select the remaining targets.

Apply `20270101180000_plan3_teaching.sql` after the assignment migration.
The staff dashboard provides a teaching workspace for each current assignment.
Attendance, homework, marks, lesson plans, and messages are stored separately
from the assignment; a handover preserves the records while the former teacher
loses access. The database serializes teaching writes with assignment changes.
Attendance, homework, and marks appear to parents only when published; lesson
plans remain teacher-only. Messages are visible to linked parents and the
current class teacher.

Administrators publish progress reports, schedules, circulars, fee reminders,
and holidays/events from the dashboard. Progress reports and fee reminders
must target one student; other publications may be school-wide. These are
manually authored Plan 3 records, not automatically calculated balances or
copies of existing payroll calendars. Parents see only published items for their
linked child and school.

`GET /api/parent/feed` accepts `schoolId` and `studentId`; it verifies the
parent's eligible link and password-change status before returning published
items with no cache.

The SQL integration fixtures in `tests/fixtures/class-teacher-schema.sql` and
`tests/fixtures/class-teacher-check.sql` are for a **fresh disposable PostgreSQL
cluster only**, never a real school database. With `wal_level=logical`, run
the schema fixture, the migration, and then the check fixture in that order.
For the teaching fixture, add the student name/admission columns and
`parent_accounts.must_change_password` to that minimal schema, then apply the
teaching migration and run `tests/fixtures/plan3-teaching-check.sql`.
