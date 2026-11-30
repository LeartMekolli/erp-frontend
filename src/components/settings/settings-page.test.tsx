import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NO_ACCESS, PEOPLE_READER, ROLE_READER, STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";

import { SettingsPage } from "./settings-page";

const navigation = vi.hoisted(() => ({ notFound: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/settings",
  notFound: navigation.notFound,
}));

beforeEach(() => {
  navigation.notFound.mockReset();
  navigation.push.mockReset();
  navigation.replace.mockReset();
  window.history.replaceState(null, "", "/settings");
});

const tabNames = () => screen.getAllByRole("tab").map((tab) => tab.textContent);

describe("SettingsPage", () => {
  it("shows the four tabs with Users selected and the Invite someone action", async () => {
    renderAs(STAFF, <SettingsPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(tabNames()).toEqual(["Users", "Invitations", "Roles", "Skills"]);
    expect(screen.getByRole("tab", { name: "Users" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Invite someone" })).toBeInTheDocument();
  });

  it("changes the title action with the tab and leaves the address alone", async () => {
    renderAs(STAFF, <SettingsPage />);
    await screen.findByRole("tab", { name: "Roles" });

    await userEvent.click(screen.getByRole("tab", { name: "Roles" }));
    expect(screen.getByRole("tab", { name: "Roles" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "New role" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite someone" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Skills" }));
    expect(screen.getByRole("button", { name: "Add skill" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Invitations" }));
    expect(screen.getByRole("button", { name: "Invite someone" })).toBeInTheDocument();

    expect(window.location.pathname).toBe("/settings");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
    expect(navigation.push).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("moves between tabs with the arrow keys", async () => {
    renderAs(STAFF, <SettingsPage />);
    const users = await screen.findByRole("tab", { name: "Users" });
    users.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Invitations" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Invitations" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Users" })).toHaveFocus();
  });

  it("gives someone who can only read people three tabs and no title action", async () => {
    renderAs(PEOPLE_READER, <SettingsPage />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    expect(tabNames()).toEqual(["Users", "Invitations", "Skills"]);
    expect(screen.getByRole("tab", { name: "Users" })).toHaveAttribute("aria-selected", "true");
    // The Users tab has its own buttons (rows, the phone's status filter); only the title action is checked.
    for (const action of ["Invite someone", "New role", "Add skill"]) {
      expect(screen.queryByRole("button", { name: action })).not.toBeInTheDocument();
    }
  });

  it("gives someone with only role.read the Roles tab, selected, and no title action", async () => {
    renderAs(ROLE_READER, <SettingsPage />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    expect(tabNames()).toEqual(["Roles"]);
    expect(screen.getByRole("tab", { name: "Roles" })).toHaveAttribute("aria-selected", "true");
    // The roles' names are buttons that open them; nothing else is.
    await screen.findByRole("button", { name: "Accountant" });
    const names = screen.getAllByRole("button").map((button) => button.textContent);
    expect(names).toEqual(["Accountant", "Finance", "Member", "Owner", "Production lead", "Sales desk"]);
  });

  it("is not found for someone with neither permission", async () => {
    renderAs(NO_ACCESS, <SettingsPage />);
    await vi.waitFor(() => expect(navigation.notFound).toHaveBeenCalled());
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });
});
