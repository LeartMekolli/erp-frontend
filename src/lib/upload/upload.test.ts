import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { signedInClients } from "../../../test/api-clients";
import { FAKE_API_URL, NORTHCAST_ID, PARTNER, STAFF } from "../../../test/fake-erp-api/seed";
import { WORKFLOW } from "../../../test/fake-erp-api/production";
import { server } from "../../../test/msw";

import {
  UploadExpiredError,
  UploadMismatchError,
  UploadRefusedError,
  completeUpload,
  putToStorage,
  startUpload,
  versionState,
} from "./upload";

const DESIGN = { area: "staff", kind: "design", declaredUnit: "mm" } as const;
const stl = () => new File(["solid part"], "part.stl", { type: "model/stl" });

let requests: Request[] = [];
beforeEach(() => {
  requests = [];
  server.events.on("request:start", ({ request }) => requests.push(request.clone()));
});
afterEach(() => server.events.removeAllListeners());

// jsdom sends a CORS preflight first; only the PUTs carry the upload.
const storageRequests = () =>
  requests.filter((r) => r.method === "PUT" && new URL(r.url).pathname.startsWith("/__storage/"));
const progress = () => {};

/** The seeded "Polishing" step type, read through the API as the app does. */
async function polishingId(): Promise<string> {
  const { data } = await signedInClients(STAFF).api.GET("/workflow/step-types", { params: { query: { include_inactive: "false" } } });
  const found = data?.data.find((type) => type.name === "Polishing");
  if (!found) throw new Error("The seeded Polishing step type is missing.");
  return found.id;
}

describe("startUpload", () => {
  it("sends an Idempotency-Key", async () => {
    await startUpload(signedInClients(STAFF), DESIGN, stl());
    const start = requests.find((r) => r.method === "POST" && new URL(r.url).pathname === "/files");
    expect(start?.headers.get("idempotency-key")).toBeTruthy();
  });

  it("starts a SOP on the workflow's route with an Idempotency-Key, whatever its type", async () => {
    const pdf = new File(["%PDF"], "how-to.pdf", { type: "application/pdf" });
    const started = await startUpload(signedInClients(STAFF), { area: "sop", workflowId: WORKFLOW.id }, pdf);
    expect(started.fileId).toBeTruthy();
    expect(started.versionId).toBeTruthy();
    const start = requests.find((r) => r.method === "POST" && new URL(r.url).pathname === `/workflow/workflows/${WORKFLOW.id}/sop-uploads`);
    expect(start?.headers.get("idempotency-key")).toBeTruthy();
  });

  it("starts a step type's SOP and completes it on the step type's routes, with an Idempotency-Key", async () => {
    const clients = signedInClients(STAFF);
    const stepTypeId = await polishingId();
    const target = { area: "step-type-sop", stepTypeId } as const;
    const pdf = new File(["%PDF"], "how-to.pdf", { type: "application/pdf" });
    const started = await startUpload(clients, target, pdf);
    expect(started.fileId).toBeTruthy();
    expect(started.versionId).toBeTruthy();
    const start = requests.find((r) => r.method === "POST" && new URL(r.url).pathname === `/workflow/step-types/${stepTypeId}/sop-uploads`);
    expect(start?.headers.get("idempotency-key")).toBeTruthy();

    await putToStorage(started.upload, pdf, { onProgress: progress, signal: new AbortController().signal });
    await completeUpload(clients, target, started.fileId, started.versionId);
    const complete = requests.find(
      (r) =>
        r.method === "POST" &&
        new URL(r.url).pathname === `/workflow/step-types/${stepTypeId}/sop-uploads/${started.fileId}/versions/${started.versionId}/complete`,
    );
    expect(complete).toBeDefined();
  });

  it("refuses a non-photo for a partner before any request", async () => {
    const pdf = new File(["%PDF"], "report.pdf", { type: "application/pdf" });
    const upload = startUpload(signedInClients(PARTNER), { area: "partner", partnerId: NORTHCAST_ID }, pdf);
    await expect(upload).rejects.toThrow(UploadRefusedError);
    await expect(upload).rejects.toThrow("Choose a JPEG, PNG or WebP photo.");
    expect(requests.filter((r) => new URL(r.url).pathname.includes("/files"))).toEqual([]);
  });

  it("lets a partner upload any file when the target says so, and files it by its type", async () => {
    const pdf = new File(["%PDF"], "report.pdf", { type: "application/pdf" });
    const started = await startUpload(signedInClients(PARTNER), { area: "partner", partnerId: NORTHCAST_ID, anyType: true }, pdf);
    expect(started.fileId).toBeTruthy();
    const start = requests.find((r) => r.method === "POST" && new URL(r.url).pathname === `/partner-portal/partners/${NORTHCAST_ID}/files`);
    expect(start).toBeDefined();
  });
});

describe("putToStorage", () => {
  it("PUTs with only content-type and no bearer token", async () => {
    const file = stl();
    const started = await startUpload(signedInClients(STAFF), DESIGN, file);
    await putToStorage(started.upload, file, { onProgress: progress, signal: new AbortController().signal });
    const [put] = storageRequests();
    expect(put?.method).toBe("PUT");
    expect(put?.headers.get("content-type")).toBe("model/stl");
    expect(put?.headers.get("authorization")).toBeNull();
  });

  it("reports expired when the link ran out, without sending", async () => {
    const upload = {
      url: `${FAKE_API_URL}/__storage/uploads/x/y`,
      headers: { "content-type": "model/stl", "content-length": "10" },
      expires_at: new Date(Date.now() - 1_000).toISOString(),
    };
    await expect(putToStorage(upload, stl(), { onProgress: progress, signal: new AbortController().signal })).rejects.toThrow(
      UploadExpiredError,
    );
    expect(storageRequests()).toEqual([]);
  });

  it("maps a storage 403 to expired", async () => {
    server.use(
      http.put(
        `${FAKE_API_URL}/__storage/*`,
        () => new HttpResponse(null, { status: 403, headers: { "access-control-allow-origin": "*" } }),
      ),
    );
    const file = stl();
    const started = await startUpload(signedInClients(STAFF), DESIGN, file);
    await expect(putToStorage(started.upload, file, { onProgress: progress, signal: new AbortController().signal })).rejects.toThrow(
      UploadExpiredError,
    );
  });
});

describe("completeUpload", () => {
  it("is a mismatch when nothing reached storage", async () => {
    const clients = signedInClients(STAFF);
    const started = await startUpload(clients, DESIGN, stl());
    await expect(completeUpload(clients, DESIGN, started.fileId, started.versionId)).rejects.toThrow(UploadMismatchError);
  });
});

describe("versionState", () => {
  it.each([
    ["pending", "working"],
    ["completing", "working"],
    ["uploaded", "working"],
    ["measuring", "working"],
    ["measured", "done"],
    ["failed", "failed"],
  ])("maps %s to %s", (status, state) => expect(versionState(status)).toBe(state));
});
