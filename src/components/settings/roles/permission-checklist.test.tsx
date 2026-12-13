import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { PERMISSION_CATALOGUE } from "../../../../test/fake-erp-api/permission-catalogue";

import { areasOf, PermissionChecklist } from "./permission-checklist";

const everything = () => true;
const tick = (name: string) => screen.getByRole("checkbox", { name });
const rowOf = (name: string) => tick(name).closest("li")!;
const DONT_HOLD = "You don't hold this, so you can't give it.";

describe("areasOf", () => {
  it("groups the catalogue into erp-api's thirteen areas, in its order", () => {
    const areas = areasOf(PERMISSION_CATALOGUE);
    expect(areas.map((area) => area.name)).toEqual([
      "Settings",
      "People and roles",
      "Files and templates",
      "Catalog",
      "Pricing",
      "Customers",
      "Production",
      "Partners",
      "Orders",
      "Chat",
      "Payments",
      "Reports",
      "AI and knowledge",
    ]);
    expect(areas.reduce((n, area) => n + area.permissions.length, 0)).toBe(42);
    expect(areas.find((area) => area.key === "orders")?.permissions.map((entry) => entry.name)).toEqual(["View orders", "Place and cancel orders", "Ship orders"]);
  });
});

describe("PermissionChecklist", () => {
  it("is read only without onToggle: every tick shows and none can change", () => {
    render(<PermissionChecklist catalogue={PERMISSION_CATALOGUE} ticked={new Set(["order.read", "order.ship"])} grantable={() => false} layout="open" />);

    const ticks = screen.getAllByRole("checkbox");
    expect(ticks).toHaveLength(42);
    for (const one of ticks) expect(one).toBeDisabled();
    expect(tick("View orders")).toBeChecked();
    expect(tick("Ship orders")).toBeChecked();
    expect(tick("Place and cancel orders")).not.toBeChecked();
    // Nothing can be ticked, so nothing is said to be out of reach.
    expect(screen.queryByText(DONT_HOLD, { exact: false })).not.toBeInTheDocument();
  });

  it("gives every area a heading with how many of its permissions are ticked", () => {
    render(<PermissionChecklist catalogue={PERMISSION_CATALOGUE} ticked={new Set(["order.read", "order.ship", "payment.read"])} grantable={everything} layout="open" />);

    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(13);
    const orders = screen.getByRole("region", { name: "Orders" });
    expect(within(orders).getByText("2 of 3")).toBeInTheDocument();
    expect(within(orders).getAllByRole("checkbox")).toHaveLength(3);
    expect(within(screen.getByRole("region", { name: "Payments" })).getByText("1 of 7")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Settings" })).getByText("0 of 2")).toBeInTheDocument();
  });

  it("marks a sensitive permission with a word and an icon, never colour alone", () => {
    render(<PermissionChecklist catalogue={PERMISSION_CATALOGUE} ticked={new Set()} grantable={everything} layout="open" />);

    const sensitive = within(rowOf("Refund payments")).getByText("Sensitive");
    expect(sensitive.querySelector("svg")).not.toBeNull();
    expect(tick("Refund payments")).toHaveAccessibleDescription("Sensitive Lets someone refund money to a customer.");
    expect(within(rowOf("View payments")).queryByText("Sensitive")).not.toBeInTheDocument();
  });

  it("lets someone tick only what they may give, and says why the rest is greyed", async () => {
    const onToggle = vi.fn();
    const mayGive = (key: string) => !key.startsWith("payment.");
    render(<PermissionChecklist catalogue={PERMISSION_CATALOGUE} ticked={new Set(["order.read"])} onToggle={onToggle} grantable={mayGive} layout="open" />);

    expect(tick("Edit pricing")).toBeEnabled();
    await userEvent.click(tick("Edit pricing"));
    expect(onToggle).toHaveBeenCalledWith("pricing.write");
    await userEvent.click(tick("View orders"));
    expect(onToggle).toHaveBeenLastCalledWith("order.read");

    expect(tick("Refund payments")).toBeDisabled();
    expect(tick("Refund payments")).toHaveAccessibleDescription(`Sensitive Lets someone refund money to a customer. ${DONT_HOLD}`);
    expect(within(rowOf("Edit pricing")).queryByText(DONT_HOLD, { exact: false })).not.toBeInTheDocument();
  });

  it("says what a ticked permission needs when that isn't ticked", () => {
    render(<PermissionChecklist catalogue={PERMISSION_CATALOGUE} ticked={new Set(["pricing.write", "order.ship", "order.read"])} onToggle={() => {}} grantable={everything} layout="open" />);

    // erp-api's Edit pricing needs View pricing and View production (PR #51), and neither is ticked.
    expect(within(rowOf("Edit pricing")).getByText("Needs View pricing")).toBeInTheDocument();
    expect(within(rowOf("Edit pricing")).getByText("Needs View production")).toBeInTheDocument();
    expect(tick("Edit pricing")).toHaveAccessibleDescription("Lets someone change the pricing setup. Needs View pricing Needs View production");
    // Ship orders has View orders, so it needs nothing.
    expect(within(rowOf("Ship orders")).queryByText(/^Needs/)).not.toBeInTheDocument();
  });

  it("on a phone folds the areas, one open at a time, each saying its count", async () => {
    render(<PermissionChecklist catalogue={PERMISSION_CATALOGUE} ticked={new Set(["order.read", "payment.read"])} grantable={everything} layout="fold" />);

    const settings = screen.getByRole("button", { name: "Settings 0 of 2" });
    expect(settings).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);

    const payments = screen.getByRole("button", { name: "Payments 1 of 7" });
    expect(payments).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(payments);
    expect(payments).toHaveAttribute("aria-expanded", "true");
    expect(settings).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("checkbox")).toHaveLength(7);
    expect(tick("View payments")).toBeChecked();

    // The open area closes again, leaving every area folded.
    await userEvent.click(payments);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
