# Ark Treasury

**Ark Treasury** is a transaction ingestion, liquidity monitoring, and financial intelligence platform for Nigerian corporate bank alert exports (`.mbox`, `.csv`, and email screenshots) in **NGN** and **WAT (`UTC+01:00`)**.

It turns unordered plain-text and HTML bank alert emails into a verified, chronological ledger:
- **Email Ingestion & Quarantine:** Parses `.mbox`, `.csv`, and screenshot uploads, prevents double-counting, and isolates duplicates, failed attempts, incomplete amounts, unmapped accounts, and maintenance notices in a Quarantine Queue with full raw-email traceability.
- **Deterministic Running Balances:** Sorts posted transactions chronologically (`transactionTime`, `reference`, `rawEmailId`) and computes estimated running balances from configured opening balances while keeping bank-reported balances separate.
- **Risk Alerts:** Flags `LOW_LIQUIDITY` (balance below floor) and `LARGE_OUTGOING_TRANSFER` (debit above threshold) in the dashboard and via email notifications.
- **AI Financial Intelligence:** Answers cash-flow and counterparty questions grounded in verified PostgreSQL records with transaction citations (using Gemini with key rotation and deterministic fallback).

---

## Live Deployment

- **API Server (Render):** https://ark-treasury-api.onrender.com
- **Web App (Vercel):** https://ark-treasury-client.vercel.app

For production on Render, set:
- `FRONTEND_URL="https://ark-treasury-client.vercel.app"`
- `CORS="https://ark-treasury-client.vercel.app"`

---

## Architecture

`client/` and `server/` are **100% standalone, independently deployable** projects:
- **`client/`** (`ark-treasury-web`): Next.js 15 App Router, React 19, Tailwind CSS v4, TanStack React Query v5.
- **`server/`** (`ark-treasury-api`): Fastify v5, Prisma v7, PostgreSQL, Zod, Resend + Pug email templates, Gemini SDK.

---

## Prerequisites

- **Node.js** 20+
- **PostgreSQL** 15+ running locally (or a hosted PostgreSQL connection string)

---

## Server Setup (`server/`)

```bash
cd server
npm install
cp .env.example .env
```

Update `server/.env` with your PostgreSQL `DATABASE_URL` / `DIRECT_URL` and a 32+ character `JWT_SECRET` (optional: `GEMINI_KEY` for Gemini AI and `RESEND_API_KEY` for live email delivery—both fall back cleanly in development).

Run migrations, seed the default operator and accounts, and start the API:

```bash
npx prisma migrate dev
npm run db:seed
npm run dev
```

The API server runs at `http://localhost:4000`.

---

## Demo Operator Credentials

- **Email:** `operator@arktreasury.example`
- **Password:** `ArkTreasury2026!`

Pre-seeded accounts (as of `21 Dec 2026 00:00 WAT`):
- **Alpha Commodities (`Bank A *1234`)** — Opening `₦8,000,000`, Floor `₦2,000,000`, Large Outgoing `₦5,000,000`
- **Horizon Trading (`Bank B *5678`)** — Opening `₦15,000,000`, Floor `₦5,000,000`, Large Outgoing `₦10,000,000`

See [docs/TEST_CREDENTIALS.md](docs/TEST_CREDENTIALS.md) and [USER_STORY_GUIDE.md](USER_STORY_GUIDE.md) for more details.

---

## Verification

```bash
# Server
cd server && npm run lint && npm run check && npm run test && npm run build
```
