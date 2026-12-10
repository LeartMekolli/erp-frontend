import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Link from "next/link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Section, SectionsProvider, useSectionDraft, useSectionEdit } from "./section";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
}));

beforeEach(() => {
  navigation.push.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Two sections like the product page's: Alpha holds a field, Beta only a line. */
function Demo({ canEdit = true, onSave = () => {} }: { canEdit?: boolean; onSave?: (value: string) => void }) {
  const alpha = useSectionEdit("alpha", "Alpha");
  const beta = useSectionEdit("beta", "Beta");
  const draft = useSectionDraft("saved", alpha.editing);
  return (
    <>
      <Section
        title="Alpha"
        edit={alpha}
        canEdit={canEdit}
        dirty={draft.changed}
        canSave={draft.changed}
        error={draft.value === "bad" ? "That value was refused." : null}
        onSave={() => {
          onSave(draft.value);
          alpha.close();
        }}
        form={<input aria-label="Alpha field" value={draft.value} onChange={(event) => draft.update(() => event.target.value)} />}
      >
        <p>alpha at rest</p>
      </Section>
      <Section title="Beta" edit={beta} canEdit={canEdit} form={<p>beta form</p>}>
        <p>beta at rest</p>
      </Section>
      <Section title="Gamma">
        <p>gamma only reads</p>
      </Section>
      <Link href="/catalog">Products</Link>
    </>
  );
}

const setup = (props: Parameters<typeof Demo>[0] = {}) =>
  render(
    <SectionsProvider>
      <Demo {...props} />
    </SectionsProvider>,
  );

describe("Section", () => {
  it("reads at rest, with an Edit named after the section", () => {
    setup();
    expect(screen.getByText("alpha at rest")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit alpha" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Alpha" })).toBeInTheDocument();
    // A section with nothing to edit only reads.
    expect(within(screen.getByRole("region", { name: "Gamma" })).queryByRole("button")).not.toBeInTheDocument();
  });

  it("has no Edit without the right to edit", () => {
    setup({ canEdit: false });
    expect(screen.queryByRole("button", { name: /^edit/i })).not.toBeInTheDocument();
  });

  it("swaps in the form with Cancel and Save, focus in the first field, and goes back on Cancel", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    const alpha = within(screen.getByRole("region", { name: "Alpha" }));
    expect(alpha.queryByText("alpha at rest")).not.toBeInTheDocument();
    expect(alpha.getByLabelText("Alpha field")).toHaveFocus();
    expect(alpha.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(alpha.getByLabelText("Alpha field"), "!");
    expect(alpha.getByRole("button", { name: "Save" })).toBeEnabled();
    await userEvent.click(alpha.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("alpha at rest")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit alpha" })).toHaveFocus();
    // Reopened, the form starts from what is saved.
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    expect(screen.getByLabelText("Alpha field")).toHaveValue("saved");
  });

  it("shows the sentence about a refused save above the buttons", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    const field = screen.getByLabelText("Alpha field");
    await userEvent.clear(field);
    await userEvent.type(field, "bad");
    expect(within(screen.getByRole("region", { name: "Alpha" })).getByRole("alert")).toHaveTextContent("That value was refused.");
  });

  it("saves from Save, and from Enter in a field", async () => {
    const onSave = vi.fn();
    setup({ onSave });
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    await userEvent.type(screen.getByLabelText("Alpha field"), "2{Enter}");
    expect(onSave).toHaveBeenCalledWith("saved2");
    expect(screen.getByText("alpha at rest")).toBeInTheDocument();
  });

  it("outlines the section being edited, and only that one", async () => {
    setup();
    const alpha = screen.getByRole("region", { name: "Alpha" });
    expect(alpha).not.toHaveClass("outline-violet");
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    expect(alpha).toHaveClass("outline-violet");
    expect(screen.getByRole("region", { name: "Beta" })).not.toHaveClass("outline-violet");
  });
});

describe("Sections editing one at a time", () => {
  it("opens another section's Edit at once when the open one holds no changes", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    await userEvent.click(screen.getByRole("button", { name: "Edit beta" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("beta form")).toBeInTheDocument();
    expect(screen.getByText("alpha at rest")).toBeInTheDocument();
  });

  it("asks Discard changes to Alpha? before another Edit when Alpha holds changes, and Keep editing stays", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    await userEvent.type(screen.getByLabelText("Alpha field"), "!");
    await userEvent.click(screen.getByRole("button", { name: "Edit beta" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Discard changes to Alpha?" }));
    await userEvent.click(dialog.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Alpha field")).toHaveValue("saved!");
    expect(screen.queryByText("beta form")).not.toBeInTheDocument();
  });

  it("Discard opens the other section and drops what was typed", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    await userEvent.type(screen.getByLabelText("Alpha field"), "!");
    await userEvent.click(screen.getByRole("button", { name: "Edit beta" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Discard changes to Alpha?" }));
    await userEvent.click(dialog.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText("beta form")).toBeInTheDocument();
    expect(screen.getByText("alpha at rest")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    // Beta holds no changes, so Alpha opens at once, from what is saved.
    expect(screen.getByLabelText("Alpha field")).toHaveValue("saved");
  });

  it("asks before a link inside AMI is followed while a section holds changes, and Keep editing stays", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    await userEvent.type(screen.getByLabelText("Alpha field"), "!");
    await userEvent.click(screen.getByRole("link", { name: "Products" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Leave without saving?" }));
    await userEvent.click(dialog.getByRole("button", { name: "Keep editing" }));
    expect(navigation.push).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Alpha field")).toHaveValue("saved!");
  });

  it("leaves for the link once Leave is chosen", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Edit alpha" }));
    await userEvent.type(screen.getByLabelText("Alpha field"), "!");
    await userEvent.click(screen.getByRole("link", { name: "Products" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Leave without saving?" }));
    await userEvent.click(dialog.getByRole("button", { name: "Leave" }));
    expect(navigation.push).toHaveBeenCalledWith("/catalog");
  });
});
