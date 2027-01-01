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

Parent provisioning is a later step. A trusted provisioning process must
create a dedicated Supabase Auth user with an email and password, insert its
user ID and unique normalized 10-digit mobile into `parent_accounts`, and
explicitly link verified students through `parent_students`. Do not infer
links or create identities solely from `students.parent_phone`. The default
`must_change_password` flag requires a password change on first sign-in.
One account may be linked to multiple students, including across schools.
Both mapping tables are service-role-only; never expose the service key to
the browser.

Only linked students whose schools have `parent_portal`, an active school,
and a current active subscription are shown. Expiry dates are inclusive and
compared in UTC. Access is checked again on parent-page requests and password
changes. No parent account can sign in until it has at least one eligible
student link. When multiple schools qualify, the first authenticated login
request returns their IDs and names without setting a session. The client
resubmits the credentials with `schoolId`; eligibility is checked again before
cookies are issued. The dashboard validates school and child selections against
the current account links and entitlements on every request.

Ensure Supabase Auth's password-sign-in rate limits and the deployment's abuse
controls are configured before exposing the login. A multi-school sign-in
performs two password-sign-in requests.
