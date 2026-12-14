import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";

import { FAKE_API_URL } from "./fake-erp-api/seed";
import { resetFakeState } from "./fake-erp-api/state";
import { server } from "./msw";
import { installWebLocks } from "./web-locks";

if (typeof navigator !== "undefined") installWebLocks();

// The chat provider's default socket is socket.io-client's; in tests it is the in-memory one, wired to the fake store,
// so a shell that mounts the provider never opens a real connection.
vi.mock("socket.io-client", async () => {
  const { memoryChatSocket } = await import("./chat-socket");
  return { io: (_url: string, options: { auth: { token: string } }) => memoryChatSocket(options.auth.token) };
});

// jsdom has no layout: cmdk scrolls the chosen option into view and measures its list.
if (typeof Element !== "undefined") Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

process.env.ERP_API_URL = FAKE_API_URL;
process.env.NEXT_PUBLIC_ERP_API_URL = FAKE_API_URL;
// 32 bytes of 0x01, base64: a fixed key for tests only.
process.env.SESSION_SECRET = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));

// Vitest runs without globals, so Testing Library can't register its own cleanup.
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetFakeState();
});

afterAll(() => server.close());
