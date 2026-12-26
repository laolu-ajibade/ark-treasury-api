# AGENTS.md (`server/` — `ark-treasury-api`)

This file provides development standards, architectural rules, and operational guidance when working in `server/` for **Ark Treasury** (bank email export ingestion, deterministic `NGN` ledger & risk engine, exception quarantine, and grounded financial intelligence).

---

# MANDATORY: Check When Done — NEVER SKIP THIS

AFTER EVERY CODE CHANGE, WITHOUT EXCEPTION, YOU MUST:
1. **No Magic Strings Allowed** — Define named constants, enums, or configuration maps in `src/config/constants/` (e.g., exception categories, risk rule types, alert statuses, `NGN` currency code, `WAT` offset, bank sender mappings).
2. **All Types & Interfaces in `src/types/`** — Every exported interface, type alias, or DTO must live in `src/types/` (or a module's `dto/` folder). This applies to **every file without exception** — including controllers, routes, services, schemas, and infrastructure/library files under `src/lib/`. Never declare exported interfaces inline in `src/lib/` files. Private module-only shapes (unexported, single-file use) are the only acceptable inline types.
3. **Scan Related Files** — Check route registrations, controller calls, service functions, DTO serializers, Zod schemas, and sibling services for anything missing, broken, or inconsistent with your change.
4. **Briefly Explain Changes** — Provide a concise summary of the problem, the fix applied, and any important architectural considerations.
5. **Call Out Breaking Changes** — Explicitly warn if a change impacts DB schema, Prisma migrations, API response contracts, or ingestion/ledger determinism.
6. **Run Verification Suite**:
   - `npm run lint` / `npm run format` (Biome linting and formatting)
   - `npm run check` (`tsc --noEmit` type checking)
   - `npm run test` (Vitest unit/integration test suite)
7. **End With Completion Confirmation** — End with a one-line statement confirming whether anything important is missing: `"Nothing important appears to be missing."`

---

# CORE BACKEND RULES

- **STANDALONE & INDEPENDENT DEPLOYMENT:**
  `server/` (`ark-treasury-api`) is a 100% standalone, independently deployed project. It MUST NOT depend on `client/` (`ark-treasury-web`) or any shared root monorepo packages. All types, DTOs, schemas, and configurations must remain completely self-contained within `server/`.

- **STRICT ARCHITECTURAL PLACEMENT & MODULAR BOUNDARIES:**
  Everything in the codebase MUST be defined strictly in its designated architectural layer without exception:
  - **Routes** → `src/modules/{feature}/{feature}.routes.ts` (Fastify route definitions, schema attachments, pre-handlers)
  - **Controllers** → `src/modules/{feature}/{feature}.controller.ts` (Thin request parsing, context extraction, delegating to services, returning formatted response via `reply.success`)
  - **Services** → `src/modules/{feature}/services/{feature}.service.ts` (Core business logic, database transactions, domain validation)
  - **Schemas** → `src/modules/{feature}/schema/{feature}.schema.ts` (Zod validation schemas for query, params, headers, and request bodies)
  - **DTOs** → `src/modules/{feature}/dto/{feature}.dto.ts` (API response contracts, serialization helpers, and TypeScript types)
  - **Global Utilities** → `src/utils/{utility}.ts` (Pure, stateless helpers: `timezone.ts`, `currency.ts`, `hash.ts`, `zodHelper.ts`)
  - **Core Infrastructure / Libraries** → `src/lib/{infrastructure}.ts` (Prisma client, error classes, logger, `.mbox`/`.csv` parsers, HTML cleaner, LLM intelligence client)
  - **Configuration & Constants** → `src/config/` (`env.ts` for Zod env vars, `constants/` for static configuration maps)
  - Remove all unnecessary or redundant comments. Keep code clean, lean, and self-documenting.

- **ZERO `any` POLICY (Strict TypeScript):**
  `any` is strictly prohibited anywhere in the codebase. Always use explicit types from `@prisma/client`, `src/types`, module DTOs, or Zod inferences (`z.infer<...>`). For unknown inputs or error catching, use `unknown` with explicit runtime type narrowing.

- **STRICT SCOPE ENFORCEMENT:**
  NEVER introduce unrequested endpoints, database columns, utility functions, or dependencies unless explicitly requested.

- **CUSTOM ERROR HANDLING & DOMAIN EXCEPTIONS:**
  Never throw generic `Error` for client-facing or business logic failures. Always throw typed domain exceptions from `src/lib/errors.ts`:
  - `DomainError` / `BusinessRuleError` (400 - Business rule violations)
  - `ValidationError` (400 - Invalid data format/input)
  - `UnauthorizedError` (401 - Missing or invalid auth)
  - `ForbiddenError` (403 - Insufficient permissions)
  - `NotFoundError` (404 - Entity not found)
  - `ConflictError` (409 - Unique constraint / duplicate state conflicts)
  - `TechnicalError` (500 - System / 3rd-party integration errors)

- **QUARANTINE ISOLATION, TRACEABILITY & DETERMINISTIC LEDGER INTEGRITY:**
  - **Quarantine Isolation:** `ExceptionRecord` items (`DUPLICATE_OR_RESEND`, `FAILED_ATTEMPT`, `INCOMPLETE_OR_UNREADABLE`, `UNMAPPED_ACCOUNT`, `NON_TRANSACTION_NOTICE`) must NEVER alter `Transaction` balances, inflows/outflows, or portfolio totals.
  - **Never Invent Missing Data:** If amount, direction, account match, or timestamp cannot be deterministically extracted from an email, quarantine it—never fabricate or AI-infer missing fields.
  - **Supplied Test Inputs:** `AccountRegistry` opening balances (as of `21 Dec 2026 00:00 WAT`), liquidity floors, and large outgoing thresholds are user/test-configured inputs, never AI-inferred.
  - **Cross-Format & Incremental Deduplication:** `transaction_alerts.mbox` and `transaction_alerts_raw.csv` contain the same 200 messages—never add them together. Fingerprint emails canonically (`Message-ID` + normalized `(sender, subject, sentAtUtc, normalizedBody)`) so repeated or cross-format uploads never double-count.
  - **Deterministic Ordering & Tie-Breaking:** Compute `estimatedRunningBalance` per account inside `prisma.$transaction` sorted by `transactionTime ASC`, then `reference ASC`, then `rawEmailId ASC`, preserving `bankReportedBalance` separately.
  - **100% Source Traceability:** Every `Transaction` and `ExceptionRecord` must retain a non-null foreign key to `RawEmail` and `IngestionBatch`.
  - **Fictional `.example` Domains:** `.example` sender addresses are fictional test data; never make outbound network requests to them.

- **DATA INTEGRITY & TRANSACTIONS:**
  - Use `prisma.$transaction` for multi-step mutations (e.g., posting an `IngestionBatch` + `RawEmail` + `Transaction` / `ExceptionRecord`, recalculating running balances + generating `RiskAlert`s + writing an `AuditLog`).
  - Relations to critical financial data must use `onDelete: Restrict` where applicable.

- **EMAIL & STATEMENT INGESTION & UPLOAD VALIDATION:**
  - Accept `.mbox`, `.csv` (email export and structured bank statement CSVs), and bank alert screenshots (`.png`, `.jpg`, `.webp`) via `@fastify/multipart` with strict file-type and size limits configured in `env.ts`.
  - Normalize all timestamps from `WAT (UTC+01:00)` to UTC on write and convert back to `WAT` in presentation/intelligence outputs where needed.
  - Categorize posted transactions deterministically via `categorizeBusinessActivity()` (`src/utils/categorizer.ts`) and compute 7/30-day cash flow forecasts, statistical debit anomalies (`>2σ`), and loan repayment monitoring in `getPortfolioSummary()`.

---

# PROJECT OVERVIEW & TECH STACK

**Ark Treasury API** is built with **Fastify**, **Prisma ORM**, and **PostgreSQL**.

| Layer | Technology |
|---|---|
| Runtime | Node.js |
| Framework | Fastify (with `fastify-type-provider-zod`) |
| Language | TypeScript (Strict Mode) |
| ORM | Prisma (PostgreSQL) |
| Validation | Zod |
| Testing | Vitest |
| Code Quality | Biome (linting + formatting) |
| Uploads | `@fastify/multipart` (`.mbox`, `.csv`, & screenshot OCR ingestion) |
| Parsing | Custom RFC-4155 `.mbox`/MIME, `.csv` (email + bank statement) parsers, HTML cleaner, & Gemini screenshot extractor |
| Email | `resend` + Pug templates (`otp.pug`, `welcome.pug`, `password_reset.pug`, `risk_alert.pug`) |
| Intelligence | Grounded DB-backed analytics, forecast/anomaly/loan signals, & Gemini multi-key synthesis with deterministic fallback |

---

# CODEBASE STRUCTURE

```
server/src/
├── app.ts                  # Fastify app factory (plugin registration, hooks)
├── server.ts               # Process startup & HTTP listen
├── config/                 # Environment & app constants
│   ├── env.ts              # Zod-validated environment variables
│   └── constants/          # App-wide constants (accounts, exception categories, risk rules, errors)
├── lib/                    # Shared libraries & singletons
│   ├── prisma.ts           # PrismaClient instance (ark_treasury schema)
│   ├── errors.ts           # AppError and DomainError hierarchy
│   ├── mboxParser.ts       # RFC-4155 .mbox + MIME parser
│   ├── csvParser.ts        # Raw email CSV parser
│   ├── htmlCleaner.ts      # Safe HTML-to-text normalizer
│   ├── bankAlertExtractor.ts # Bank A & Bank B alert field extractor
│   ├── geminiClient.ts     # Gemini multi-key rotation & fallback client
│   └── logger.ts           # Pino logger configuration
├── middlewares/            # Auth middleware (authenticate)
│   └── auth.ts
├── plugins/                # Fastify plugins
│   ├── cors.ts             # CORS configuration
│   ├── errorHandler.ts     # Global centralized error handler
│   ├── rateLimit.ts        # Route & global rate limiting
│   └── response.ts         # reply.success() custom decorator
├── routes/                 # Central route registry mounting /api/v1/* + /api/health
├── modules/                # Feature-sliced domain modules (dto/, schema/, services/, *.routes.ts)
│   ├── auth/               # Email/password signup, login, rotating refresh, /me
│   ├── accounts/           # AccountRegistry & threshold management
│   ├── ingestion/          # .mbox/.csv upload, deduplication, classification, batches
│   ├── transactions/       # Portfolio summary, chronological ledger & RawEmail traceability
│   ├── exceptions/         # Quarantine queue, triage, reprocess, dismiss
│   ├── alerts/             # RiskAlert monitoring (LOW_LIQUIDITY, LARGE_OUTGOING_TRANSFER)
│   ├── intelligence/       # Grounded cash-flow, counterparty insights & cited Q&A
│   └── audit/              # Immutable AuditLog trail
├── types/                  # App-wide shared TypeScript interfaces
└── utils/                  # Pure stateless helpers (calculations, timezone, hash, zodHelper)
```

---

### Stealth Logging Standards (MANDATORY)
- **No Multi-Line Verbose Logger Blocks**: Avoid sprawled multi-line `logger.info({ ... })` statements.
- **Compact & Single-Line**: Keep logger calls concise on a single line capturing only essential identifiers (e.g., `batchId`, `accountId`, `reference`, `status`).
- **No Redundant Multi-Layer Logging**: Log once at the meaningful boundary.

---

# PRODUCTION LAUNCH & BACKEND STANDARDS

Follow these rules when building and preparing `server/` for production launch (see `docs/TODO_SERVER_LAUNCH.md` for the full checklist):

- **No Overengineering:** Prefer built-in Fastify, Prisma, and platform features over extra libraries, message brokers, or premature caching.
- **Validation, Rate Limiting & Error Safety:** Validate all bodies, queries, and params with Zod; rate-limit ingestion and intelligence endpoints; restrict CORS to allowed client origins; map Prisma/Zod/transient DB errors in `plugins/errorHandler.ts` to clean messages without leaking secrets or stack traces.
- **Database Discipline:** Add indexes on `WHERE`/`JOIN`/`ORDER BY` columns (`accountId`, `transactionTime`, `reference`, `category`, `status`), paginate/cap list endpoints, avoid N+1 queries, wrap multi-step writes in `prisma.$transaction`, store UTC timestamps, use versioned Prisma migrations, and never run destructive DB commands against production.
- **External Calls & Health:** Enforce timeouts and graceful deterministic fallback on LLM intelligence calls (returning verified DB aggregates/citations even when an LLM key is absent or unavailable); expose `GET /api/health` checking DB connectivity; log sensitive mutations (account threshold changes, ingestion batches, quarantine resolutions, alert actions) to `AuditLog`.
- **Startup & Build Gate:** Validate all env vars at startup (`src/config/env.ts`), keep `server/.env.example` updated, check `npm audit`, and run `npm run lint`, `npm run check`, `npm run test`, and `npm run build` before launch.
