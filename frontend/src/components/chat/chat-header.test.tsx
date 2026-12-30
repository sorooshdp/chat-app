import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ChatHeader } from "./chat-header";

const baseProps = {
  displayName: "Bob",
  avatarUrl: null,
  isOnline: true,
  onBack: vi.fn(),
};

describe("ChatHeader", () => {
  it("renders a delete button for conversations and invokes it", () => {
    const onDeleteConversation = vi.fn();
    render(<ChatHeader {...baseProps} onDeleteConversation={onDeleteConversation} />);

    const buttons = screen.getAllByRole("button", { name: "Delete conversation" });
    fireEvent.click(buttons[0]!);

    expect(onDeleteConversation).toHaveBeenCalledTimes(1);
  });

  it("labels group deletion separately", () => {
    render(
      <ChatHeader
        {...baseProps}
        displayName="Team"
        isGroup={true}
        onDeleteConversation={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("button", { name: "Delete group" }).length).toBeGreaterThan(0);
  });

  it("invokes the mobile back button", () => {
    const onBack = vi.fn();
    render(<ChatHeader {...baseProps} onBack={onBack} />);

    fireEvent.click(screen.getByRole("button", { name: "Back to contacts" }));

    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
