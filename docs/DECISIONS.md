# Architecture and decisions

2026-11-25 — Baseline. The source of truth is the full prompt and SRS preserved in requirements.md. The project is a modular monolith: responsive React/TypeScript client, Supabase Auth/Postgres/private Storage and server-side transaction commands are the proposed architecture, subject to implementation and security verification. No hosted project, deployment, external provider, business policy or real data is configured. IndiaMART belongs to shared lead intake; tender and expense modules are Phase 1; AI features and automated external messaging are excluded.

Implementation starts with pure domain rules so financial calculations can be tested without a hosted service. These functions are not authorization, persistence, transaction or concurrency controls. Server and database enforcement remains mandatory. JavaScript is used temporarily for the dependency-free domain starting point; conversion to TypeScript is outstanding before integration into the proposed client. A first read-only identity migration is tested in isolated PGlite with a minimal auth fixture. The full Supabase stack, authentication service, Data API, storage and production migrations have not been tested; those remain release gates. The source SRS data dictionary remains authoritative; schema.md is an outline, not a migration-ready dictionary.

Supabase documentation checked 2026-11-25: RLS must be combined with explicit grants; private storage requires policies; CLI v3 has changed local/hosted targeting. Verify versions and commands again at installation. No provider API contracts are assumed.

## Unresolved business decisions

D-01 through D-10 in requirements.md remain open. Particularly, employee scope/authority, expense policy and approval routes, tender authority, booking attribution, live IndiaMART entitlement, Zoho mapping, retention and recovery must be approved by their respective business owners. No owner or approval is invented. Expense submission and approval must remain blocked where rules are missing. The live IndiaMART and Zoho connections are not implemented or enabled.


2026-11-25 — The user selected AVI Healthcare Pvt Ltd for the hosted project. The connected Supabase account currently lists only LitYourWit; no project was created or modified. Await AVI organization access and the provider cost flow. Continue isolated local implementation. A later local migration allows multiple non-overlapping role-grant intervals; audited administrative grant/revoke commands remain outstanding.


2026-11-25 — The user created the AVI Sales Connect project in AVI Healthcare Pvt Ltd. Applied the six existing foundation migrations; reconciled local migration filenames with hosted migration versions. Supabase security advisor returned no findings and all public tables have RLS enabled. This is partial infrastructure, not a completed authorization foundation or production release. Project region is ap-southeast-2 as selected when created by the user; hosting-region approval for production remains open.


2026-11-25 — The later master development request is preserved verbatim in [MASTER-DEVELOPMENT-PROMPT-2026-11-25.md](MASTER-DEVELOPMENT-PROMPT-2026-11-25.md). It explicitly expands Phase 1 to distributor access, demonstration management, Zoho Books synchronization and the requested communications and maps integrations. It overrides conflicting earlier exclusions in SRS.md while retaining its detailed security and financial safeguards. Live provider access, financial mappings, any official Zoho writes, deployment and hosted mutations remain separately gated; no authorization or successful connection is inferred. See [scope reconciliation](scope-reconciliation.md).

2026-11-25 — The user requested continuous delivery of the complete application without milestone-based handoffs. Treat milestone names as internal tracking only, not an invitation to pause or seek approval at each stage. The previously mandated foundation security gate remains in force; continue independent foundation work while its external verification is blocked. No scope is removed or deferred by this scheduling change.

2026-11-25 — Added a private, immutable file staging metadata registry as an additive, fail-closed foundation. It records no bytes and grants no file access. Its reservation metadata cannot be removed through normal application operations; retention or orphan recovery requires a separately reviewed forward design, including protection of finalized evidence. The actual upload and safe-file lifecycle is not approved or implemented by this decision.

2026-11-25 — Staged bytes use a separate private quarantine bucket. Application sessions have no direct object permissions there, including for a member who owns the parent resource. The future trusted upload service verifies stage authorization and size before writing. The future scanning and promotion path must verify and bind a verdict to the exact bytes before enabling parent-scoped retrieval. Consulted the Supabase guides on [bucket creation](https://supabase.com/docs/guides/storage/buckets/creating-buckets) and [Storage access control](https://supabase.com/docs/guides/storage/security/access-control).

2026-11-26 — Continue in the selected AVI Sales Connect workspace using the source-only copy from the neighboring Sales Connect folder. The [new master brief](MASTER-DEVELOPMENT-PROMPT-2026-11-26.md) adds the GitHub repository and Supabase project names. Preserve earlier specifications and progress for traceability. Keep reservation permission separate from read authority so an organization can grant it deliberately once the complete file flow is ready.

2026-11-26 — The user expressly authorized publication to the public AVI Healthcare GitHub repository and requested cloud hosting. The initial two source snapshots were published to GitHub with equivalent commit messages and exact Git trees after terminal Git authentication was unavailable. Netlify hosts the browser app from `main`; the backend uses the existing hosted Supabase project with public browser configuration scoped to the main deployment. The hosted database has no active staff members or commercial records at initial deployment. Treat the deployment as a cloud preview until staff provisioning and the full release gates are verified.

2026-11-26 — Explicit CRM read shares are temporary and independent of ownership, assignments and team hierarchy. Grant or revoke requires AAL2 and a module-specific permission. Staff bundles do not grant it automatically. The database enforces the recipient's module permission and MFA, and current owner and recipient membership. Writes and access to confidential files still follow their original checks.

2026-11-26 — Keep the attachment workflow server mediated so client roles never sign their own Storage URLs. Store one immutable hash per reservation, bind the scanner verdict to that hash, recheck current parent ownership and session on download, and fail closed when the scanner is unavailable. A loopback ClamAV adapter is a candidate pending AVI's scanner and retention decision. Its protocol and local testing follow the [ClamD documentation](https://docs.clamav.net/manual/Usage/ClamdProtocol.html) and [Supabase Storage access controls](https://supabase.com/docs/guides/storage/security/access-control).

2026-11-26 — Extend CRM visibility through explicit independent scope grants while keeping ownership and file access separate. Scope changes, delegated staff roles and handover are audited. Live organization assignments and delegation remain unconfigured pending approved policies. Publish and update the live app after full Phase 1 verification as requested.

2026-11-26 — AVI requested editable expense policy and tender approval settings. Implement revision-based organization configuration for designated administrators. Live values and authorities come from AVI's saved settings. Scoped expense rules prefer greater specificity, and policies cannot contain overlapping rules at the same specificity. Staff-specific approval routes can override the organization route. Approval handlers still require version binding and independent authority checks.

2026-11-26 — Reviewed AVI's shared Gemini Canvas as the workspace design reference. Adopt its navigation structure, navy and neutral colors, header, dashboard cards and pipeline visual treatment for implemented workflows. Metrics are counted from authorized database records. Continue implementing each remaining module to its written workflow, data and acceptance criteria.

2026-11-26 — AVI approved email/password sign-in for staff and administrators without an authenticator challenge. This supersedes the authenticator requirements in SEC-04 and earlier role decisions. Keep invitation-based provisioning, active membership, effective grants, organization and record scope, independent approval, audit and the live session checks used for files and settings. The migration replaces affected authorization checks and retains former MFA flags as compatibility metadata. Supabase password recovery for previously enrolled accounts follows the provider's verified factor rules.

2026-11-26 — The lead-specific user request adds configurable inquiry sources, sales stages, loss reasons, response deadlines, territory routing, and a multiple-product lead model. Use the supplied images as layout references. Keep existing identifiers and historical data. Stage behavior drives validation and filtering without requiring a quotation before a demonstration. Deliver allocation/reassignment notifications and first-response escalation through the in-app lead inbox. External inbox integrations and scanner activation remain separate operations. Excel exports use SpreadsheetML and CSV exports neutralize spreadsheet formulas.

2026-11-27 — The visiting-card request explicitly authorizes AI extraction for lead intake. Representatives choose when to send a prepared photo to OpenAI, review all draft values, and explicitly choose any existing CRM record links. Manual entry works without the provider. Original files are written privately only when saving and remain quarantined pending an approved release path. No other AI intake or automatic master-record creation is enabled by this change.

2026-11-27 — The follow-up request replaces hosted OCR with English-language Tesseract.js in the browser. The web build serves all OCR assets from the CRM origin. Field mapping favors printed values and marks conflicts and inferences for review. The Edge function accepts private original uploads at save time.

2026-11-28 — Customers becomes the single front door for existing accounts, sites and contacts. Organization agents and directories keep their existing IDs. A scoped command creates customer-linked leads with optional sites and contacts, atomic bulk assignment and preserved operation receipts. Standard lead visibility follows current ownership or original creation. The administrator can archive a lead while retaining history.

2026-11-28 — User Management signs in with Supabase Auth and records organization-specific module access against existing memberships. Legacy customer privileges resolve to one Customers module. A temporary password keeps the membership inactive until the Auth password changes. The admin-only endpoint uses the server-side Auth SDK; credentials are excluded from audit data. Editing the access matrix replaces effective roles in that organization and retains their assignment history. Specialized approval assignments remain separate from module browse and edit access.

### Field Operations GPS and task settings (2026-11-28)

The Field Operations request sets the visit radius default to 500 metres. The organization can set it from 25 to 10,000 metres and toggle each task automation. Locations are collected only after the user presses Capture Location for a punch or visit check-in or check-out. Unavailable, stale or insufficient readings and site mismatches require an exception reason. The location retention approval in SRS SEC-08 remains the production gate.

Field Operations views use Asia/Kolkata calendar days, including attendance, visit plans and daily reports. One active working day/visit is allowed per employee. Calendar weekdays after the first recorded shift show Absent when no punch or correction exists. Leave and holidays can be recorded through the approved correction workflow. Task retries use versioned writes and deterministic unique keys. A tender reminder is due one day before its deadline and a payment reminder is due one day before its due date.

### Institutional tender increment (2026-11-28)

Use the existing tender decision, evidence, security and award workflows for authoritative transitions. The 22 detailed statuses supplement those transitions. An independent approved participation decision still governs submission. When management approvals are requested, the current digest and decision must match before submission. Commercial access is separate from module and tender-record access. Before an authorized user distributes a branded export, review the generated text and supplements against the external portal requirements.

The application records tenders and externally evidenced actions. An award can create or link one Sales Orders reference for the same customer. This link does not post a second sale or change the revenue ledger. Default task reminders are three days and one day before milestones. Admin settings can change the offsets for all active tender reminders and preserve cancelled reminders as history.
2026-11-30 — AVI replaced malware scanning for uploads with a file-format allowlist. Private files still require live authorization, validated bytes, per-purpose size limits and digest verification. A new format validation timestamp and audit event distinguish the new release mechanism from prior scan verdicts. New archives, executable formats, active SVG and macro-enabled Office formats are excluded. Retain access to previously released attachments under the existing record permissions.
2026-11-30 — Extend the existing expense and ledger commands. Expense entries reuse private claim resources, and cancelled grouped drafts return their sources without altering immutable history. Category and mileage settings remain effective-dated. Senior escalation applies to configured thresholds and policy exceptions. New configured finance routes require the audited finance grant or administrator status and remain independent of the claimant and earlier reviewers. Payment batch CSV and recorded-payment Tally exports do not initiate transfers.

2026-11-30 — AVI uses Zoho Books for accounting. Replace the recorded reimbursement Tally export with the provided Zoho Books BIFF8 `.xls` layout. Use one row per recorded, unreversed payment with the actual payment date, amount and reference. Accounts supplies the existing expense and payment account names. Leave tax and Zoho record IDs blank when absent. Keep the export and manual Zoho import separate from the payment ledger.

### 2026-11-30 — Demonstration Management scope

The current request brings serialized demonstration inventory, reservations, custody and returns into Phase 1. Extend the existing demonstration resource so old customer and lead history stays readable. Operational scheduling uses the organization's time zone. Restrict disclosures in conflict messages to the viewer's existing record scope. Keep clinical feedback to equipment and site evaluation and keep all evidence private. The repository's foundation security gate continues to apply before the workflow implementation.

## 2026-12-01 — Product Catalogue and workspace retirement

The approved Product Catalogue replaces the lightweight product register at `/products`. Quotations, Installed Equipment, Sales Targets and Sales Orders are retired as interactive workspaces. Preserve historical rows, stable product IDs and existing audit and order evidence. Tender execution uses its own PO/NOA, fulfillment and invoice records. Expense analytics retain recorded historical order value.

Product documents use approved HTTPS source URLs. Literature sharing uses an expiring CRM link that checks product and document approval on each visit. The employee sends the resulting email or WhatsApp draft. The CRM records preparation in its audit history and in the selected customer's timeline when the employee has access.

### 2026-12-02 — QA workflow and privacy decisions

Remember Me opts into persistent browser storage. Ordinary sign-ins use session storage and existing persistent sessions still work. Manager access uses organization reporting lines and keeps the individual module controls and independent approval gates.

The field map reads only authorized, unexpired visit check-in evidence. It displays the check-in and registered site together in the browser. Optional OpenStreetMap tiles are based solely on the registered hospital, so employee coordinates never control a tile request. The approved 90-day retention still applies.

Default expense rules use the requested mileage rates and apply when no effective specific rule matches. Preserve earlier published versions and independent reviewers. Daily Allowance defaults to an actual entered amount until Finance configures a daily rate.

### 2026-12-03 — Mobile field workflows and fast lead capture

Use one workspace auth provider to hydrate the current session's UI grants from short-lived tab storage and revalidate against Supabase. The server keeps final authorization for every record and command. Module navigation and repeat auth events preserve the mounted workspace. Fast lead create uses server receipt time and the default new stage, with forecasting, follow-up and ownership management available after creation. A missing contact route is recorded as unavailable at intake. Keep the approved key-free, on-device Tesseract extraction and rotate pixels automatically instead of introducing a hosted Vision provider. Store original card images through the existing private attachment flow. GPS warm-up runs only after an explicit capture action and precise coordinates retain the approved 90-day expiry.

### 2026-12-05 — Mobile Leads and assisted capture

The Leads list uses stacked cards below 768px. The presentation selector in the mobile sheet sets the desktop view preference. One contextual header search filters scoped Leads records as the user types. Mobile pagination keeps the count and buttons centered away from the add action.

QR decoding and phone-contact imports run on-device. Visiting card OCR continues to run on-device and adds layout-aware contact and organisation selection and a review-only text view. All four capture actions open a review or entry form before a save. Users initiate calls and WhatsApp drafts from the card. Lead visit check-in uses the existing Field Visits command and opens the lead's linked account or a provisional hospital for an unlinked prospect.

### 2026-12-05 — Visit check-in and progressive GPS

Opening Check In to Visit intentionally starts location acquisition for that event. Attendance and checkout still require the user to request capture. Check-in requests a coarse fix and a high-accuracy stream in parallel, keeps the best reading, and stops the stream on a fresh watch fix at or below 35 m, after ten seconds, on retry, or on close. Network and GNSS labels refer to the browser request path.

The modal uses the organization's existing geofence radius (500 m by default) and the server's existing 100 m maximum accuracy for verifying a visit. A position without site coordinates is displayed as locked and saved as a site-verification exception. The free-text explanation is optional. When it is blank, the form submits the applicable diagnostic to satisfy the existing evidence rule. Precise coordinates retain the existing private access and 90-day expiry. Nearby suggestions use visible site locations in the browser, where the employee's position stays until check-in is submitted.

### Follow-ups and field workspaces (6 December 2026)

The supplied AVI screenshots guide the visual design. Retain required completion notes and reschedule/cancellation reasons, today-only planned check-in, scoped team views, DSR and the authorized map. Task labels map to the existing task codes. Next Working Day means the next Monday–Friday date in IST, without a holiday calendar.

2026-12-07 — AVI requested that Admin alone approve salespeople's and Managers' expenses. The tenant's Admin approval queue accepts existing submitted claims and travel requests without a manager assignment. The workflow keeps version-bound approvals, receipt exception confirmation with a reason, self-approval denial, and a separate evidence-backed payment ledger. Manager access to the team is limited to read-only leads and customer records for active direct reports.

2026-12-07 — Desktop Leads uses the supplied AVI layouts as visual references. Six pipeline milestones summarize configurable stages. Stage buttons open the existing versioned stage dialog, whose options continue to include the full catalog. The details workspace groups equipment, quotes, activities, documents and duplicates while retaining existing record scope. Split view remains in More Views, and the phone presentation stays available.

### 2026-12-07 — Attendance and Field Operations location capture

Desktop Admins open the team log. Mobile users and other staff open their own workday. Admins retain access to their own workday. Attendance and visit punch evidence continues to use server timestamps, immutable events and the existing private GPS retention. The UI can check GPS when browser permission is already granted and requests a fix directly from a punch or Capture Location action. It records attendance and visit evidence only when the employee submits the event. Visit planning and quick expenses offer optional on-device previews. These previews do not write employee coordinates to plan or expense records.

### 2026-12-08 — Customer owners and Field Visits locations

Account ownership now uses an organization-bound set of active membership assignments. The existing resource owner remains the compatibility primary. Active salespeople see only customers in their owner set. The existing read-only Manager workflow follows active direct-report assignments across all owners. Admins may add or replace a batch, including explicitly clearing an account. Existing site and branch data stays available to legacy relations. Customer navigation and maintenance forms omit those controls.

Visit check-in and checkout both request a fresh high-accuracy fix. Coordinates indicate where a reading was captured and carry no site-verification claim. Checkout requires the meeting outcome. Optional follow-up details are independent, and a task is generated only when both action and date are supplied. A missing or insufficient fix records an exception and retains applicable review workflows.

### 2026-12-08 — Opportunity and Reports workspace retirement

The user retired the standalone Opportunities and Reports experiences. Legacy URLs redirect to the dashboard, and workspace grants, dashboard widgets and customer and lead actions follow that change. Historical opportunity data, lead lifecycle and linked evidence stay in place. Daily Sales Reports and expense analytics remain available through their own modules.

Catalogue sorting and selected-list starting prices run inside the existing permission-scoped catalogue read. A starting price is the least currently effective unit price from the selected list, using the list currency. Mixed-currency table results sort by currency and then amount. Demonstration submission uses the existing request and submit transitions in one transaction, retaining both events and independent approval.

### 2026-12-24 — WhatsApp lead summaries

AVI requested a Share Lead action on desktop and mobile. Prepare an editable message from the selected lead's scoped detail. Include the lead ID, organization, location, contact, equipment and quantities, requirement, stage, priority, source, assignee and scheduled follow-up details where available. The initial draft excludes commercial values, general notes, activity history, private files and record URLs. Keep the draft in the dialog. The user can copy it or open WhatsApp to choose a recipient and send it. The separate customer-chat action remains available.

2026-12-28 — Standard Leads import now offers every active organization sales stage to users with lead management access. Stage behavior controls qualification checks, loss reasons and closure explanations. Custom stages use the same rules. The existing audited create command remains authoritative for authorization and stage availability. Batch settings are frozen after the first save attempt. No schema or permission migration is required.

### 2026-12-30 — Tender directory and stage changes

Use the calendar date displayed in each tender’s source time zone for both inclusive bounds. Either bound can be left open. A stage-only update records the actor and transition in existing history.
