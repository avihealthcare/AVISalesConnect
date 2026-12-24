# Proposed route map

Routes are a design outline, not implemented screens. All require an active authorized session unless stated otherwise.

- /sign-in and /recovery: invite-based access and recovery
- /: scoped home and dashboard
- /leads and /leads/:id: shared intake, review, activities and conversion; source is a filter
  - Share Lead opens an editable WhatsApp message preview within the selected lead on desktop and mobile.
- /customers and /customers/:id: accounts, sites and contacts
- /opportunities and /opportunities/:id: sales stages and evidence
- /activities and /field: tasks, attendance, plans and visits
- /products: catalogue and document library
- `/demonstrations` opens Demo Requests & Pipeline, Demo Equipment Register and the availability calendar. `/demonstrations/:id` opens the scoped workflow and audit history. Earlier `/demo` links still open the module. Customer 360, lead details and generated tasks link to permission-scoped demo history.
- /tenders and /tenders/:id: tender register and full tender workspace
- `/expenses` opens Travel & Expenses, including travel requests, the individual expense inbox, weekly or monthly claims, assigned reviews, reporting and authorized policy settings. `/expenses?visit=<uuid>` opens a new entry with the completed visit already linked.
- /reports, /operations and /settings: permission-scoped reporting, integration health and administration

Detailed screen requirements are SC-01 through SC-19 in requirements.md. Final routes must follow the full screen register and authorization map.

The workspace sidebar switches among leads, customers, field operations, Product Catalogue, demonstrations, tenders, expenses and administration.

Leads opens stacked cards below 768px and the existing table, Kanban or split workspace at 768px and above, with filtered queues and record detail tabs. The top-bar search filters this workspace in place. The Lead Settings action exposes configuration to authorized users in the same workspace. The public sign-in path and the account/customer and opportunity workspaces keep their existing entry points.

Leads → Add New Lead offers Scan Visiting Card, Scan QR Code, Import from Phone Contacts and Manual Lead Entry. The trigger is a floating button on phones and a dropdown on desktop. The Leads card Log Visit action opens the linked Field Visits check-in at `/field-visits`. Tesseract.js reads the prepared card images in the browser using assets served by SalesConnect. On save, the authenticated `POST /functions/v1/scan-visiting-card` endpoint accepts the original front and optional back as multipart files, with the organization in `x-avi-organization` and `upload` in `x-avi-card-action`. The Leads Documents tab lists retained card sides.

The CRM resolves `/customers`, `/customers/sites` and `/customers/contacts` to the Customers module. Legacy customer navigation aliases resolve to the same workspace. `/leads/{id}` loads a directly linked record through the lead visibility command. `/users` is limited to organization administrators. The signed-in workspace checks module access before rendering direct routes. `admin-users` is the Supabase Edge endpoint for POST creation and PATCH access, activation and password changes.

### Field Operations

- `/attendance` shows the current working day, monthly history and correction requests.
- `/visit-planner` shows Day, Week and Agenda with an IST scheduler. Today's own plans can open `/field-visits/:planId` with their visit context for check-in.
- `/field-visits` shows searchable visit records, active check-ins, completed visits, meeting reports and Daily Sales Reports.
- `/tasks` shows Today, Upcoming, Overdue, Completed, scoped Team Tasks and Calendar View. Create Task uses searchable record links and the scoped assignee list.
- `/settings` includes the Field Operations policy. Customer 360° and lead detail show scoped linked field records.

## Product Catalogue and retired routes

`/products` opens the Catalogue grid or table and Product Details. `/literature/:token` opens the scoped, expiring recipient page. The four retired workspaces have no navigation or application routes. Tender PO/NOA, fulfillment and payment are managed at `/tenders`.

The QA release adds Map View to `/field-visits` for authorized managers and admins and adds visit widgets to `/dashboard`. The Reporting Manager dialog opens from `/users`. Expense Rules & KM Rates remains inside `/expenses`.

The root auth provider preserves the requested destination through `/login` and resolves module access in memory. Below 768 px, the workspace shows the Home, Leads, Visits, Tasks and More navigation subject to staff grants. Home and the mobile quick-action button open the existing create, check-in, check-out, receipt and follow-up editors directly. The current detail route and browser history continue to use the same paths on desktop and mobile.

The `/field-visits` check-in opens the same responsive dialog from the visit list, planned visits, Home shortcuts and Leads. It supports existing customers, active leads and provisional hospitals. Plan Visit shares the target, branch, contact, lead, purpose and priority controls. Checkout still requires the existing meeting report and location evidence.

Travel & Expenses opens Daily Expenses for employees and Approval Queue for administrators. The same `/expenses` route also provides My Claims, Travel Requests, reports and the authorized team and policy views. The visit shortcut opens Daily Expenses with the visit linked. Administrators can open monthly payout exports from the review or team header.

At 768 px and wider, Leads uses a six-column table and a compact toolbar with All Leads, My Leads, Hot Tenders and Needs Follow-up. That last view includes overdue and due-today follow-ups in IST. The toolbar switches directly between Table and Kanban. More Views retains Split, saved views and the other queues. Lead details use Overview, Equipment & Quotes, Activity & Visits, and Documents & Duplicates. Schedule Visit opens the existing Visit Planner form with the lead carried over.

`/attendance` opens the personal workday tracker and attendance history for mobile and non-admin users. Desktop Admins open the team attendance and GPS log by default and can switch to My Workday. Both views keep the monthly calendar and correction flows.

Customers exposes Accounts and Contacts. Legacy Customers site URLs open the Accounts directory. Existing site associations remain usable by field plan and visit records.

`/opportunities` and `/reports`, including nested bookmarks, redirect to `/dashboard`. The dashboard route applies its existing role-aware landing behavior. `/products` and `/products/:id` retain their paths; an eligible user can request a demo directly from product detail and opens the resulting `/demonstrations/:id` after submission.
