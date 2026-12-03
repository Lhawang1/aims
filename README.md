# AIMS — Audit Information Management System

A web app for DGPC Internal Audit, built from the Software Requirement Specification. It covers all five modules:

| Module | What it does |
|---|---|
| A. Audit plan & notification | Upload the approved audit plan from Excel, filter it, send engagement letters by email (PDF letter with signature) |
| B. PAC → observation → response | PAC draft and submit, Head disposition (Report / Return / Discard), bulk edit and trash, PAC Analysis (root cause, implication, Plant Head risk and accountability), Send Draft creates the Observation, Draft/Final PDF reports, responses routed Direct → Supervisory → Plant Head, evidence uploads at every stage |
| C. External audit | Entries with bulk edit and trash, Excel follow-up report by year and quarter (external and internal items), emailed |
| D. Master data | DGPC structure (plant › department › division › unit), Process No mapping, users with Excel upload (6-digit IDs stored as text, leading zeros kept, bad rows flagged one by one, duplicates rejected) |
| E. Audit clearance | Any employee applies; the Head sees open accountabilities as a decision aid and issues or withholds; a PDF certificate is generated and emailed |

It also includes an email queue that doesn't block the screen (retries, Sent/Failed log), an audit trail of every action, role-based access, CSRF protection, and upload progress bars.

## Run it

Requires Node.js 22.13 or later (tested on 24).

```
npm install
npm start
```

Open http://localhost:3000. On first start, demo data is loaded. Every demo account uses the password `Aims@2026`:

| Employee ID | Role |
|---|---|
| 100001 | Internal Auditor Head |
| 100002, 100003 | Internal Auditor |
| 200001 / 200002 | Plant Head (Chhukha / Tala) |
| 900001 | Master Data Admin / HR |
| 004521, 012345, 300001 | Employee (can be named as Direct/Supervisory accountability) |

To wipe all data and reload the demo data: `npm run seed -- --reset`.

Run the tests (end-to-end, following SRS section 8): `npm test`

## Configuration

Copy `.env.example` to `.env`. The main settings:
- **SMTP_\***: DGPC's mail server. Until this is set, emails are written as `.eml` files to `data/outbox/` and the Email Log says so.
- **DMS_PATH**: where generated reports, letters and certificates are saved.
- **DEFAULT_PASSWORD**: the initial password for new users. They must change it at first sign-in.

## Data storage

By default, data lives in the `data/` folder:

```
data/store/*.json   one file per table (users, pacs, observations, …)
data/uploads/       evidence attachments and signatures
data/dms/           generated letters, reports, certificates
data/outbox/        emails, when SMTP is not configured
```

Every read and write goes through `src/db.js`. The app supports JSON files (default) and MySQL. To use MySQL:

1. Install and start a MySQL server, then create a database and a dedicated application user with access to it. For example, run as a MySQL administrator (replace the password with a strong secret):

   ```sql
   CREATE DATABASE aims CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'aims_app'@'localhost' IDENTIFIED BY 'replace-with-a-secret';
   GRANT ALL PRIVILEGES ON aims.* TO 'aims_app'@'localhost';
   ```

2. Copy `.env.example` to `.env` and set `DB_CLIENT=mysql`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD`. Keep `.env` private.
3. Start the app with `npm start`. It creates the tables and imports existing JSON store files into empty tables. JSON files are retained as a backup.

The MySQL tables use a JSON data column, so no manual schema import is needed. Back up the MySQL database as well as the uploads and DMS folders.

## Decisions taken where the SRS was unclear

- **Clearance with open items (FR-E3/E4 vs test case 8.5):** follows FR-E3/E4. The accountability check is a decision aid, not a block. The Head can still issue, but must tick an acknowledgement when open items exist.
- **Direct/Supervisory Accountability** are assigned per observation by the Plant Head, not as fixed user roles. Any employee can be named.
- **Disposition options:** Report, Return to auditor (with remarks), and Discard (moves to trash; can be restored).
- **Follow-up report "internal items":** observations raised in the quarter, plus earlier ones still open during it.
