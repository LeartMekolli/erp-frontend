import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Section, type SectionProps } from "./section";

function setup(props: Partial<SectionProps> = {}) {
  const onEdit = vi.fn();
  const onCancel = vi.fn();
  const onDone = vi.fn();
  render(
    <Section
      section="checks"
      editing={false}
      canEdit
      quiet={false}
      errors={[]}
      onEdit={onEdit}
      onCancel={onCancel}
      onDone={onDone}
      read={<p>Surface smooth</p>}
      form={<input aria-label="Label" />}
      {...props}
    />,
  );
  return { onEdit, onCancel, onDone };
}

describe("Section", () => {
  it("reads in words with an Edit button that asks to open", async () => {
    const { onEdit } = setup();
    const region = within(screen.getByRole("region", { name: "Checks" }));
    expect(region.getByText("Surface smooth")).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    await userEvent.click(region.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("has no Edit without the right to edit", () => {
    setup({ canEdit: false });
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("disables Edit while another section is open", () => {
    setup({ quiet: true });
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
  });

  it("shows the form with Cancel and Done instead of the words, and moves focus into it", () => {
    setup({ editing: true });
    const form = screen.getByRole("form", { name: "Checks" });
    expect(form).toHaveFocus();
    expect(within(form).getByRole("textbox", { name: "Label" })).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Done" })).toBeEnabled();
    expect(screen.queryByText("Surface smooth")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("Cancel asks to close, and Done submits", async () => {
    const { onCancel, onDone } = setup({ editing: true });
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("presses Done on Enter in a text field and Cancel on Esc", async () => {
    const { onCancel, onDone } = setup({ editing: true });
    await userEvent.type(screen.getByRole("textbox", { name: "Label" }), "Surface{Enter}");
    expect(onDone).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("turns Done off, and Enter with it, while the form has something to fix", async () => {
    const { onDone } = setup({ editing: true, doneDisabled: true });
    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Label" }), "x{Enter}");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says what erp-api refused under the heading, and keeps the words below it", () => {
    setup({ errors: ["Not saved: the check “Surface” needs at least 2 answers."] });
    const region = within(screen.getByRole("region", { name: "Checks" }));
    expect(region.getByRole("alert")).toHaveTextContent("Not saved: the check “Surface” needs at least 2 answers.");
    expect(region.getByText("Surface smooth")).toBeInTheDocument();
  });

  it("gives the keyboard's place back to Edit when the form closes", async () => {
    function Harness() {
      const [editing, setEditing] = useState(false);
      return (
        <Section
          section="checks"
          editing={editing}
          canEdit
          quiet={false}
          errors={[]}
          onEdit={() => setEditing(true)}
          onCancel={() => setEditing(false)}
          onDone={() => setEditing(false)}
          read={<p>Surface smooth</p>}
          form={<input aria-label="Label" />}
        />
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("form", { name: "Checks" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Edit" })).toHaveFocus();
  });
});
