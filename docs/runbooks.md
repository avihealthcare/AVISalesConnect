# Development and operations

> Some entries below describe earlier increments and may be superseded by later entries. For the current gate and session handoff, see [PROGRESS.md](PROGRESS.md) and [ROADMAP.md](ROADMAP.md).

Prerequisite: Node.js 20 or later. Run `npm ci` then `npm run check` from the repository root. This runs syntax validation, domain unit tests, and the first migration against an isolated in-memory PGlite PostgreSQL instance with synthetic fixture identities. The fixture substitutes a minimal `auth.uid()` and is not the Supabase authentication or storage service. No real customer or employee data is used.

The pinned Supabase CLI creates local migrations with `SUPABASE_TELEMETRY_DISABLED=1 npx supabase migration new <name>`. The local Docker service was unavailable in this environment, so the migration has not been applied to the complete local Supabase stack. Before depending on it, start an isolated Supabase environment, discover the installed CLI commands with `npx supabase --help`, apply and reset migrations there, run API/RLS/storage tests and advisors, and generate database types. Do not point the local setup at a hosted project without authorization. No Supabase project configuration or seed exists yet.

There is no application server, UI, production bootstrap, backup or restore procedure. Do not use this project with real data. Role grants and a permission helper exist locally, but invitations, role administration, file access, business command handling and transactional audit still need implementation and verification before domain records are exposed. The user-created AVI Sales Connect project (ap-southeast-2) has the seven foundation migrations applied. It is not yet configured for production or real data. Hosted migration versions are reflected in local filenames. Live IndiaMART, Zoho, production hosting, real-data migration, UAT and recovery drills remain separate gates.


## Local web sign-in

Copy `.env.example` to `.env` and set the public Supabase project URL and publishable key; never add a service or secret key. Run `npm ci`, `npm run dev`, and open the local address shown. Access to organization data requires an active membership provisioned by an administrator. Invite-only signup settings have not been verified and must be configured before use. No production bootstrap or invite workflow exists yet, so a new empty project cannot sign in until those are implemented. Staff and administrators sign in with their email address and password. Invitation and recovery links use the configured Supabase Auth redirects. Confirm email delivery and a complete recovery journey before relying on them for pilot support. The web app supports customer intake, manual leads, lead follow-up and viewing converted opportunities. PWA behavior remains outstanding. Browser-based accessibility, real Auth and deactivated-session testing remain outstanding.

Local `.env` now contains the project URL and a publishable key (no service key); it is excluded from Git. The sign-in screen was visually checked locally, during the initial authoring session. See the acceptance matrix for later sign-in evidence.

The customer and lead screens use the `customer_lead_intake` migration installed on AVI Sales Connect. Access requires an active membership and effective `account.read`, `account.create`, `lead.read` or `lead.create` permissions as appropriate. The migration registers those permission codes. Assigning grants to real employees and testing the signed-in UI require provisioned identities. The test suite provisions synthetic identities in the isolated database.

## Provision an intake staff member

Create or invite the approved employee identity through Supabase Auth. Use its Auth user UUID, the app organization UUID, the person's approved display name and a unique request UUID with the following operator-only SQL command. The command requires an existing Auth identity and creates the profile if needed, active membership, an Intake Staff role grant and audit event in one transaction. The role is restricted to owned customer and lead intake, follow-up, conversion and opportunity reads. It includes no approval authority.

```sql
select private.provision_intake_staff(
  '<app organization uuid>'::uuid,
  '<auth user uuid>'::uuid,
  '<approved staff display name>',
  null,
  gen_random_uuid()
);
```

For AVI Sales Connect the app organization UUID is `e429cc69-f227-47ef-8d5d-edb87de37ba7`. The provisioning command rejects existing memberships. Use a reviewed operator change for existing members until administrative screens are available. Browser roles cannot call the command. The hosted project had zero Auth identities at setup. See the acceptance matrix and progress log for current hosted verification.

Run `npm run test:hosted` with the AVI project URL and publishable key in the ignored `.env` to check anonymous HTTP access. These checks make synthetic requests and expect denial. They require network access to Supabase. The new pipeline permission is included in the Intake Staff role. Actual staff invitations, sign-in and acceptance testing remain outstanding.

## Netlify configuration (not deployed)

The root `netlify.toml` builds with Node 22, publishes `apps/web/dist`, provides a non-forced SPA rewrite and sets baseline browser security headers. It permits connections to Supabase's `*.supabase.co` hosts; a custom Supabase domain or a future integration needs a reviewed, narrowly scoped content-security-policy update before use. Location is permitted only to the site itself; capture and consent workflows are not implemented. Deploy previews and separate environments require provider configuration, separate Supabase projects and public build variables; they are not established by this file. Do not place secret keys in frontend environment variables. Test security headers, Auth recovery, nested paths and integration connections on an authorized staging deployment before relying on this configuration. No site has been deployed by adding this file.

Netlify documentation consulted 2026-11-25: https://docs.netlify.com/build/configure-builds/file-based-configuration/ and https://docs.netlify.com/manage/routing/headers/.

## Disposable local Auth and API security test

The opt-in `npm run test:local-auth` creates synthetic identities, organizations, permissions and audit records. Run it **only against a disposable local stack**, never a shared development or hosted database; synthetic records persist until the disposable stack is reset. Start a separate temporary project containing copies of `supabase/migrations` with the pinned CLI. Check that the local stack is healthy and that the database container belongs to that project. Set `CONFIRM_DISPOSABLE_LOCAL_SUPABASE=yes`, `LOCAL_SUPABASE_URL` to its HTTP loopback API URL, `LOCAL_SUPABASE_ANON_KEY` and `LOCAL_SUPABASE_SERVICE_KEY` to its local-only keys, and `LOCAL_SUPABASE_DB_CONTAINER` to its database container name. Supply secrets through a protected environment, not source control, command transcripts or output. The test rejects non-loopback URLs but this is not a substitute for verifying the container. It uses an operator connection to create synthetic fixtures and changes no hosted resources. The test verifies actual password authentication for staff and administrators, record isolation, permissions and scope, concurrent retries, conflicting-key rejection, private attachment restrictions, expired provider-session denial and inactive membership denial with an existing token. Full scenario coverage is tracked in the acceptance matrix.

On 2026-11-25 Docker Desktop was reachable outside the restricted process; the isolated stack was initialized in `/private/tmp/avi-salesconnect-local`. The first Auth test found TOTP disabled by the generated local defaults. TOTP was enabled in that temporary configuration, the isolated stack restarted, and the test passed. This setting does not configure hosted Auth. The local `supabase db reset --no-seed` targeted port 54322 and successfully reapplied all 11 migrations. A missing seed warning on initial startup is expected; the test creates synthetic fixtures explicitly.

The file staging migration is fail-closed metadata only. It does not create a bucket or allow users to upload or retrieve files. The local integration test also inserts synthetic staging metadata and checks a size rejection, append-only enforcement and private API denial; it does not upload files or exercise Storage. Do not interpret this as a file-security release gate. For recovery, follow the file staging design in `docs/schema.md`; do not remove records or objects from a non-disposable environment without a reviewed recovery plan.

### Verify quarantine and client database types

Copy the latest migrations into the same disposable project and run `SUPABASE_TELEMETRY_DISABLED=1 npx supabase db reset --no-seed --workdir /private/tmp/avi-salesconnect-local`. Confirm the reset targets the loopback database and that the project contains only synthetic data. Run the opt-in Auth test above. It writes a synthetic object to the private quarantine bucket with the test service credential, checks that even the record owner cannot upload to the exact reserved path or mint an upload link, and checks that no application session can read or sign the object. The fixture also checks the public route, denial of overwrite and removal by the owner, and retained bytes. On success it removes the synthetic object through the Storage API. If the test stops before cleanup, use the trusted Storage API to remove its synthetic object in the disposable project only.

Run `SUPABASE_TELEMETRY_DISABLED=1 npx supabase db advisors --type security --level warn --fail-on warn --workdir /private/tmp/avi-salesconnect-local`. To review type drift, run `SUPABASE_TELEMETRY_DISABLED=1 npx supabase gen types typescript --schema public --workdir /private/tmp/avi-salesconnect-local` and compare the result to `packages/domain/database.types.ts`. The local generator includes `ComputedFields` metadata and can omit PostgREST version metadata. Keep the public table and RPC contracts aligned. Generate client types only for the exposed schema.

Production file handling still requires a chosen scanner, server-side byte checks, secure promotion, scoped version retrieval and a storage/database restore rehearsal. Preserve quarantine access restrictions during a repair and use Storage APIs for object operations. See [schema and recovery](schema.md#private-quarantine-bucket-2026-11-25).

## Repository local configuration

The checked-in local configuration uses Postgres 17, disables automatic exposure of newly created tables, and disables public signup. The app can be tested with email/password alone. It identifies the disposable SalesConnect stack as `avi-salesconnect-local` and uses ports 54321 for the API and 54322 for the database. Check for local port conflicts before starting. For development sign-in, use local synthetic user provisioning and the local public API settings in `.env`. Keep operator credentials outside Vite and Git. Local configuration does not configure the hosted project.

### Synthetic staff and browser checks

After starting the stack from this repository, run `npm run dev:bootstrap -- --disposable` to create a synthetic organization and one intake user. The command checks the running database container's project and workspace labels and accepts only the fixed loopback API address. Each successful run prints disposable credentials to the local terminal. Do not use them outside this stack.

With Chrome installed and port 5173 free, run `npm run test:e2e`. The test server uses the local API and receives only the local browser key. Each test creates a synthetic staff account and checks email/password sign-in, linked customer and lead creation, refresh and sign-out. The three projects exercise desktop, tablet and phone viewport sizes. The tests do not require a live provider or hosted credentials.

For an authorized staff pilot, configure the cloud sign-in URL as the Supabase Auth Site URL and verify the exact allowed redirect and a working invitation delivery channel. Invite approved staff using Supabase Auth, then provision their existing Auth user IDs into the intended organization with the least-privilege intake role. Verify password setup and organization access with the recipients. The local test can exercise a disposable invitation without delivering email using `npm run dev:bootstrap -- --disposable --invite-link`.

### Private attachments and format validation

Apply the WebP receipt migration and the attachment format policy migration, then deploy `private-files` with JWT verification before publishing the updated web picker. The worker uses the configured `AVI_FILE_ALLOWED_ORIGIN` or defaults to the AVI Netlify pilot. `AVI_PRIVATE_FILES_ENABLED=false` pauses uploads and downloads. No external scanner or scanner credentials are used.

The worker accepts PDF, Word (.docx), Excel (.xlsx) and the raster image formats in the shared allowlist. It validates the filename, declared format, byte signature and purpose-specific size before writing private Storage. It binds validation to the uploaded bytes. Previously released files remain accessible to authorized staff, including historical tender ZIP files. Retry partial uploads with the original bytes. The file picker and database reject new standalone ZIP files, executables, SVG and macro-enabled Office formats.

Use the loopback origin and `TEST_LOCAL_FILE_EDGE=yes` to verify authentic upload, validation, download and scope denial on a disposable stack. In the pilot, use synthetic documents to test valid and invalid types, the 50 MiB tender boundary and restricted pricing documents. For recovery, pause the file service if needed and fix forward. Preserve Storage objects and historical scan and format-validation audit records. Avoid logging file contents or credentials.

### Release the email/password sign-in change

Apply the database migrations, including `20261126105358_email_password_access.sql`, before releasing the frontend. If the pilot uses attachments, deploy the matching private file Edge function before the web release. For forward recovery, redeploy an email/password-compatible app and file handler and correct the affected authorization function in a new migration while preserving grants and audit history.

For an account enrolled before this change, Supabase Auth still checks the verified factor when changing or recovering the password. A provider administrator can review and remove legacy factors with the supported Auth controls when the organization authorizes that change. Verify password recovery on an approved test identity without a factor. [Supabase Auth password update checks](https://github.com/supabase/auth/blob/master/internal/api/user.go)

### Visiting-card lead intake

Keep the `visiting_card_lead_intake` migration and deploy the upload-only `scan-visiting-card` Edge function with JWT verification. Set `AVI_CARD_ALLOWED_ORIGIN` if the production CRM origin differs from the AVI SalesConnect Netlify pilot. The function limits each member to 40 card uploads per hour.

The web build copies the pinned Tesseract worker, WebAssembly core and English recognition model into `/card-ocr/` on the CRM origin. The browser loads those files when a rep chooses Extract Details and reads the prepared front and optional back there. The feature requires no OCR provider credential. Keep worker and model files on the CRM origin and preserve the worker and WebAssembly CSP permissions. Test OCR with a clear two-sided synthetic card and keep the manual-review path available. [Tesseract.js local installation](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md)

The private `lead-cards` bucket retains the exact original images at save time. Keep card files isolated from direct download. Review orphaned uploads through an authorized server process and reconcile their paths against attachment records before cleanup. Downloads require integration with the approved clean-file workflow.

For local verification, serve Edge functions with the loopback app as `AVI_CARD_ALLOWED_ORIGIN`, then set `TEST_LOCAL_CARD_EDGE=yes` when running Playwright. The card test runs real browser OCR on synthetic images, checks that extraction makes no upload or external request, and verifies the original upload after save.

### Customer consolidation and User Management

Apply the unified customer/lead migration, then the User Management migration. Deploy the `admin-users` Edge function with JWT verification and set `AVI_ADMIN_ALLOWED_ORIGIN` if the application uses an origin other than the AVI Netlify pilot. The existing Supabase project secrets supply the service credentials. Enable `VITE_USER_MANAGEMENT_ENABLED` in the Netlify build after the migration and the endpoint are active. Keep Auth credentials in the server function and share temporary passwords via the organization’s approved private process.

The first password change activates a newly provisioned membership. Admin password resets temporarily suspend access and invalidate old sessions for that Auth identity. A reset interrupted between Auth and workspace updates can be retried after the three-minute lease. This workflow restricts administrator password reset to single-organization Auth identities and protects self-deactivation and self-demotion. Existing staff handover remains available if work should be reassigned first.

### Field Operations pilot release

Apply `20261128103207_complete_field_operations.sql` and `20261128103218_enforce_employee_gps_retention.sql` before publishing the frontend. Before choosing a hosted environment, check its migration history and confirm the approved GPS retention period and the account used to review exceptions. Use synthetic staff, dates, coordinates and attachments in the pilot. Smoke-test an authorized rep, a manager for that rep and a user without the field modules. Confirm a denied location request allows a reasoned exception, attendance and visits remain independent, a duplicate check-in does not create a second record and task retries return the existing task. Confirm private attachment validation separately. If a release needs recovery, stop new evidence collection and fix forward without deleting prior attendance, visit, GPS or audit records. The retired field write path lacks the new evidence checks.

### Institutional tenders

Apply the institutional tender migration before releasing the matching browser build. Deploy the compatible private-files worker for PDF, image, DOCX and XLSX attachments up to 50 MiB. Verify that a format-validated synthetic file can be read by an authorized user and that incomplete, previously rejected and restricted pricing files stay unavailable across download and preview. The older CRM attachment limits continue to apply outside tenders. If the updated file worker is unavailable, keep quarantine closed.
### Travel and Expenses pilot release

Apply the Travel and Expenses workspace migration before publishing the updated Netlify app. Publish AVI's effective expense policy in Expense Settings, including category caps and receipt thresholds, service-dated mileage rates, and independent manager, senior and finance routes. Use User Management for the separate finance access flag. A missing policy or reviewer blocks the affected calculation or handoff. Use only synthetic claims for workflow smoke tests. Test period grouping, approval separation, an evidence-backed manual reimbursement and a repeat payment-reference denial on the disposable stack. Payment-batch CSV exports pending balances. The Zoho Books `.xls` export includes recorded, unreversed reimbursements and uses the exact Expense Account and Paid Through names chosen by Accounts. Use separate batches for payments from different accounts. In Zoho Books, open Purchases → Expenses → More → Import Expenses, then review account mappings, dates, and the preview before importing. The application records export activity without submitting the workbook to Zoho.

For recovery, roll back the frontend and use a forward database correction that preserves grouped-entry links, receipt evidence, claim versions and the payment ledger.

### Foundation gate rehearsal before Demonstration Management

Use a separate authorized hosted staging project or branch with synthetic data. Record the release SHA, migration version, file worker version, configured origin and execution date. Create an owner and peer in one organization and a user in another. Check their actual signed-in data API and authenticated file responses. Test guessed lead, tender-document and expense-receipt IDs, own-record access, cross-organization and edited-metadata denial, direct mutation denial, deactivated membership with a still-valid token and an expired file session. Compare unauthorized file status and body to a random file ID. Verify that even the file owner cannot mint a direct Storage URL.

Run `node --test tests/integration/staging-foundation.test.js` before and after the restore with `CONFIRM_AVI_STAGING=synthetic-only`, `AVI_STAGING_URL`, `AVI_STAGING_PUBLISHABLE_KEY` and `AVI_STAGING_FIXTURE` set in a protected environment. The fixture is a mode-0600 JSON file kept outside the repository. It contains `origin`, `organization`, `lead`, `tender`, `claim`, three `{email,password}` identities under `owner`, `peer` and `outsider`, and `{stage,path,sha256}` entries under `tenderAttachment` and `receipt`. Use only independently provisioned `example.invalid` identities. The signed-in checks reject the live project URL. Separately deactivate and expire isolated test sessions through the staging operator, keeping a test client's original token in memory to verify that access stops immediately. Remove the local fixture after recording the results.

Record a matched database restore point and separate encrypted copies of synthetic Storage objects with their object keys, MIME types and SHA-256 digests. Supabase database backups include Storage metadata but exclude object bytes. Restore the database only to the disposable target. Reapply staging configuration, Auth redirects and worker secrets separately. Restore object bytes under the original keys through the Storage API. Verify exact SHA-256, attachment counts, authorized reads, continued peer and anonymous denial, and history integrity. Record achieved recovery point and elapsed recovery time. The live pilot is outside the restore target. [Supabase database backups](https://supabase.com/docs/guides/platform/backups)

### Demonstration Management staging acceptance

Apply both demonstration migrations after the staging security gate. Seed a synthetic patient-free product, customer, site, lead and six synthetic identities. Give the rep, engineer, peer and reporting manager the Demonstrations module and Task access. Set a reporting line for the rep and use a separate administrator to grant Demo Service Access to the engineer. Use the existing private-file worker and the explicitly allowed frontend origin. Default settings are a 2-day transit buffer and reminders 3 and 1 days before return. The `avi-demo-returns` Cron job reconciles active reminders and escalations every 15 minutes. Review its latest status and retain prior task history. A rollback restores the previous interface and pauses this job only if a forward correction is needed. Keep the fleet, custody, attachment and audit data.

The opt-in `node --test tests/integration/staging-demonstrations.test.js` uses the same protected staging variables as the foundation test. The fixture additionally contains `account`, `site`, `product` and `{email,password,member}` entries for the manager, engineer and administrator. Include the peer's membership ID. For the responsive Chrome test, run the web app against the staging URL at `http://localhost:5173` and set `AVI_DEMO_PREVIEW_URL` to that origin. This suite creates only synthetic demo workflow records. It refuses the live database.

### Product Catalogue rollout

Confirm release authorization and check the target migration history, membership permissions and legacy product/PO counts. Take the normal pre-release backup, then apply `20261201095005_product_master_and_module_retirement.sql` before publishing the matching frontend. Verify product IDs, retired route and command denial, tender PO and payment updates, and results for Admin, standard sales and pricing-granted accounts. With synthetic literature, verify shared-link expiry and revocation. Check private table grants and the one token-scoped anonymous endpoint. Use approved product data and HTTPS assets supplied by AVI for catalogue onboarding.

If the verification fails before publication, halt the frontend release. Recover with a reviewed forward migration and matching frontend against the preserved rows and pre-release permission snapshot. An older frontend on its own cannot restore removed route permissions or retired write commands.

### QA release checks

Test the QA workflow migration and updated `admin-users` worker against disposable data before requesting pilot publication. Use loopback CORS origins for card, file and user-management workers. Confirm the migration before deploying the worker and frontend. Recheck Manager versus Standard User access, preserved reporting lines and expiring field GPS, the defaults and a more-specific mileage rule, and overlapping reservations before rollout. Keep the previous frontend bundle for recovery. Correct database rules with a forward migration while retaining approved revisions, tender awards and activity history.

### Mobile workspace release checks

Apply the mobile workspace migration before publishing the app. It extends the existing workspace access response, adds lead capture contact details and exposes the scoped on-demand coordinate lookup. Verify a clean migration on a disposable stack, then test a cold sign-in, a same-tab reload with delayed permissions validation, repeated refresh/focus events, sign-out and member deactivation. Include mobile quick actions and a portrait or sideways front image with an independently rotated back image. Test GPS warm-up and watch cleanup locally, then verify permission denial, poor accuracy and check-in and check-out separately on a physical iOS and Android device. Map links open only when the employee chooses them. Verify that expired points remain unavailable and that the existing retention job continues to run.

### Mobile Leads capture release checks

Apply the mobile Leads capture migration before a frontend rollout. In a disposable environment, run the foundation database test and the mobile workspace, intake and visiting card browser suites. Check the camera and gallery with a synthetic QR, native phone contacts on Android, the `.vcf` and Quick Paste fallbacks on iOS, and the scan review on both. Verify list search and filters, the desktop view preference, permission-gated field actions, and check-in for a linked and an unlinked lead. The recovery path is to restore the preceding app and private functions while retaining the new source labels and any committed visit links.

### Mobile visit check-in

Apply the visit target search migration before publishing the check-in frontend. In a disposable browser session, test Existing Customer, Active Lead, New Provisional, and an existing visit plan. Verify early lock, weaker indoor readings, timeout, permission changes, retry, cancellation, and a selected site outside its configured radius. Rehearse on physical iOS and Android devices before relying on indoor acquisition. A front-end rollback can retain the additive search RPC and all previously saved visit evidence.

### Task and visit workspace redesign

Apply the field workspace redesign function migration in the authorized target before publishing the matching frontend. Run the Field Operations, QA navigation and mobile workspace browser suites against a disposable database. Verify that task link, assignee, start, reasoned completion and reschedule work with a scoped account. Open a planned check-in from the same IST day and verify the linked site, lead and contact. Exercise both a provisional plan and an existing customer on the planner. The local GPS simulations cover permission changes, the coarse fix, scheduled high-accuracy refinement, timeout and disposal. Recheck physical indoor and outdoor capture on iOS and Android before relying on location accuracy. Recover by restoring the previous frontend bundle. Any database correction should retain committed records, GPS evidence and audit history.

### Travel & Expenses redesign release

For an authorized release, deploy the bucket-aware `private-files` worker first. It supports both existing reservations and the new bucket. Apply `20261207044737_expense_workspace_redesign` before publishing the frontend. Retain existing Storage objects and claim history. In a synthetic organization, exercise both vehicle rates, bulk submission, the assigned review chain, monthly exports, and an evidence-backed payment. Check that a missing published service-date policy leaves the draft intact, and that changing the current rate leaves submitted claim amounts unchanged. Upload a photo and PDF, read them through the authorized inspector, and compare unauthorized and unknown receipt responses. Confirm direct Storage operations fail for browser roles. Check desktop split review and the phone drawer, and confirm the checkout shortcut still attaches the visit.

To recover the UI, restore the previous frontend and keep the bucket-aware worker. Keep the additive migration in place so existing reservations, receipt locations, submitted snapshots and audit history remain valid. Correct database behavior with a forward migration.

### Admin-only expense approval

For an authorized rollout, apply `20261207071349_admin_expense_approval.sql`, publish the compatible frontend, then add the verified AVI organization ID to `private.admin_expense_workspaces`. The table is private. Enable the policy only for the authorized workspace. Confirm an independent active Admin is available, verify the existing submitted requests appear in the Admin queue, and check that Manager and delegated Finance decision commands fail. Check manager read-only team CRM and personal expense entry. Refresh workspace access after activation. No claim resubmission or reviewer configuration is needed.

To recover, remove the organization from the mode table and restore a compatible frontend. The original route configuration, claim versions, approval history and ledger survive. For any still-open request submitted during Admin-only mode, apply the previous workflow's eligible reviewer configuration and retry routing. Preserve committed approvals and payments.

### Desktop Leads redesign release

For an authorized rollout, apply `20261207072608_desktop_lead_next_action.sql` before publishing the desktop frontend. Verify the due-today and overdue views in IST, search, all six table columns, the pipeline and tab widths, and scoped detail and visit scheduling actions. Use a synthetic lead with equipment, contact, a scheduled follow-up and a duplicate to check the record views and merge dialog. If the frontend needs to be rolled back, the additive list projection can remain deployed.

### Attendance and shared location capture release

On an authorized release, apply `20261207115042_attendance_staff_log.sql` before publishing the frontend. Verify the HTTPS response permits `geolocation=(self)`. Use synthetic attendance records on the hosted smoke test and validate both punch links, the filtered CSV, Admin access, and ordinary staff denial. Check a permitted, blocked and weak GPS flow in Safari and Chrome on physical devices. Keep the additive database projection and duration field if reversing the frontend.

### Customer ownership and checkout

Apply `20261208064052_customer_owners_and_visit_evidence.sql` before an authorized frontend release. Review the legacy primary-owner backfill and identify accounts without an active sales owner before enabling staff verification. With synthetic users, assign two reps to a customer, confirm direct, list and picker access, replace one rep, and confirm the removed user loses access. Check that the Admin can still view both accounts. Verify fresh check-in and checkout coordinates with a customer without registered coordinates, and verify outcome-only checkout after an unavailable GPS attempt.

Retain the ownership relation, audit events and legacy site records when reverting the frontend. Restore an earlier access policy only through a reviewed forward migration because it may broaden access. Use the retained primary owner when recovering legacy integrations.

### Catalogue and demonstration refresh

On an authorized rollout, apply `20261208073503_catalogue_and_demo_experience.sql` before publishing the frontend. Verify the user-management module registry and worker accept the current modules, test old bookmarks, and check the catalogue with an allowed and a restricted list. On a synthetic customer, request a demo from an active product, confirm both lifecycle events, and approve as an independent authorized reviewer using an available serial. If the frontend needs a rollback, the new catalogue query parameters and request flag are optional, so older callers can still use their existing contracts. Restore retired flags only through a reviewed forward change with verified prior grants.

### Standard Leads initial stages

After uploading a Standard Leads file, authorized lead managers can select any active sales stage and an eligible assignee. Qualified-behavior stages require a requirement or product and a next action or follow-up date on each row. Lost stages require a configured loss reason for the batch. Closed stages require a closure explanation, retained in each lead description. Review row issues before saving. Retry a paused preview with its original settings. New uploads reset to New Inquiry and self-assignment.

### 2026-12-30 — Tender directory and stage changes

Open Tender Directory and set Submission deadline from and to. Open a tender, choose Change Status, select the stage and save. Verify the stage after reopening. A formal bid submission or award uses its existing command.
