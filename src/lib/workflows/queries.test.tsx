import { act, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { isApiProblem } from "@/lib/api/problem";
import type { ReplaceDefectBody, ReplaceStepTypeBody } from "@/lib/api/schema-types";

import { WORKFLOW } from "../../../test/fake-erp-api/production";
import { STAFF, WORKFLOW_READER } from "../../../test/fake-erp-api/seed";
import { server } from "../../../test/msw";
import { renderHookAs } from "../../../test/render";

import {
  useCreateDefect,
  useCreateStepType,
  useCreateWorkflow,
  useDefect,
  useDefects,
  useRenameWorkflow,
  useSaveDefect,
  useSaveSteps,
  useSaveStepType,
  useSopLink,
  useStepType,
  useStepTypeDetail,
  useStepTypeList,
  useStepTypeSopLink,
  useStepTypes,
  useUpdateDefect,
  useUpdateStepType,
  useWorkflow,
  useWorkflowSkills,
  useWorkflows,
} from "./queries";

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
    // The 409 carries the step type without its defaults or `used_by`.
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

  it("puts a new step type into the Steps tab's list too, used nowhere, and leaves a taken name out of it", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useStepTypeList(), create: useCreateStepType() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    const before = result.current.list.data!.length;

    await act(async () => {
      await result.current.create.mutateAsync({ name: "Engraving" });
    });
    const added = result.current.list.data!.find((type) => type.name === "Engraving");
    expect(added).toMatchObject({ priced: false, active: true, used_by: { workflows: [], step_types: [], defects: [] } });
    expect(result.current.list.data).toHaveLength(before + 1);

    await act(async () => {
      await result.current.create.mutateAsync({ name: "print" });
    });
    expect(result.current.list.data).toHaveLength(before + 1);
  });

  it("only asks for the Steps tab's list when enabled", async () => {
    const { result } = renderHookAs(STAFF, () => useStepTypeList(false));
    expect(result.current.fetchStatus).toBe("idle");
    expect(result.current.data).toBeUndefined();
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

describe("the steps tab's reads and writes", () => {
  it("lists turned-off step types in the full list, and the picker's read leaves them out", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useStepTypeList(), picker: useStepTypes(true), update: useUpdateStepType() }));
    await waitFor(() => expect(result.current.list.isSuccess && result.current.picker.isSuccess).toBe(true));
    const polishing = result.current.list.data!.find((type) => type.name === "Polishing")!;
    expect(polishing.active).toBe(true);
    expect(polishing.used_by.workflows).toEqual([]);

    await act(async () => {
      await result.current.update.mutateAsync({ id: polishing.id, active: false });
    });
    await waitFor(() => expect(result.current.picker.data!.map((type) => type.name)).not.toContain("Polishing"));
    expect(result.current.list.data!.find((type) => type.name === "Polishing")?.active).toBe(false);
    const names = result.current.list.data!.map((type) => type.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("rejects turning off a used step type with in_use and where it is used", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useStepTypeList(), update: useUpdateStepType() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    const finish = result.current.list.data!.find((type) => type.name === "Finish")!;

    let error: unknown;
    await act(async () => {
      error = await result.current.update.mutateAsync({ id: finish.id, active: false }).catch((caught: unknown) => caught);
    });
    expect(isApiProblem(error) && error.status).toBe(409);
    expect(isApiProblem(error) && error.code).toBe("in_use");
    const usedBy = (error as { used_by: { workflows: { workflow: { name: string }; step: { key: string } }[] } }).used_by;
    expect(usedBy.workflows[0]!.workflow.name).toBe("Standard production");
    expect(usedBy.workflows[0]!.step.key).toBe("finish");
  });

  it("renames a step type and the full list reads again", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useStepTypeList(), update: useUpdateStepType() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    const polishing = result.current.list.data!.find((type) => type.name === "Polishing")!;
    await act(async () => {
      await result.current.update.mutateAsync({ id: polishing.id, name: "Buffing" });
    });
    await waitFor(() => expect(result.current.list.data!.map((type) => type.name)).toContain("Buffing"));
  });
});

describe("defects", () => {
  it("reads every defect by name, turned-off ones too, only when enabled", async () => {
    const off = renderHookAs(STAFF, () => useDefects(false));
    expect(off.result.current.fetchStatus).toBe("idle");

    const on = renderHookAs(STAFF, () => useDefects());
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    const names = on.result.current.data!.map((defect) => defect.name);
    expect(names).toContain("Porosity");
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(on.result.current.data!.some((defect) => !defect.active)).toBe(true);
  });

  it("resolves a name that is taken, in any case, to the existing defect", async () => {
    const { result } = renderHookAs(STAFF, () => ({ defects: useDefects(), create: useCreateDefect() }));
    await waitFor(() => expect(result.current.defects.isSuccess).toBe(true));
    const before = result.current.defects.data!;
    const porosity = before.find((defect) => defect.name === "Porosity")!;

    let outcome: Awaited<ReturnType<typeof result.current.create.mutateAsync>> | undefined;
    await act(async () => {
      outcome = await result.current.create.mutateAsync({ name: "porosity" });
    });
    expect(outcome).toEqual({ defect: { id: porosity.id, key: porosity.key, name: "Porosity", active: true }, existed: true });
    // The list keeps its own entry, with its usage.
    expect(result.current.defects.data).toEqual(before);
  });

  it("puts a new defect into the list, by name, used nowhere", async () => {
    const { result } = renderHookAs(STAFF, () => ({ defects: useDefects(), create: useCreateDefect() }));
    await waitFor(() => expect(result.current.defects.isSuccess).toBe(true));

    let outcome: Awaited<ReturnType<typeof result.current.create.mutateAsync>> | undefined;
    await act(async () => {
      outcome = await result.current.create.mutateAsync({ name: "Warping" });
    });
    expect(outcome!.existed).toBe(false);
    expect(outcome!.defect).toMatchObject({ name: "Warping", active: true });
    const added = result.current.defects.data!.find((defect) => defect.name === "Warping");
    expect(added?.used_by).toEqual({ workflows: [], step_types: [] });
    const names = result.current.defects.data!.map((defect) => defect.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("turns a defect off and the list reads again", async () => {
    const { result } = renderHookAs(STAFF, () => ({ defects: useDefects(), update: useUpdateDefect() }));
    await waitFor(() => expect(result.current.defects.isSuccess).toBe(true));
    const porosity = result.current.defects.data!.find((defect) => defect.name === "Porosity")!;
    await act(async () => {
      await result.current.update.mutateAsync({ id: porosity.id, active: false });
    });
    await waitFor(() => expect(result.current.defects.data!.find((defect) => defect.name === "Porosity")?.active).toBe(false));
  });

  it("rejects a rename to a taken name with the defect that has it", async () => {
    const { result } = renderHookAs(STAFF, () => ({ defects: useDefects(), update: useUpdateDefect() }));
    await waitFor(() => expect(result.current.defects.isSuccess).toBe(true));
    const scratch = result.current.defects.data!.find((defect) => defect.name === "Scratch")!;
    let error: unknown;
    await act(async () => {
      error = await result.current.update.mutateAsync({ id: scratch.id, name: "porosity" }).catch((caught: unknown) => caught);
    });
    expect(isApiProblem(error) && error.code).toBe("name_taken");
    expect((error as { defect: { name: string } }).defect.name).toBe("Porosity");
  });
});

describe("usual settings of a step and of a defect", () => {
  const CHECK = { key: "smooth", label: "Surface is smooth", required: true, kind: "yes_no" as const, passing_answer: true };

  it("reads one step type, only for an id", async () => {
    const off = renderHookAs(STAFF, () => useStepType(null));
    expect(off.result.current.fetchStatus).toBe("idle");

    const { result } = renderHookAs(STAFF, () => useStepTypeList());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const polishing = result.current.data!.find((type) => type.name === "Polishing")!;

    const on = renderHookAs(STAFF, () => useStepType(polishing.id));
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    expect(on.result.current.data).toMatchObject({ id: polishing.id, name: "Polishing" });
  });

  it("reads a step type fresh for Add step", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useStepTypeList(), read: useStepTypeDetail() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    const polishing = result.current.list.data!.find((type) => type.name === "Polishing")!;

    let detail: Awaited<ReturnType<typeof result.current.read.mutateAsync>> | undefined;
    await act(async () => {
      detail = await result.current.read.mutateAsync({ id: polishing.id });
    });
    expect(detail).toMatchObject({ id: polishing.id, name: "Polishing" });
    expect(Array.isArray(detail!.checklist)).toBe(true);
    expect(Array.isArray(detail!.defects)).toBe(true);
  });

  it("saves a step type with a PUT that has an Idempotency-Key and the whole body, and the detail read has the answer", async () => {
    const requests: Request[] = [];
    server.events.on("request:start", ({ request }) => requests.push(request.clone()));
    try {
      const { result } = renderHookAs(STAFF, () => {
        const list = useStepTypeList();
        const polishingId = list.data?.find((type) => type.name === "Polishing")?.id ?? null;
        return { list, defects: useDefects(), one: useStepType(polishingId), save: useSaveStepType() };
      });
      await waitFor(() => expect(result.current.list.isSuccess && result.current.defects.isSuccess && result.current.one.isSuccess).toBe(true));
      const polishing = result.current.list.data!.find((type) => type.name === "Polishing")!;
      const scratch = result.current.defects.data!.find((defect) => defect.name === "Scratch")!;
      const body: ReplaceStepTypeBody = {
        name: "Polishing",
        description: "Buff to a mirror finish.",
        done_by: "workspace",
        expected_minutes: "12.5",
        checklist: [CHECK],
        defects: [{ defect_id: scratch.id, outcome: "scrap" }],
      };

      let saved: Awaited<ReturnType<typeof result.current.save.mutateAsync>> | undefined;
      await act(async () => {
        saved = await result.current.save.mutateAsync({ id: polishing.id, body });
      });
      expect(saved).toMatchObject({ id: polishing.id, description: "Buff to a mirror finish.", done_by: "workspace", expected_minutes: "12.5" });
      expect(saved!.checklist).toHaveLength(1);
      expect(saved!.defects).toHaveLength(1);

      const put = requests.find((r) => r.method === "PUT" && new URL(r.url).pathname === `/workflow/step-types/${polishing.id}`);
      expect(put?.headers.get("idempotency-key")).toBeTruthy();
      expect(await put!.json()).toEqual(body);

      // The detail read has the answer, and the list read again with the checks and defects counts.
      await waitFor(() => expect(result.current.one.data).toMatchObject({ description: "Buff to a mirror finish.", done_by: "workspace" }));
      await waitFor(() => expect(result.current.list.data!.find((type) => type.id === polishing.id)).toMatchObject({ checks_count: 1, defects_count: 1 }));
    } finally {
      server.events.removeAllListeners();
    }
  });

  it("rejects a save to a taken name with the step type that has it", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useStepTypeList(), save: useSaveStepType() }));
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    const polishing = result.current.list.data!.find((type) => type.name === "Polishing")!;

    let error: unknown;
    await act(async () => {
      error = await result.current.save.mutateAsync({ id: polishing.id, body: { name: "print" } }).catch((caught: unknown) => caught);
    });
    expect(isApiProblem(error) && error.status).toBe(409);
    expect(isApiProblem(error) && error.code).toBe("name_taken");
    expect((error as { step_type: { key: string } }).step_type.key).toBe("print");
  });

  it("puts a step type created with defaults into the list with its counts", async () => {
    const { result } = renderHookAs(STAFF, () => ({ list: useStepTypeList(), defects: useDefects(), create: useCreateStepType() }));
    await waitFor(() => expect(result.current.list.isSuccess && result.current.defects.isSuccess).toBe(true));
    const scratch = result.current.defects.data!.find((defect) => defect.name === "Scratch")!;

    let outcome: Awaited<ReturnType<typeof result.current.create.mutateAsync>> | undefined;
    await act(async () => {
      outcome = await result.current.create.mutateAsync({
        name: "Engraving",
        checklist: [CHECK],
        defects: [{ defect_id: scratch.id, outcome: "continue" }],
      });
    });
    expect(outcome!.existed).toBe(false);
    const added = result.current.list.data!.find((type) => type.name === "Engraving");
    expect(added).toMatchObject({ checks_count: 1, defects_count: 1, has_sop: false });
  });

  it("reads one defect, saves it with the whole body and an Idempotency-Key, and rejects a taken name", async () => {
    const requests: Request[] = [];
    server.events.on("request:start", ({ request }) => requests.push(request.clone()));
    try {
      const { result } = renderHookAs(STAFF, () => ({ defects: useDefects(), save: useSaveDefect() }));
      await waitFor(() => expect(result.current.defects.isSuccess).toBe(true));
      const scratch = result.current.defects.data!.find((defect) => defect.name === "Scratch")!;

      const off = renderHookAs(STAFF, () => useDefect(null));
      expect(off.result.current.fetchStatus).toBe("idle");
      const one = renderHookAs(STAFF, () => useDefect(scratch.id));
      await waitFor(() => expect(one.result.current.isSuccess).toBe(true));
      expect(one.result.current.data).toMatchObject({ id: scratch.id, name: "Scratch" });

      const body: ReplaceDefectBody = { name: "Scratch", description: "A line on the surface.", outcome: "continue" };
      let saved: Awaited<ReturnType<typeof result.current.save.mutateAsync>> | undefined;
      await act(async () => {
        saved = await result.current.save.mutateAsync({ id: scratch.id, body });
      });
      expect(saved).toMatchObject({ id: scratch.id, description: "A line on the surface.", outcome: "continue" });
      const put = requests.find((r) => r.method === "PUT" && new URL(r.url).pathname === `/workflow/defects/${scratch.id}`);
      expect(put?.headers.get("idempotency-key")).toBeTruthy();
      expect(await put!.json()).toEqual(body);

      let error: unknown;
      await act(async () => {
        error = await result.current.save.mutateAsync({ id: scratch.id, body: { name: "porosity" } }).catch((caught: unknown) => caught);
      });
      expect(isApiProblem(error) && error.code).toBe("name_taken");
      expect((error as { defect: { name: string } }).defect.name).toBe("Porosity");
    } finally {
      server.events.removeAllListeners();
    }
  });

  it("creates a defect with its usual settings", async () => {
    const { result } = renderHookAs(STAFF, () => ({ defects: useDefects(), create: useCreateDefect() }));
    await waitFor(() => expect(result.current.defects.isSuccess).toBe(true));
    let outcome: Awaited<ReturnType<typeof result.current.create.mutateAsync>> | undefined;
    await act(async () => {
      outcome = await result.current.create.mutateAsync({ name: "Warping", description: "Bent out of shape.", outcome: "scrap" });
    });
    expect(outcome!.existed).toBe(false);
    expect(outcome!.defect).toMatchObject({ name: "Warping", description: "Bent out of shape.", outcome: "scrap" });
    expect(result.current.defects.data!.some((defect) => defect.name === "Warping")).toBe(true);
  });

  it("gives a link to a step type's how-to only once it has one", async () => {
    const { result } = renderHookAs(STAFF, () => useStepTypeList());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const polishing = result.current.data!.find((type) => type.name === "Polishing")!;

    const { result: link } = renderHookAs(STAFF, () => useStepTypeSopLink(polishing.id));
    let error: unknown;
    await act(async () => {
      error = await link.current.mutateAsync().catch((caught: unknown) => caught);
    });
    expect(isApiProblem(error) && error.status).toBe(404);
  });
});

describe("skills and SOP links", () => {
  it("reads the skills by name, archived ones included, only when enabled", async () => {
    const off = renderHookAs(STAFF, () => useWorkflowSkills(false));
    expect(off.result.current.fetchStatus).toBe("idle");

    const on = renderHookAs(STAFF, () => useWorkflowSkills(true));
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    expect(on.result.current.data!.find((skill) => skill.name === "Engraving")?.archived).toBe(true);
    const names = on.result.current.data!.map((skill) => skill.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("rejects a link for a step the workflow doesn't have with a 404", async () => {
    const { result } = renderHookAs(STAFF, () => useSopLink(WORKFLOW.id));
    let error: unknown;
    await act(async () => {
      error = await result.current.mutateAsync({ stepKey: "no_such_step" }).catch((caught: unknown) => caught);
    });
    expect(isApiProblem(error) && error.status).toBe(404);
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
