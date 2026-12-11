# AMI

AMI is the operations app for made-to-order production: staff, workspace admins and partner workshops run quotes, orders, production and payouts on the same live data. It is a Next.js app on top of erp-api. Customers never sign in here; they use the workspace's own customer site.

## Live demo

Open the demo's sign-in page and press **Try as Staff** or **Try as Partner**. There is no sign-up.

- **As staff**, follow one order from start to finish: quote it, place the order, send a job to a partner, watch the pieces move through their steps and QC, ship the order, and see the partner get paid.
- **As a partner**, see the same story from the workshop: accept the offer, move the pieces through their steps behind the QC gate, and see what you are owed.

The accounts are in the workspace `demo`: `owner@demo.example.test` (staff) and `owner@northcast.example.test` (the partner workshop Northcast Foundry). The password isn't published. These accounts are shared, and erp-api locks an email for 15 minutes after 10 wrong passwords, so a typo could lock everyone out. The buttons are the way in. To sign in by hand, run the project locally.

## Environment

Put these in `.env.local`:

| Variable | What it is |
|---|---|
| `ERP_API_URL` | erp-api's address, used by AMI's server. Local: `http://localhost:3000` |
| `NEXT_PUBLIC_ERP_API_URL` | The same address, used by the browser |
| `SESSION_SECRET` | Key that seals the session cookie: `openssl rand -base64 32` |
| `DEMO_WORKSPACE` | Optional, server only. The workspace the demo buttons sign in to, for example `demo` |
| `DEMO_PASSWORD` | Optional, server only. The password of the demo accounts |
| `DEMO_STAFF_EMAIL` | Optional, server only. The account "Try as Staff" uses |
| `DEMO_PARTNER_EMAIL` | Optional, server only. The account "Try as Partner" uses |

The buttons show only when `DEMO_WORKSPACE`, `DEMO_PASSWORD` and at least one email are set. A button whose email is missing stays hidden. Never give these names a `NEXT_PUBLIC_` prefix.

erp-api's `CORS_ORIGINS` must include AMI's origin (`http://localhost:3001` locally).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | AMI on http://localhost:3001 |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | Unit and component tests (Vitest) |
| `npm run e2e` | Browser tests (Playwright) against the fake erp-api |
| `npm run typecheck` | TypeScript, no output |
| `npm run lint` | ESLint |
| `npm run api:types` | Regenerate `src/lib/api/schema.d.ts` from a local erp-api started with `API_DOCS=true` |
| `npm run fake-api` | The fake erp-api on http://localhost:4010 |

## Against a local erp-api

Start erp-api on port 3000 with AMI's origin in `CORS_ORIGINS`, keep both URLs above at `http://localhost:3000` and run `npm run dev`. To run the browser tests against it instead of the fake, set `E2E_API_URL=http://localhost:3000` before `npm run e2e`.
