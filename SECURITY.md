# Security Policy

## Supported security boundary

The workbench is designed for **static analysis** of submitted Python source. It parses source into an AST and inspects that representation. Submitted code must not be executed by the analysis pipeline.

The current static-analysis path must not use:

- `eval()` or `exec()` on submitted source.
- Execution-oriented compilation of submitted source.
- A subprocess to run submitted source.
- Runtime tracing/profiling of the submitted program.
- Fabricated runtime measurements or dynamic branch-coverage claims.

A request to add runtime execution changes the product's threat model and requires a separate architecture and security review; it must not be implemented as a shortcut inside the static analyzer.

## Parser resource controls

The inspected `SafeASTParser` enforces the following limits:

| Input / structure | Limit | Enforcement point |
|---|---:|---|
| UTF-8 source size | 100,000 bytes | Before parsing |
| Source line count | 3,000 lines | Before parsing |
| AST node count | 10,000 nodes | After `ast.parse` returns |
| AST nesting depth | 200 levels | After `ast.parse` returns |

The parser uses iterative traversal for its post-parse AST validation and returns structured error information for handled parsing/resource failures.

## Residual parser risk

The node-count and depth guards run only after the Python parser has constructed the AST. They cannot limit all CPU, memory or native parser-stack resources consumed before `ast.parse` returns. A pathological input may therefore stress the interpreter's parser before Python-level validation can reject the result. Application-level limits must not be represented as a complete denial-of-service guarantee.

For deployments that accept untrusted or hostile source, use defense in depth:

- Isolate parsing and analysis in a worker process or container.
- Apply operating-system CPU and memory limits.
- Apply request deadlines and worker lifecycle controls.
- Limit concurrency and request body sizes at the edge.
- Keep runtime execution of submitted code disabled.
- Monitor resource exhaustion and worker restarts.

## Authentication and history authorization contract

The backend enforces authentication and per-record ownership for every protected route:

- `POST /api/analyze`
- `GET /api/history`
- `POST /api/history/compare` and `GET /api/history/compare`
- `GET /api/history/{submission_id}`
- `DELETE /api/history/{submission_id}`

`GET /api/health` and `GET /` remain public and expose no user data.

### OIDC bearer authentication

Authentication is provider-agnostic. The deployment sets `AUTH_MODE=oidc` (default) plus `OIDC_ISSUER`, `OIDC_AUDIENCE`, and a trusted key source (`OIDC_JWKS_URL`, standard issuer discovery, or `OIDC_JWKS_JSON`). No identity provider is hardcoded.

Every protected request presents `Authorization: Bearer <access-token>`. The single `app/core/auth.py::get_current_user` dependency then:

1. Requires a bearer credential (no credential → `401`).
2. Rejects any signing algorithm outside the configured allow-list. Only asymmetric algorithms (`RS*`, `ES*`, `PS*`, `EdDSA`) are accepted; symmetric algorithms such as `HS256` are rejected outright to prevent key-confusion attacks.
3. Verifies the signature against the trusted JWKS key selected by `kid`.
4. Verifies `iss` equals the configured issuer, `aud` equals the configured API audience, `exp`, and `nbf`; `exp`, `iss`, `sub` and `aud` are mandatory claims.
5. Optionally enforces a provider-specific access-token marker (`OIDC_ACCESS_TOKEN_CLAIM` / `OIDC_ACCESS_TOKEN_VALUE`, for example `token_use=access`).
6. Rejects unverified claims: no payload field is trusted before validation succeeds.

**ID tokens are not API access tokens.** An ID token carries the client id as `aud`, so it fails the API audience check (and any configured access-token marker). A rejected token produces `401` with `WWW-Authenticate: Bearer`.

### Trusted identity resolution

Users are resolved by the stable `(issuer, subject)` pair stored in `users.issuer` / `users.subject` (unique together). `subject` and `iss` come from the verified token only. Email and display name are stored as optional profile attributes and are never used to match, merge or claim records: the same subject under two issuers is two different users.

No route accepts a client-supplied `user_id`. A `user_id` field in a request body or an identity header is ignored; ownership always comes from the verified credential.

### Ownership enforcement

- Every newly persisted `CodeSubmission` stores `user_id` from the authenticated context.
- History list, detail, delete and compare queries join on `CodeSubmission.user_id` and filter by the authenticated user **inside SQL**. No endpoint retrieves other users' rows and filters afterwards.
- Foreign-owned and nonexistent records are indistinguishable: detail and delete return the same `404` payload for both, so the API does not disclose that another user's record exists.
- `POST /api/analyze` resolves a `project_id` through an ownership-constrained query (`Project.id = ? AND Project.user_id = ?`). Another user's project, an ownerless legacy project and a missing project all return `404 Project not found.` No project CRUD endpoints are introduced by this contract.

### Legacy ownerless records

Records created before authentication existed keep `CodeSubmission.user_id = NULL` and `Project.user_id = NULL`. They are preserved, never reassigned, and excluded from every regular user query. No user is auto-assigned historical data, and no ownership is inferred from email or display name. Administrative recovery of legacy data requires a separate, explicitly authorized process.

### Local development identity mode

`AUTH_MODE=development` is available for local development only and is disabled by default (`APP_ENV=production`, `AUTH_MODE=oidc`). It activates only when **both** `APP_ENV=development` and `AUTH_MODE=development` are set. It never reads identity from request headers or bodies; the identity comes from `AUTH_DEV_ISSUER` / `AUTH_DEV_SUBJECT` / `AUTH_DEV_EMAIL` in the backend configuration. Setting `AUTH_MODE=development` outside a development environment is rejected.

### Fail-closed behaviour

Missing, incomplete or invalid authentication configuration never activates a development identity and never leaves a route unprotected. Requests to protected routes return `503 Authentication is not configured for this deployment.` until the configuration is fixed. This applies to a missing `OIDC_ISSUER`/`OIDC_AUDIENCE`, an unusable key source, or a rejected algorithm list.

### Residual limitations

- The frontend sends a bearer token from a registered token provider or from `localStorage["pciw.access_token"]`. Issuing that token requires a production identity provider and login flow that this repository does not ship; see `DEVELOPMENT.md`.
- Role-based authorization (administrators, members) and project CRUD routes are not implemented. All authenticated users have equal rights over their own records.
- The API does not rate-limit authentication failures or revoke tokens itself; token lifetime and revocation are controlled by the issuer.

## Internal exception disclosure risks

- **Analysis Endpoint (resolved):** `backend/app/api/routes/analyze.py` no longer echoes exception text. Unexpected analysis failures are logged server-side and return a generic HTTP 500 message.
- **Health Check Endpoint:** In `backend/app/api/routes/health.py`, database connection errors return unredacted driver exceptions via `database.error` in the JSON response payload.
- **Risk Assessment:** These exception strings can disclose internal library versions, host paths, or database connectivity specifics to unauthenticated callers. Sanitization is tracked for Phase 1D remediation.

## Database deployment and migration boundaries

- **SQLite Schema Provisioning:** When using SQLite local fallback (`DATABASE_URL` starts with `sqlite`), `backend/app/main.py` executes `Base.metadata.create_all(bind=engine)` automatically during application lifespan startup.
- **PostgreSQL Migration Barrier:** When targeting PostgreSQL, automatic schema creation is not performed. While Alembic migration scripts exist under `backend/alembic/versions/`, the repository currently does not include a published `alembic.ini` configuration file. Direct execution of `alembic upgrade head` is blocked unless `alembic.ini` is manually provided.
- **Process Isolation:** The application does not enforce OS containerization or process sandboxing internally; deployment configurations must supply external containment boundaries.

## Static-analysis limitations

The application does not measure actual execution time, peak runtime memory, dynamic branch coverage or input-specific path execution. Static CFG reachability describes the analyzer's graph model; it is not evidence that a path executes for a given input. Correlation outputs are descriptive and do not prove causality or predict runtime performance.

## Reporting a vulnerability

Do not publish exploit details, credentials, private source data or a working denial-of-service payload in a public issue.

Use GitHub's private vulnerability reporting mechanism for this repository if it is enabled. If it is not enabled, contact the repository owner through a private channel listed in the repository owner's GitHub profile and request a secure reporting route. No dedicated security email address is asserted by this document.

A useful report includes:

- Affected commit, branch and deployment context.
- Impact and affected component.
- Minimal reproduction steps that avoid exposing real user data.
- Required input size, environment and resource constraints.
- Logs or traces with secrets and personal data removed.

Allow maintainers a reasonable opportunity to investigate and coordinate a fix before public disclosure.

## Scope and source references

This policy reflects the source inspected on canonical `main` at merge commit `e298ebba14b69a5c494e4b07308d3bd40aae1cd5` (post-Phase 1C integration), plus the issue #54 authentication and ownership changes (`backend/app/core/auth.py`, `backend/app/core/config.py`, `backend/app/api/routes/`, `backend/app/services/analysis_service.py`). Reassess it when parser behavior, deployment isolation, authentication configuration or the product execution boundary changes.
