import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WORKFLOW } from "../../../test/fake-erp-api/production";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../test/media";
import { renderAs } from "../../../test/render";

import { WorkflowPage } from "./workflow-page";

const navigation = vi.hoisted(() => ({ id: "" }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: navigation.id }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/workflows/${navigation.id}`,
  notFound: vi.fn(),
}));

beforeEach(() => {
  navigation.id = WORKFLOW.id;
  setScreenWidth(1280);
});

const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) });

async function openPage() {
  renderAs(STAFF, <WorkflowPage />);
  await screen.findByRole("heading", { level: 1, name: "Standard production" });
}

/** Print is in-house in the seed: making it a partner step gives Pay here a second step to move to. */
async function makePrintAPartner() {
  await userEvent.click(row("Print"));
  await userEvent.click(within(screen.getByRole("group", { name: "Who does it" })).getByRole("button", { name: "A partner" }));
}

describe("Pay here", () => {
  it("moves where partners are paid from Finish to Print, and Undo moves it back", async () => {
    await openPage();
    expect(row("Finish")).toHaveTextContent("Partner paid here");
    await makePrintAPartner();
    expect(screen.getByText("When Finish passes")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Pay here" }));
    expect(row("Print")).toHaveTextContent("Partner paid here");
    expect(row("Finish")).not.toHaveTextContent("Partner paid here");
    expect(screen.getByText("When a piece passes this step")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay here" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Changes" })).getByText("Print: partners paid here")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(row("Finish")).toHaveTextContent("Partner paid here");
    expect(row("Print")).not.toHaveTextContent("Partner paid here");
    expect(screen.getByText("When Finish passes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay here" })).toBeInTheDocument();
  });

  it("sends the step as the payout step when saved", async () => {
    await openPage();
    await makePrintAPartner();
    await userEvent.click(screen.getByRole("button", { name: "Pay here" }));
    await userEvent.click(screen.getByRole("button", { name: "Save as version 2" }));
    expect(await screen.findByText(/Saved as version 2/)).toBeInTheDocument();
    expect(row("Print")).toHaveTextContent("Partner paid here");
  });

  it("is waited on while a section is open", async () => {
    await openPage();
    // Finish is paid already; Print is where Pay here is.
    await makePrintAPartner();
    await userEvent.click(within(screen.getByRole("region", { name: "Checks" })).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Pay here" })).toBeDisabled();
  });

  it("takes the keyboard to the first partner step when the paid step is gone", async () => {
    await openPage();
    await makePrintAPartner();
    await userEvent.click(row("Finish"));
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Partners were paid when Finish passed, and it’s gone from the workflow.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Choose another partner step" }));
    await waitFor(() => expect(row("Print")).toHaveFocus());

    await userEvent.click(row("Print"));
    await userEvent.click(screen.getByRole("button", { name: "Pay here" }));
    expect(screen.queryByText(/gone from the workflow/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose another partner step" })).not.toBeInTheDocument();
  });

  it("has no Choose another partner step when no partner step is left", async () => {
    await openPage();
    await userEvent.click(row("Finish"));
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Partners were paid when Finish passed, and it’s gone from the workflow.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose another partner step" })).not.toBeInTheDocument();
  });
});
