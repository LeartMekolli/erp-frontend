import { act, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { isApiProblem } from "@/lib/api/problem";

import { WORKFLOW } from "../../../test/fake-erp-api/production";
import { STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { renderHookAs } from "../../../test/render";

import { useCreateStepType, useCreateWorkflow, useRenameWorkflow, useSaveSteps, useStepTypes, useWorkflow, useWorkflows } from "./queries";

describe("workflow reads", () => {
  it("lists the workflows by name", async () => {
    const { result } = renderHookAs(STAFF, () => useWorkflows());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.map((workflow) => workflow.name)).toEqual(["Cast metal parts", "Standard production"]);
  });

  it("reads one workflow with its current version's steps", async () => {
    const { result } = renderHookAs(STAFF, () => useWorkflow(WORKFLOW.id));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.name).toBe("Standard production");
    expect(result.current.data!.current_version!.number).toBe(1);
  });

  it("reads the step types, by name, only when enabled", async () => {
    const off = renderHookAs(STAFF, () => useStepTypes(false));
    expect(off.result.current.fetchStatus).toBe("idle");

    const on = renderHookAs(STAFF, () => useStepTypes(true));
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    const names = on.result.current.data!.map((type) => type.name);
    expect(names).toContain("Polishing");
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("lets a reader read, and refuses their write with a 403", async () => {
    const { result } = renderHookAs(WORKFLOW_READER, () => ({ list: useWorkflows(), create: useCreateWorkflow() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    await act(async () => {
      await result.current.create.mutateAsync({ name: "Engraving" }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.create.isError).toBe(true));
    expect(isApiProblem(result.current.create.error) && result.current.create.error.status).toBe(403);
  });
});

describe("workflow writes", () => {
  it("makes a workflow and the list reads again with it, by name", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useWorkflows(), create: useCreateWorkflow() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    await act(async () => {
      await result.current.create.mutateAsync({ name: "Assemblies" });
    });
    await waitFor(() => expect(result.current.list.data!.map((workflow) => workflow.name)).toEqual(["Assemblies", "Cast metal parts", "Standard production"]));
  });

  it("renames a workflow and the list reads again with the new name", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useWorkflows(), rename: useRenameWorkflow(WORKFLOW.id) }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    await act(async () => {
      await result.current.rename.mutateAsync({ name: "Everyday production" });
    });
    await waitFor(() => expect(result.current.list.data!.map((workflow) => workflow.name)).toContain("Everyday production"));
    expect(result.current.list.data!.map((workflow) => workflow.name)).not.toContain("Standard production");
  });
});

describe("step types", () => {
  it("resolves a name that is taken, in any case, to the existing step type", async () => {
    const { result } = renderHookAs(STAFF, () => ({ types: useStepTypes(true), create: useCreateStepType() }));
    await waitFor(() => expect(result.current.types.isSuccess).toBe(true));
    const existing = result.current.types.data!.find((type) => type.name === "Polishing")!;

    let outcome: Awaited<ReturnType<typeof result.current.create.mutateAsync>> | undefined;
    await act(async () => {
      outcome = await result.current.create.mutateAsync({ name: "polishing" });
    });
    // The 409 carries the step type as POST answers it: no `used_by`.
    const { id, key, name, priced, active } = existing;
    expect(outcome).toEqual({ stepType: { id, key, name, priced, active }, existed: true });
  });

  it("puts a new step type into the list, by name, as not priced", async () => {
    const { result } = renderHookAs(STAFF, () => ({ types: useStepTypes(true), create: useCreateStepType() }));
    await waitFor(() => expect(result.current.types.isSuccess).toBe(true));

    let outcome: Awaited<ReturnType<typeof result.current.create.mutateAsync>> | undefined;
    await act(async () => {
      outcome = await result.current.create.mutateAsync({ name: "Engraving" });
    });
    expect(outcome!.existed).toBe(false);
    expect(outcome!.stepType).toMatchObject({ name: "Engraving", priced: false });
    await waitFor(() => expect(result.current.types.data!.map((type) => type.name)).toContain("Engraving"));
    const names = result.current.types.data!.map((type) => type.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("rejects with the problem for a name that is too long", async () => {
    const { result } = renderHookAs(STAFF, () => useCreateStepType());
    let error: unknown;
    await act(async () => {
      error = await result.current.mutateAsync({ name: "x".repeat(201) }).catch((caught: unknown) => caught);
    });
    expect(isApiProblem(error) && error.status).toBe(400);
    expect(isApiProblem(error) && error.errors?.[0]?.path).toBe("name");
  });
});

describe("saving steps", () => {
  it("rejects a save from an old version with version_changed", async () => {
    const { result } = renderHookAs(STAFF, () => ({ types: useStepTypes(true), save: useSaveSteps(WORKFLOW.id) }));
    await waitFor(() => expect(result.current.types.isSuccess).toBe(true));
    const type = result.current.types.data![0]!;

    let error: unknown;
    await act(async () => {
      error = await result.current.save
        .mutateAsync({ steps: [{ key: "polish", name: "Polish", step_type_id: type.id }], based_on_version: 7 })
        .catch((caught: unknown) => caught);
    });
    expect(isApiProblem(error)).toBe(true);
    expect(isApiProblem(error) && error.code).toBe("version_changed");
    expect(isApiProblem(error) && error.current_version).toBe(1);
  });

  it("saves the next version and the workflow reads again with it", async () => {
    const { result } = renderHookAs(STAFF, () => ({ types: useStepTypes(true), one: useWorkflow(WORKFLOW.id), save: useSaveSteps(WORKFLOW.id) }));
    await waitFor(() => expect(result.current.types.isSuccess && result.current.one.isSuccess).toBe(true));
    const type = result.current.types.data![0]!;

    await act(async () => {
      await result.current.save.mutateAsync({ steps: [{ key: "polish", name: "Polish", step_type_id: type.id }], based_on_version: 1 });
    });
    await waitFor(() => expect(result.current.one.data!.current_version!.number).toBe(2));
    expect(result.current.one.data!.current_version!.steps.map((step) => step.key)).toEqual(["polish"]);
  });
});
