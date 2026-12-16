# Development and Operations Guide

This guide describes the repository's backend and frontend development workflow. Commands are written for PowerShell where Windows-specific paths are relevant. Verify the active branch and dependency lockfiles before interpreting a test result as evidence for a particular release.

## 1. Verified prerequisites

| Tool | Repository requirement / source |
|---|---|
| Python | `>=3.11`, declared in `backend/pyproject.toml` |
| Node.js | `>=20`, declared in `frontend/package.json` |
| Python dependency manager | `uv` recommended; `backend/uv.lock` is checked in |
| JavaScript package manager | npm; use `frontend/package-lock.json` via `npm ci` |
| Git | Required for branch and commit workflows |

The audit environment used Python 3.13.15. This records the environment observed during the audit; it does not narrow the package metadata requirement.

## 2. Repository layout

```text
.
├── backend/
│   ├── app/
│   │   ├── analyzers/       # Parser and static analysis engines
│   │   ├── api/routes/      # FastAPI route modules
│   │   ├── core/            # Runtime configuration
│   │   ├── db/              # SQLAlchemy engine/session setup
│   │   ├── models/          # ORM models
│   │   ├── schemas/         # Pydantic request/response contracts
│   │   └── services/        # Analysis service orchestration
│   ├── tests/               # Pytest suite
│   ├── pyproject.toml
│   ├── uv.lock
│   └── requirements.txt
├── frontend/
│   ├── app/                 # Next.js App Router
│   ├── components/          # UI components
│   ├── lib/                 # API client and frontend utilities
│   ├── types/               # TypeScript contracts
│   └── package.json
├── .env.example
├── README.md
└── DEVELOPMENT.md
```

## 3. Environment configuration

The root `.env.example` contains the project's example configuration, including the API prefix, local SQLite URL and parser limits. The backend settings load `.env` relative to the backend process working directory. For a backend process started from `backend/`, create `backend/.env` from the root example:

```powershell
cd backend
Copy-Item ..\.env.example .env
```

The default database URL uses SQLite. PostgreSQL can be selected through `DATABASE_URL` using a SQLAlchemy URL supported by the configured Psycopg driver. Do not commit `.env` files, database passwords or service credentials.

The frontend requires its own runtime configuration only where the frontend API client expects it. Inspect the current frontend API client before introducing or documenting additional environment variables; do not invent variable names.

### Authentication configuration

Every protected API route (analyze, history list/detail/delete, history comparison) requires a bearer access token. The backend is provider-agnostic; supply these values in `backend/.env`:

| Variable | Required | Meaning |
|---|---|---|
| `APP_ENV` | yes | `production` (default) or `development`. |
| `AUTH_MODE` | yes | `oidc` (default) or `development`. |
| `OIDC_ISSUER` | with `oidc` | Expected `iss` claim, for example `https://issuer.example.com/`. |
| `OIDC_AUDIENCE` | with `oidc` | Expected `aud` claim: the API audience, not the SPA client id. |
| `OIDC_JWKS_URL` | optional | JWKS endpoint. When empty, discovery at `<OIDC_ISSUER>/.well-known/openid-configuration` is used. |
| `OIDC_JWKS_JSON` | optional | Inline JWKS document for offline deployments and tests. |
| `OIDC_ALGORITHMS` | optional | JSON list of accepted asymmetric algorithms (default `["RS256"]`). Symmetric algorithms are rejected. |
| `OIDC_ACCESS_TOKEN_CLAIM` / `OIDC_ACCESS_TOKEN_VALUE` | optional | Provider marker that distinguishes access tokens from ID tokens. |
| `AUTH_DEV_ISSUER`, `AUTH_DEV_SUBJECT`, `AUTH_DEV_EMAIL` | with `development` | Fixed local identity, read from configuration only. |

Missing or invalid OIDC configuration never falls back to a development identity: protected routes return `503` until the configuration is fixed. The user identity comes from the verified `(issuer, subject)` pair; email is stored as a profile attribute only.

#### Local development identity mode

For local work without an identity provider, set **both** flags in `backend/.env`:

```dotenv
APP_ENV=development
AUTH_MODE=development
AUTH_DEV_ISSUER=urn:pycode-workbench:local-dev
AUTH_DEV_SUBJECT=local-development-user
```

Requests then authenticate as that configured identity; no `Authorization` header is required and no header or body value can change the identity. Set `APP_ENV=production` and `AUTH_MODE=oidc` before any deployed run: `AUTH_MODE=development` outside a development environment is rejected.

#### Frontend token boundary

The frontend API client sends `Authorization: Bearer <access token>` on protected calls (`frontend/lib/api.ts`). The token comes from `frontend/lib/auth.ts`:

1. A registered provider: `registerAccessTokenProvider(() => providerSdk.getAccessToken())`.
2. Otherwise the access token stored at `localStorage["pciw.access_token"]` by the deployment's login flow.

A stored user id is not a credential and is ignored. Signing in, refreshing tokens and provider configuration remain deployment responsibilities; without a token the UI reports that authentication is required (`401`).

## 4. Backend setup

From the repository root:

```powershell
cd backend
uv sync --extra dev
```

This installs the project dependencies and development extra using the checked-in lockfile. If `uv` is not installed, install it using its official installation instructions before running the command.

Start FastAPI from the `backend/` directory:

```powershell
uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Useful endpoints:

- API root: `http://127.0.0.1:8000/`
- OpenAPI UI: `http://127.0.0.1:8000/docs`
- Analyze: `POST http://127.0.0.1:8000/api/analyze`
- Health: `GET http://127.0.0.1:8000/api/health`
- History: `GET http://127.0.0.1:8000/api/history`

The health route performs a database connectivity query. A healthy application process does not by itself establish that every analysis endpoint has been exercised successfully.

### PostgreSQL schema migration

When `DATABASE_URL` points to PostgreSQL, apply the Alembic migrations **before starting the FastAPI application**. The migration command is an explicit setup/deployment step; application startup does not run Alembic migrations.

From the `backend/` directory, make sure `.env` contains a SQLAlchemy URL using the configured Psycopg 3 driver. For example:

```dotenv
DATABASE_URL=postgresql+psycopg://USER:ENCODED_PASSWORD@HOST:5432/DATABASE
```

Use your actual database host, name, user, and URL-encoded password. Keep `.env` and credentials out of version control. The backend settings load `.env` relative to the process working directory, so run Alembic from `backend/`.

Apply the existing initial schema migration:

```powershell
uv run alembic upgrade head
uv run alembic current
```

The current head revision is `5f3c9a1d7e42` (`add authentication identity and submission ownership`), built on `d8912ef54321` (`comparison_snapshot`) and the initial `c79742664bb5`. For a fresh database, the chain creates the `users`, `projects`, `code_submissions`, and `analysis_results` tables plus Alembic's `alembic_version` tracking table, then adds `users.issuer`, `users.subject` (unique together) and `code_submissions.user_id`.

The ownership migration is non-destructive. Existing rows keep NULL ownership, so historical submissions and projects stay inaccessible to regular users rather than being assigned to anyone. Apply it with:

```powershell
uv run alembic upgrade head
uv run alembic current
```

The same revision chain runs on SQLite (through `batch_alter_table` table rebuilds) and PostgreSQL (in-place `ALTER TABLE`). To verify SQLite locally, point `DATABASE_URL` at a scratch SQLite file and run `uv run alembic upgrade head` followed by `uv run alembic downgrade d8912ef54321`; legacy rows survive both directions. `tests/test_auth_migration.py` automates that check.

To verify the database directly, connect with your PostgreSQL client and run:

```sql
SELECT version_num FROM alembic_version;

SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'users',
    'projects',
    'code_submissions',
    'analysis_results'
  )
ORDER BY table_name;
```

The version query should return `c79742664bb5`, and the table query should return all four application tables. Run this verification against a newly created, empty database to confirm the initial migration path. Do not run the initial migration against a database that already contains these tables unless its schema and Alembic revision state have first been reviewed.

The FastAPI startup lifecycle continues to perform a connectivity check only for PostgreSQL. The existing SQLite development path remains unchanged: when the configured URL uses SQLite, startup creates tables through SQLAlchemy `Base.metadata.create_all()`. Do not treat that SQLite convenience behavior as a substitute for PostgreSQL migrations.

## 5. Frontend setup

From the repository root:

```powershell
cd frontend
npm ci
npm run dev
```

The frontend development server normally uses `http://localhost:3000`.

Available repository scripts:

```powershell
npm run lint
npm run build
npm run start
```

The production build script invokes Next.js with Webpack (`next build --webpack`). TypeScript checking is available directly:

```powershell
npx tsc --noEmit
```

Run lint, typecheck and build as separate checks and report each result independently.

## 6. Backend tests

From `backend/`:

```powershell
uv run pytest tests/ -v
```

Run a focused module when iterating:

```powershell
uv run pytest tests/test_complexity_analyzer.py -v
uv run pytest tests/test_interprocedural.py -v
uv run pytest tests/test_cfg_builder.py tests/test_cfg_control_flow.py tests/test_cfg_cyclomatic.py -v
```

Authentication and ownership regression tests:

```powershell
uv run pytest tests/test_auth.py -v
uv run pytest tests/test_auth_ownership.py -v
uv run pytest tests/test_auth_migration.py -v
```

- `test_auth.py` covers missing/invalid/expired/not-yet-valid tokens, wrong issuer, wrong audience (an ID-token audience), unsupported algorithms, missing configuration (fail closed), stable `(issuer, subject)` resolution and the local development mode.
- `test_auth_ownership.py` covers cross-user history list/detail/delete and comparison isolation, project ownership, spoofed ownership identifiers and legacy ownerless records.
- `test_auth_migration.py` runs Alembic against a temporary SQLite database, asserts legacy rows survive `upgrade`/`downgrade` and stay unowned.

The suite uses an in-process test signing key (`tests/auth_test_utils.py`); no provider credentials and no committed keys are required. The session fixture configures `APP_ENV=development` and `AUTH_MODE=development` so existing API tests keep a deterministic local identity; tests that verify OIDC override the auth-configuration dependency explicitly.

The published repository baseline contains the following test modules:

- `test_api.py`
- `test_cfg_builder.py`
- `test_cfg_control_flow.py`
- `test_cfg_cyclomatic.py`
- `test_complexity_analyzer.py`
- `test_correlation_engine.py`
- `test_halstead_metrics.py`
- `test_infra_socket_db_regression.py`
- `test_interprocedural.py`
- `test_metrics_pipeline_integration.py`
- `test_metrics_schemas.py`
- `test_persistence_reporting.py`
- `test_phase1a12_final_verification.py`
- `test_phase1a13_semantics_closure.py`
- `test_phase1a1_correctness.py`
- `test_project_metrics_summary.py`
- `test_recurrence_regression.py`
- `test_scope_discovery.py`
- `test_structural_metrics.py`

This list is a module inventory, not a claim that every test currently passes. The reconciled test suite baseline contains 571 passing offline tests and 13 deselected tests (584 total collected).

## 7. Test environment considerations

The source audit reported that the Windows sandbox could not complete Starlette `TestClient` setup because loopback socket communication timed out. In that run, API tests errored before endpoint behavior could be verified; a socket-pair infrastructure regression test also timed out. These outcomes must remain distinct from analyzer unit-test results.

When a test depends on local sockets, rerun it in a suitable environment that permits loopback networking. Capture the traceback and exact environment. Do not label an API test passed merely because the failure appears environmental, and do not infer a root cause from a timeout alone.

## 8. Published architecture status

The canonical repository baseline on `main` is `e298ebba14b69a5c494e4b07308d3bd40aae1cd5`, integrating Phase 1C Frontend Metrics Integration via PR #27 (feature branch `feat/phase-1c-metrics-overview` final commit `d6160f1983183273f20f29fc0af960236ac20984`, with implementation checkpoint `9f70e57624aca59017fc5b570e42c67340987260`). All four units of Phase 1C are fully integrated into the frontend workspace (`MetricsOverview`, `ScopeMetricsTable`, `ScopeInspector`, `ProjectCorrelationSection`, and responsive workspace refinements). See [Phase 1C Frontend Integration](docs/architecture/phase-1c-frontend-integration.md).

The previous backend baseline on `main` was `c26fdd36837bc0782c9e840b370f478e306857a2`. All six units of Phase 1B.2 (including Unit 6 at `64adf3d256f04ff43796b933875887b2f34d3179`) were merged via PR #26. The unified metrics pipeline `metrics_pipeline.py` is integrated directly into `ComplexityAnalyzer.analyze()`, populating `scope_metrics` and `project_metrics`.

## 9. Static-analysis safety boundary

The parser uses Python's AST parser and does not execute submitted code. Current limits are 100,000 source bytes, 3,000 source lines, 10,000 AST nodes and AST depth 200. Node/depth checks are post-parse checks; they do not constrain parser-stage work before `ast.parse` returns. See `SECURITY.md` for residual-risk handling.

## 10. Verification report format

Every engineering report that cites test results should state:

1. Branch name and full commit SHA.
2. Python and Node versions where relevant.
3. OS and execution environment, including whether network/socket access is restricted.
4. Exact command(s).
5. Tests collected, passed, failed, skipped, deselected and errored.
6. Exit code and any environmental limitation.

Frontend checks and backend checks must be reported independently. A clean TypeScript check does not establish a successful production build; analyzer unit tests do not establish successful HTTP transport.
