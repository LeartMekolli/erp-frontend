import { defineConfig, devices, type Project } from "@playwright/test";

import { APP_URL, FAKE_URL } from "./e2e/urls";

/**
 * The screen sizes every page is checked at (`docs/briefs/orders.md` §7): one or two in each band
 * between the layout's breakpoints (400, 640, 768, 1024, 1280, 1536). A second size inside the same
 * band shows the same layout, so it isn't run; 390 × 844 is covered by the WebKit project below.
 */
const SIZES = [
  [320, 640],
  [430, 932],
  [844, 390],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1920, 1080],
] as const;

// Layout and accessibility at every size; the sign-in and session flows on a
// desktop and on Safari at phone size.
const sizeProjects: Project[] = SIZES.map(([width, height]) => ({
  name: `chromium-${width}x${height}`,
  testMatch: /a11y\.spec\.ts/,
  use: { ...devices["Desktop Chrome"], viewport: { width, height } },
}));

export default defineConfig({
  testDir: "e2e",
  // One fake erp-api serves every test and each test starts its data over, so tests run one at a time
  // (one worker). Each test stands alone, so CI's shards split by test rather than by file and come out
  // even: by file, the shard that drew a11y.spec.ts ran for 10 minutes while another ran for 2.
  fullyParallel: true,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: { baseURL: APP_URL, trace: "retain-on-failure" },
  projects: [
    ...sizeProjects,
    {
      name: "chromium-flows",
      testIgnore: /a11y\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    { name: "webkit-390x844", use: { ...devices["Desktop Safari"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    {
      command: "npm run fake-api",
      url: `${FAKE_URL}/__link`,
      reuseExistingServer: !process.env.CI,
    },
    {
      // A production build on its own port, so a running `npm run dev` (3001, real erp-api) is left alone.
      // CI builds it in a step of its own first (`.github/workflows/ci.yml`), with the same settings, so here it only starts.
      command: `${process.env.CI ? "" : "next build && "}next start -p ${new URL(APP_URL).port}`,
      url: `${APP_URL}/sign-in`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        ERP_API_URL: FAKE_URL,
        NEXT_PUBLIC_ERP_API_URL: FAKE_URL,
        // 32 bytes of 0x01, base64: a fixed key for the fake erp-api only.
        SESSION_SECRET: "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=",
        // The fake erp-api's accounts, so the "Try as" buttons show and sign in.
        DEMO_WORKSPACE: "demo",
        DEMO_PASSWORD: "fake-password-1",
        DEMO_STAFF_EMAIL: "owner@demo.example.test",
        DEMO_PARTNER_EMAIL: "owner@northcast.example.test",
      },
    },
  ],
});
