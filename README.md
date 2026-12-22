# Fieldwork

Fieldwork saves a candidate profile and fills employer application forms in an explicitly selected browser tab. The browser extension pauses for unknown answers and asks for approval on the employer's review page. A local employer fixture exercises the workflow without contacting a recruiter.

## Run on Windows

From the repository root, keep your existing `.env`. It can contain `OPENAI_API_KEY` and the optional settings in [.env.example](.env.example). The frontend and extension connect to the API on localhost port 8000.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn api.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

In a second terminal:

```powershell
cd web
npm.cmd install
npm.cmd run dev -- --hostname 127.0.0.1
```

Open [the candidate workspace](http://localhost:3000), create an account, and upload a resume under **Profile → Documents**. Confirm the extracted contact information, select your default resume, and save. Fill in the other profile steps. Education and employment each support multiple records. Every country has its own eligibility record. Disclosure reuse and declining unanswered disclosure questions are separate opt-ins.

## Install and use the extension

1. Open Chrome's Extensions page, enable Developer mode, select **Load unpacked**, and choose the repository's `extension` directory.
2. After loading or updating the extension, reload the signed-in workspace at `http://localhost:3000` or `http://127.0.0.1:3000`. Leave the job title blank and choose **All countries** to browse the configured employer boards. You can also filter by title and country. For a worldwide search, choose the applicable employment country before selecting **AI Apply**. The extension opens that employer’s job-specific Greenhouse application and starts autofill using the workspace account, selected employment country, confirmed profile and default resume. **Employer listing** opens the original posting.
3. To start from an independently opened career page, click the Fieldwork toolbar icon on the employer tab. Sign in, select the employment country and click **AI Apply to current tab**. AI suggestions are optional for this path.
4. Keep the panel open while the agent works. It reads visible fields, resolves confirmed answers through the API, verifies browser writes, rescans conditional fields, and follows recognized navigation buttons. On an unknown question, answer in the panel or take manual control. A changed origin requires a fresh session.
5. Check the employer's review page, including uploaded files and screening answers. Edit on the employer page when needed. Only **Approve and submit application** authorizes the final click. A session stays in `SUBMITTING` when the employer's confirmation is unclear. Inspect the employer page before taking further action.

Session updates and field counts appear in **Tracker**. The panel stores its tab binding in browser session storage. It can restore that binding after panel closure while the tab and browser session survive. After browser shutdown, checkpoints remain in the tracker. An expired employer session may require restarting.

## Local acceptance fixture

```powershell
python -m http.server 8081 --bind 127.0.0.1 --directory fixture
```

Open [the fixture employer](http://127.0.0.1:8081) and start the extension from that tab. Use synthetic profile information, an international phone number consisting of digits and an optional leading plus, at least one employment record, a school and degree, and a default resume. The fixture asks for US work authorization and current sponsorship, conditionally asks for work status, and presents a voluntary veteran question. Leave “Preferred interview time” out of the library to exercise manual assistance. The fourth page presents the actual entered values for review. Submission leads to a local confirmation page.

## Automated verification

Run tests with port 8000 free. They create a separate database, generate users, and run a loopback fixture. The extension test grants its temporary manifest access to loopback to replace the interactive toolbar gesture.

```powershell
$env:BROWSER_EXECUTABLE = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
cd web
npm.cmd run build
```

You can use Playwright's Chromium instead by installing it with `python -m playwright install chromium` within the environment. Integration tests cover registration, scoped data, multiple employment records, document upload, verified native controls, invalid telephone input, conditional questions, missing answers, generated review content and confirmation evidence.

## Managed browser worker

With the API running, launch a dedicated interactive worker on a workstation with a display:

```powershell
.\.venv\Scripts\python.exe managed/runner.py http://127.0.0.1:8081 --country "United States"
```

Enter your Fieldwork credentials at the prompt. The worker opens an isolated Playwright context, uses the shared form engine in an isolated JavaScript world, pauses for manual input, and requires typing `SUBMIT` after review. For an already provisioned private Chromium session, set `MANAGED_CDP_URL` to its CDP endpoint. Keep the provider's automatic challenge solving disabled. The operator needs access to the managed browser display for authentication, challenges and review. The runner supports attaching to a managed endpoint; cloud account provisioning and remote desktop hosting are external.

## Storage and Docker

Local development uses SQLite and encrypted files under `.state`. A generated Fernet key in that directory protects encrypted payloads. Protect and back up the key separately in a deployment. Account passwords use salted scrypt. API bearer tokens expire after one day and only their hashes are persisted. Authentication, profile, documents, answers, applications and checkpoint queries are user-scoped. Use a local or trusted single-user installation.

Compose configures PostgreSQL with pgvector available, Redis for short-lived job results, and a private MinIO document bucket. Add unique URL-safe `POSTGRES_PASSWORD` and `OBJECT_PASSWORD` values to your existing `.env`. Start the stack with `docker compose up --build`. Only the frontend, API and fixture bind ports on loopback. For an external S3-compatible bucket configure `S3_ENDPOINT_URL`, `S3_BUCKET`, and service credentials. Document bytes are encrypted before upload.

[The SQL migration](migrations/001.sql) initializes authentication tables and owner-scoped encrypted records. Profile sections, histories, preferences and disclosures share an encrypted profile aggregate. Answers, document metadata, applications, checkpoints, approvals and confirmations have separately addressable records. This design favors encrypted retrieval per candidate. Semantic suggestions currently rank embeddings in memory. Live job discovery reads published jobs from configured boards and deduplicates official URLs. Missing provider metadata remains unknown.

## API and matching

[Interactive API documentation](http://localhost:8000/docs) and [OpenAPI JSON](http://localhost:8000/openapi.json) are served by FastAPI. Authenticate through `POST /auth/register` or `/auth/login`, then send `Authorization: Bearer <token>`.

| Operation | Endpoint |
| --- | --- |
| Profile schema and saved information | GET /schema, GET or PUT /profile |
| Confirmed screening answers | GET or POST /library |
| Upload, list and retrieve documents | POST or GET /documents, GET /documents/{id} |
| Search by designation and employment country | GET /jobs?role=...&country=... |
| Stream validated matches as boards finish | GET /jobs/stream?role=...&country=... |
| Load the selected listing’s description and availability | GET /jobs/detail/{board}/{job_id} |
| Create or list application sessions | POST or GET /sessions |
| Resolve a page's labeled fields | POST /sessions/{id}/resolve |
| Record progress and approvals | POST /sessions/{id}/event |
| Activity and server-sent updates | GET /sessions/{id}/history, GET /events |

Exact profile and country mappings run first. Library records carry scope, aliases, consent, classification and confirmation time. The model receives question labels and allowed field names. It proposes a field identifier and the user confirms an uncertain match. Employer HTML and candidate answer values stay out of question classification requests. Direct OpenAI requests use the server-side key. The browser executes a fixed set of actions.

Job search runs a LangGraph discovery and validation workflow for each configured Greenhouse board. Discovery fetches lightweight public listing indexes with an eight-second deadline per board. Searches share in-flight downloads and reuse successful indexes for two minutes in each API process. Validation checks the role, location, posting ID and HTTPS application URL. The coordinator removes duplicate URLs and streams results as newline-delimited JSON. Opening a listing loads its full description separately. These workers use the public job board API without a model call.

## Integration coverage

The local fixture is the regression target. Host recognition covers Greenhouse, Lever, Ashby, Workday, SmartRecruiters, iCIMS, Workable, BambooHR, Taleo, SAP SuccessFactors and Oracle Recruiting. Host recognition alone does not establish application compatibility. Real job discovery is implemented for Greenhouse. Live employer submission workflows remain unverified.

Native inputs, selects, grouped radios, checkboxes, files, same-origin frame documents and open shadow roots have DOM handlers. Custom widgets, ambiguous labels, cross-origin frames, legal declarations, signatures, unrecognized review pages and unsupported layouts can require manual control. Resume parsing proposes contact details from text, PDF and DOCX. With explicit upload-time consent, the backend also sends resume text to OpenAI to extract verbatim education and employment details for candidate review. The current build has no OCR, screenshot-based field classification, or validation against all live ATS workflows.

