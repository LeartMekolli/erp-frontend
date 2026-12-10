import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { problemResponse, recordProductChanges, type SentChange } from "../../../../test/catalog-requests";
import {
  CAST_RING_ID,
  FINISH_GROUP_ID,
  GIFT_SET_ID,
  NAMEPLATE_ID,
  NYLON_ID,
  PLA_ID,
  POLISHED_ID,
  PRINT_MATERIAL_GROUP_ID,
  RAW_ID,
  RESIN_ID,
} from "../../../../test/fake-erp-api/catalog-items";
import { FAKE_API_URL, PRICING_READER, STAFF } from "../../../../test/fake-erp-api/seed";
import { fakeState } from "../../../../test/fake-erp-api/state";
import { setScreenWidth } from "../../../../test/media";
import { server } from "../../../../test/msw";
import { renderAs } from "../../../../test/render";

import { ProductPage } from "./product-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/catalog/product",
  notFound: vi.fn(),
}));

/** The changes sent to products. */
const sent: SentChange[] = [];

beforeEach(() => {
  setScreenWidth(1280);
  recordProductChanges(sent);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
});

const options = () => within(screen.getByRole("region", { name: "Options" }));

/** The group of one option group's row in the edit table, by the group's name. */
const row = (name: string) => within(options().getByRole("group", { name }));

async function open(id: string, user = STAFF) {
  renderAs(user, <ProductPage id={id} />);
  await screen.findByRole("heading", { level: 1 });
}

async function startEditing() {
  await userEvent.click(await options().findByRole("button", { name: "Edit options" }));
}

/** The option groups as erp-api lists them, with Raw retired: a product that still allows it names it as retired. */
function retireRaw() {
  const answer = fakeState().catalogItems.optionGroups(new URLSearchParams({ include_retired: "true" }));
  if (!answer.ok) throw new Error("the fake has no option groups");
  const data = answer.body.data.map((group) => ({ ...group, values: group.values.map((value) => (value.id === RAW_ID ? { ...value, active: false } : value)) }));
  server.use(http.get(`${FAKE_API_URL}/catalog/option-groups`, () => HttpResponse.json({ data })));
}

describe("Options at rest", () => {
  it("reads each offered group: name, Required, the values and the default", async () => {
    await open(NAMEPLATE_ID);
    expect(await options().findByText("Required · Standard resin, Nylon PA12, PLA · Default Standard resin")).toBeInTheDocument();
    expect(options().getByText("Material")).toBeInTheDocument();
  });

  it("reads the groups in order, with Optional for one that isn't required", async () => {
    await open(CAST_RING_ID);
    const lines = await options().findAllByRole("listitem");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveTextContent("Required · Silver 925, Gold 18k, Brass · Default Silver 925");
    expect(lines[1]).toHaveTextContent("Finish");
    expect(lines[1]).toHaveTextContent("Optional · Polished, Raw · Default Polished");
  });

  it("says No options. for a product that offers none", async () => {
    await open(GIFT_SET_ID);
    expect(await options().findByText("No options.")).toBeInTheDocument();
  });

  it("marks a retired value as retired", async () => {
    retireRaw();
    await open(CAST_RING_ID);
    expect(await options().findByText("Optional · Polished, Raw (retired) · Default Polished")).toBeInTheDocument();
  });

  it("shows a placeholder while the groups load, never an id", async () => {
    server.use(http.get(`${FAKE_API_URL}/catalog/option-groups`, () => new Promise<Response>(() => {})));
    await open(NAMEPLATE_ID);
    expect(options().getByRole("status", { name: "Loading the options" })).toBeInTheDocument();
    expect(options().queryByText(new RegExp(PRINT_MATERIAL_GROUP_ID))).not.toBeInTheDocument();
    expect(options().queryByRole("button", { name: "Edit options" })).not.toBeInTheDocument();
  });

  it("keeps a failed load inside the section, with Try again", async () => {
    let fail = true;
    server.use(
      http.get(`${FAKE_API_URL}/catalog/option-groups`, () => (fail ? problemResponse(500, { title: "Server Error" }) : undefined)),
    );
    await open(NAMEPLATE_ID);
    expect(await options().findByRole("button", { name: "Try again" })).toBeInTheDocument();
    // The rest of the page is there.
    expect(screen.getByRole("region", { name: "Sizing and material" })).toBeInTheDocument();
    fail = false;
    await userEvent.click(options().getByRole("button", { name: "Try again" }));
    expect(await options().findByText("Required · Standard resin, Nylon PA12, PLA · Default Standard resin")).toBeInTheDocument();
  });

  it("has no Edit without catalog.write", async () => {
    await open(NAMEPLATE_ID, PRICING_READER);
    expect(await options().findByText("Required · Standard resin, Nylon PA12, PLA · Default Standard resin")).toBeInTheDocument();
    expect(options().queryByRole("button", { name: "Edit options" })).not.toBeInTheDocument();
  });
});

describe("Options edit", () => {
  it("unticks Nylon PA12 and makes PLA the default: a PUT with the rows", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    const material = row("Material");
    // The row lists the group's active values, each ticked as saved.
    expect(material.getByRole("checkbox", { name: "Standard resin" })).toBeChecked();
    await userEvent.click(material.getByRole("checkbox", { name: "Nylon PA12" }));
    await userEvent.selectOptions(material.getByLabelText("Default"), "PLA");
    await userEvent.click(options().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "PUT", path: `/catalog/products/${NAMEPLATE_ID}/options` });
    expect(sent[0]!.body).toEqual({
      groups: [{ group_id: PRINT_MATERIAL_GROUP_ID, required: true, value_ids: [RESIN_ID, PLA_ID], default_value_id: PLA_ID }],
    });
    expect(await options().findByText("Required · Standard resin, PLA · Default PLA")).toBeInTheDocument();
    expect(options().getByRole("button", { name: "Edit options" })).toBeInTheDocument();
  });

  it("changes Required to Optional", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    await userEvent.selectOptions(row("Material").getByLabelText("Required"), "Optional");
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      groups: [{ group_id: PRINT_MATERIAL_GROUP_ID, required: false, value_ids: [RESIN_ID, NYLON_ID, PLA_ID], default_value_id: RESIN_ID }],
    });
  });

  it("sends no default when the default is unticked, and the default select goes back to No default", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    const material = row("Material");
    await userEvent.click(material.getByRole("checkbox", { name: "Standard resin" }));
    expect(material.getByLabelText("Default")).toHaveValue("");
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ groups: [{ group_id: PRINT_MATERIAL_GROUP_ID, required: true, value_ids: [NYLON_ID, PLA_ID] }] });
  });

  it("says Tick at least one value. under the row, and sends nothing", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    const material = row("Material");
    for (const name of ["Standard resin", "Nylon PA12", "PLA"]) await userEvent.click(material.getByRole("checkbox", { name }));
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    expect(await material.findByText("Tick at least one value.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
    // Still editing.
    expect(options().getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("ties the row's problem to its values and moves focus to the first of them after a blocked Save", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    const material = row("Material");
    for (const name of ["Standard resin", "Nylon PA12", "PLA"]) await userEvent.click(material.getByRole("checkbox", { name }));
    expect(material.getByRole("checkbox", { name: "Standard resin" })).not.toHaveAttribute("aria-invalid", "true");
    await userEvent.click(options().getByRole("button", { name: "Save" }));

    const first = material.getByRole("checkbox", { name: "Standard resin" });
    expect(first).toHaveAttribute("aria-invalid", "true");
    expect(first).toHaveAccessibleDescription("Tick at least one value.");
    expect(material.getByRole("group", { name: "Values" })).toHaveAccessibleDescription("Tick at least one value.");
    await waitFor(() => expect(first).toHaveFocus());
  });

  it("puts focus on the first problem after erp-api's refusal too", async () => {
    server.use(
      http.put(`${FAKE_API_URL}/catalog/products/:id/options`, () =>
        problemResponse(409, { code: "option_value_retired", path: "groups.1.value_ids.1", detail: "Option value is retired" }),
      ),
    );
    await open(CAST_RING_ID);
    await startEditing();
    const finish = row("Finish");
    await userEvent.selectOptions(finish.getByLabelText("Required"), "Required");
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    expect(await finish.findByText("Raw is retired.")).toBeInTheDocument();
    await waitFor(() => expect(finish.getByRole("checkbox", { name: "Polished" })).toHaveFocus());
  });

  it("adds nothing when a group is only picked, and the button adds it and moves focus into the new row", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    const offer = options().getByLabelText("Offer another group");
    await userEvent.selectOptions(offer, "Finish");
    // Picking (what arrow keys on the closed select do) changes nothing but the choice.
    expect(options().queryByRole("group", { name: "Finish" })).not.toBeInTheDocument();
    expect(offer).toHaveValue(FINISH_GROUP_ID);
    await userEvent.click(options().getByRole("button", { name: "Add group" }));
    expect(options().getByRole("group", { name: "Finish" })).toBeInTheDocument();
    expect(row("Finish").getByLabelText("Required")).toHaveFocus();
    expect(options().getByLabelText("Offer another group")).toHaveValue("");
    expect(options().getByRole("button", { name: "Add group" })).toBeDisabled();
  });

  it("offers another group, active ones only, and sends it after the others", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    const offer = options().getByLabelText("Offer another group");
    // The group already offered isn't listed again (the metal group is, and Finish).
    expect(within(offer).getAllByRole("option").map((one) => one.textContent)).toEqual(["Pick a group", "Metal", "Finish"]);
    expect(options().getByRole("button", { name: "Add group" })).toBeDisabled();
    await userEvent.selectOptions(offer, "Finish");
    await userEvent.click(options().getByRole("button", { name: "Add group" }));

    const finish = row("Finish");
    // Satin is retired and not allowed yet, so it isn't there to tick.
    expect(finish.getAllByRole("checkbox").map((box) => (box as HTMLInputElement).labels?.[0]?.textContent)).toEqual(["Polished", "Raw"]);
    await userEvent.click(finish.getByRole("checkbox", { name: "Polished" }));
    await userEvent.click(options().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      groups: [
        { group_id: PRINT_MATERIAL_GROUP_ID, required: true, value_ids: [RESIN_ID, NYLON_ID, PLA_ID], default_value_id: RESIN_ID },
        { group_id: FINISH_GROUP_ID, required: false, value_ids: [POLISHED_ID] },
      ],
    });
  });

  it("removes a group", async () => {
    await open(CAST_RING_ID);
    await startEditing();
    await userEvent.click(options().getByRole("button", { name: "Remove Finish" }));
    expect(options().queryByRole("group", { name: "Finish" })).not.toBeInTheDocument();
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((sent[0]!.body as { groups: unknown[] }).groups).toHaveLength(1);
  });

  it("keeps a retired value this product already allows, ticked and marked, so it can be unticked", async () => {
    retireRaw();
    await open(CAST_RING_ID);
    await startEditing();
    const finish = row("Finish");
    expect(finish.getByRole("checkbox", { name: "Raw (retired)" })).toBeChecked();
    await userEvent.click(finish.getByRole("checkbox", { name: "Raw (retired)" }));
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const groups = (sent[0]!.body as { groups: { group_id: string; value_ids: string[] }[] }).groups;
    expect(groups[1]).toMatchObject({ group_id: FINISH_GROUP_ID, value_ids: [POLISHED_ID] });
  });

  it("puts erp-api's field error under its row, and keeps what was typed", async () => {
    server.use(
      http.put(`${FAKE_API_URL}/catalog/products/:id/options`, () =>
        problemResponse(400, { errors: [{ path: "groups.0.value_ids", message: "must be 1 to 200 values" }] }),
      ),
    );
    await open(NAMEPLATE_ID);
    await startEditing();
    const material = row("Material");
    await userEvent.click(material.getByRole("checkbox", { name: "Nylon PA12" }));
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    expect(await material.findByText("must be 1 to 200 values")).toBeInTheDocument();
    expect(material.getByRole("checkbox", { name: "Nylon PA12" })).not.toBeChecked();
  });

  it("says {name} is retired. under the row for a 409 option_value_retired", async () => {
    server.use(
      http.put(`${FAKE_API_URL}/catalog/products/:id/options`, () =>
        problemResponse(409, { code: "option_value_retired", path: "groups.1.value_ids.1", detail: "Option value is retired" }),
      ),
    );
    await open(CAST_RING_ID);
    await startEditing();
    const finish = row("Finish");
    await userEvent.selectOptions(finish.getByLabelText("Required"), "Required");
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    expect(await finish.findByText("Raw is retired.")).toBeInTheDocument();
    expect(options().queryByText("Option value is retired")).not.toBeInTheDocument();
  });

  it("says {name} is retired. for a 409 option_group_retired", async () => {
    server.use(
      http.put(`${FAKE_API_URL}/catalog/products/:id/options`, () =>
        problemResponse(409, { code: "option_group_retired", path: "groups.0.group_id", detail: "Option group is retired" }),
      ),
    );
    await open(NAMEPLATE_ID);
    await startEditing();
    await userEvent.selectOptions(row("Material").getByLabelText("Required"), "Optional");
    await userEvent.click(options().getByRole("button", { name: "Save" }));
    expect(await row("Material").findByText("Material is retired.")).toBeInTheDocument();
  });

  it("Cancel goes back to what is saved", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    await userEvent.click(row("Material").getByRole("checkbox", { name: "Nylon PA12" }));
    await userEvent.click(options().getByRole("button", { name: "Cancel" }));
    expect(await options().findByText("Required · Standard resin, Nylon PA12, PLA · Default Standard resin")).toBeInTheDocument();
    await waitFor(() => expect(options().getByRole("button", { name: "Edit options" })).toHaveFocus());
    expect(sent).toHaveLength(0);
  });
});

describe("Another section's Edit while Options holds a change", () => {
  async function editOptionsThenPressSizing() {
    await open(NAMEPLATE_ID);
    await startEditing();
    await userEvent.click(row("Material").getByRole("checkbox", { name: "Nylon PA12" }));
    await userEvent.click(screen.getByRole("button", { name: "Edit sizing and material" }));
  }

  it("asks Discard changes to Options?, and Keep editing stays in Options", async () => {
    await editOptionsThenPressSizing();
    const dialog = within(await screen.findByRole("dialog", { name: "Discard changes to Options?" }));
    await userEvent.click(dialog.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(row("Material").getByRole("checkbox", { name: "Nylon PA12" })).not.toBeChecked();
    expect(screen.queryByRole("group", { name: "Sizing" })).not.toBeInTheDocument();
  });

  it("Discard opens Sizing and puts Options back to what is saved", async () => {
    await editOptionsThenPressSizing();
    const dialog = within(await screen.findByRole("dialog", { name: "Discard changes to Options?" }));
    await userEvent.click(dialog.getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("group", { name: "Sizing" })).toBeInTheDocument();
    expect(options().getByText("Required · Standard resin, Nylon PA12, PLA · Default Standard resin")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it("opens the other Edit at once when Options holds no change", async () => {
    await open(NAMEPLATE_ID);
    await startEditing();
    await userEvent.click(screen.getByRole("button", { name: "Edit sizing and material" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "Sizing" })).toBeInTheDocument();
  });
});
