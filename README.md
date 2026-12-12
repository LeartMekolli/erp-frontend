# AMI

AMI is the operations app for a business that makes things to order. Staff, workspace admins and partner workshops use it to run quotes, orders, production and payouts, and they all work on the same live data. It's a Next.js app on top of [erp-api](https://github.com/LeartMekolli/erp-api), and the demo workspace is a 3D printing and casting service. Customers never sign in here. They use the workspace's own customer site, and AMI turns their accounts away after sign-in.

## Live demo

Open https://ami-demo-eta.vercel.app and press **Try as Staff** or **Try as Partner**. There is no sign-up. The API runs on a free instance that sleeps, so the first sign-in can take about a minute.

As staff, you can follow one order from start to finish: quote it, place it, send a job to a partner, watch the pieces move through their steps and QC, ship the order and see the partner get paid. As a partner, you see the same order from the workshop's side: you accept the offer, move the pieces through their steps behind the same QC gate, and see what you're owed.

The accounts are in the workspace `demo`: `owner@demo.example.test` for staff and `owner@northcast.example.test` for the partner workshop Northcast Foundry. The password isn't published. Everyone shares these accounts, and erp-api locks an email for 15 minutes after 10 wrong passwords, so one visitor's typos could lock everyone else out. Use the buttons to sign in.

## What it covers

Staff start on a dashboard with revenue, orders and average order value compared with the previous period, on-time and defect rates, and what needs attention. The Orders list puts what needs someone today first (late, ready to ship, waiting on payment, due soon) and has search, filters, sorting and batch actions. An order shows each line with the partner doing it, every piece by step with its QC results and history, and its payment, shipping and comments. To place a new order, you pick a customer and a product and upload the model; once the server has measured it, the price comes back broken down by step.

Staff also have the production board, partners and their payouts, customers, the catalog (products, options, materials and units), step prices, workflows, steps and defects, and settings for people, invitations, roles and staff skills.

Partners get their own portal. Its dashboard shows offers waiting and the time left on each, jobs in progress and what they're owed. Under Jobs they accept or decline offers before they expire, and inside a job they see the design file, pieces, QC and the comments with staff. Earnings shows what's owed now, what's still being earned, past payouts and the payout account setup.

Claims, payments, reports, notifications and the platform admin area are still to come. The plan is to cover all of erp-api except the customer site.

## Engineering highlights

- erp-api issues a 15-minute access token and a refresh token that works only once. The refresh token stays on AMI's server in an encrypted (`A256GCM`), `HttpOnly`, `SameSite=Strict` cookie (`src/lib/session/server-session.ts`), and the browser keeps only the access token, in memory. A session ends after 3 hours without activity, after 12 hours in all, or when the browser closes.
- erp-api revokes the whole session if a refresh token is used twice, so only one tab may refresh at a time. Tabs take a Web Lock before refreshing and share new tokens and sign-outs over a `BroadcastChannel`. A request that gets a 401 retries once with a fresh token (`src/lib/session/client-session.ts`, `src/lib/api/client.ts`).
- The API client is typed from erp-api's OpenAPI document: `openapi-typescript` generates the types and `openapi-fetch` makes the calls, so a renamed field breaks the build. Partner pages get a client that can only reach `/partner-portal/...` routes (`PartnerPaths` in `src/lib/api/schema-types.ts`), so a partner page can't call a staff route by mistake.
- erp-api sends amounts as decimal strings. AMI formats them as text and adds them up with `BigInt` (`src/lib/format/money.ts`), so no amount ever goes through a float.
- Uploads go straight to storage on a signed link, and the screen then shows the server measuring the file. When erp-api answers 202, AMI polls after 1, 2, 4 and 8 seconds and every 10 seconds after that, and tells the user when the work is taking long (`src/lib/query/use-polled-job.ts`).
- Every create sends an `Idempotency-Key`, so a double click or a retried request can't place the same order twice.
- Navigation and actions follow the user's permissions from `GET /me`. Partners never see customers, customer prices or the workspace's own prices.
- An address is only the page. Tabs, filters and open panels live in React state and never in `?` or `#`, and ESLint enforces it. A note for the next page, such as why someone was signed out or where to go after sign-in, is passed along in the tab's memory.
- The browser tests run against a fake erp-api in `test/fake-erp-api`, built on MSW with `openapi-msw`, so its handlers are checked against the same OpenAPI types. It runs over HTTP, so AMI's server and the browser call it the same way they call the real API, and test-only routes let a test expire an offer or settle a payout.

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/architecture-dark.png">
  <img alt="AMI architecture: the browser calls erp-api directly; AMI's server on Vercel only keeps the session" src=".github/architecture.png">
</picture>

The browser calls erp-api directly. Screens read data through TanStack Query, which calls the typed client, which gets its token from the session client. AMI's own server renders the pages, keeps the session cookie behind `/session/login`, `/session/refresh`, `/session/logout` and `/session/demo`, and redirects the workspace-prefixed links in erp-api's emails (`src/proxy.ts`). Files go from the browser straight to storage. erp-api's README describes its own architecture.

## Accessibility and screen sizes

AMI aims for WCAG 2.2 AA. The browser tests run axe on the main screens and their empty, error and dialog states at seven screen sizes, from 320 px phones to 1920 px desktops, and a reflow check fails if any page scrolls sideways. Everything works with a keyboard alone, animations stop under `prefers-reduced-motion`, and every status has a word next to its colour.

## Tech stack

| Layer | Tools |
|---|---|
| Language and framework | TypeScript (strict), Next.js 16 (App Router), React 19 with the React Compiler |
| Styling and components | Tailwind CSS 4, shadcn/ui on Radix, restyled to AMI's own look |
| Server data | TanStack Query, openapi-fetch with types from openapi-typescript |
| Forms | React Hook Form, Zod |
| Charts | visx |
| Session | `jose` (encrypted cookie), Web Locks, `BroadcastChannel` |
| Tests | Vitest, Testing Library, MSW; Playwright with axe in Chromium and WebKit |
| CI | GitHub Actions: lint, types and unit tests, then browser tests in four shards |
| Hosting | Vercel; erp-api on Render |
