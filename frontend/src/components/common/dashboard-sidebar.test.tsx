import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DashboardSidebar } from "./dashboard-sidebar";

function renderSidebar(isOpen = false) {
  const props = {
    isOpen,
    onToggle: vi.fn(),
    onClose: vi.fn(),
    onOpenCreateGroup: vi.fn(),
    onOpenSettings: vi.fn(),
    onLogout: vi.fn(),
  };
  return { ...render(<DashboardSidebar {...props} />), props };
}

describe("DashboardSidebar", () => {
  it("toggles the drawer from the hamburger button", () => {
    const { props } = renderSidebar(false);

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    expect(props.onToggle).toHaveBeenCalledTimes(1);
  });

  it("exposes create group, settings and logout when open", () => {
    const { props } = renderSidebar(true);

    fireEvent.click(screen.getByRole("button", { name: "New group" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    expect(props.onOpenCreateGroup).toHaveBeenCalledTimes(1);
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(props.onLogout).toHaveBeenCalledTimes(1);
  });

  it("marks the drawer hidden and inert when closed", () => {
    renderSidebar(false);

    const menu = document.getElementById("dashboard-menu");
    expect(menu).toHaveAttribute("aria-hidden", "true");
    expect(menu).toHaveAttribute("inert");
  });
});
