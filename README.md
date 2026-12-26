# Procurement app

Procurement SaaS: supplier master data, purchase orders with editable approval workflows,
contract management, spend analysis and ticketing.

Product spec: https://claude.ai/artifact/J2ENDBB2Ri72ZbUfDrKJmC

## Stack

- Next.js 16 (App Router, TypeScript), Tailwind CSS
- PostgreSQL 16 with Prisma 7
- Redis (job queue, coming with the background worker)
- Docker Compose for the server

## Run locally

```bash
cp .env.example .env        # point DATABASE_URL at a local Postgres
npm install
npx prisma migrate dev
npm run db:seed
npm run dev                 # http://localhost:3000
```

## Deploy on the server

```bash
cp .env.example .env        # set POSTGRES_PASSWORD to a long random value
docker compose up -d --build
```

The app listens only on `127.0.0.1:3100`. The server's existing web server forwards
`app.lccsuppliers.com` to it, so other sites on the server are not affected.

## What is built so far

- Sign-up creates a customer account, its first company, built-in roles and default tax codes
  (UK, Germany, Türkiye, USA)
- Email and password login with secure sessions, sign-out
- Catalog: price lists from Excel or CSV per supplier, price history, a shop for every employee, requests with manager approval, draft POs
- Help on every screen ("How does this page work?"): the texts are in `src/lib/help.ts`, update them when a screen changes
- Microsoft 365: sign in with the work account (`src/lib/microsoft.ts`) and notices in Teams channels (`src/lib/teams.ts`), set up under Settings
- Xero: checked invoices and credit notes go to Xero, paid ones come back (`src/lib/xero.ts` talks to Xero, `src/lib/xero-sync.ts` makes the documents), set up under Settings
- QuickBooks Online, companies in the USA: the same as Xero (`src/lib/quickbooks.ts`, `src/lib/quickbooks-sync.ts`). `src/lib/books-sync.ts` decides for both when something is sent; a company uses one of them
- Approved expense claims go the same way, as a bill to the employee with the receipts (`src/lib/claims-sync.ts`). Finance switches it on under Expenses, Settings
- US sales tax: one rate per delivery address, set up under Settings (`src/lib/tax.ts` has the words "Sales tax" and "VAT")
- Audit log of sign-ups, logins, failed logins and sign-outs
- Dashboard shell with the module menu
