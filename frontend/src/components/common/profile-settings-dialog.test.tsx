import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProfileSettingsDialog } from "./profile-settings-dialog";
import {
  changePassword,
  fetchCurrentUser,
  updateCurrentUser,
} from "@/lib/utils/api";
import { fileToAvatarDataUrl } from "@/lib/utils/avatar";
import type { UserProfile } from "@/lib/types/api";

vi.mock("@/lib/utils/auth", () => ({
  getAuthToken: vi.fn(() => "token-123"),
}));

vi.mock("@/lib/utils/api", () => ({
  fetchCurrentUser: vi.fn(),
  updateCurrentUser: vi.fn(),
  changePassword: vi.fn(),
}));

vi.mock("@/lib/utils/avatar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils/avatar")>();
  return { ...actual, fileToAvatarDataUrl: vi.fn() };
});

const mockedFetchCurrentUser = vi.mocked(fetchCurrentUser);
const mockedUpdateCurrentUser = vi.mocked(updateCurrentUser);
const mockedChangePassword = vi.mocked(changePassword);
const mockedFileToAvatarDataUrl = vi.mocked(fileToAvatarDataUrl);

const baseProfile: UserProfile = {
  id: 1,
  name: "Ada Lovelace",
  email: "ada@example.com",
  avatar_url: null,
  status: "Available",
  last_seen: null,
};

function renderDialog(overrides: Partial<Parameters<typeof ProfileSettingsDialog>[0]> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    onProfileUpdated: vi.fn(),
    ...overrides,
  };
  return { ...render(<ProfileSettingsDialog {...props} />), props };
}

describe("ProfileSettingsDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFetchCurrentUser.mockResolvedValue(baseProfile);
    mockedUpdateCurrentUser.mockImplementation(async (input) => ({
      ...baseProfile,
      name: input.name ?? baseProfile.name,
      avatar_url: input.avatar_url === undefined ? baseProfile.avatar_url : input.avatar_url,
      status: input.status === undefined ? baseProfile.status : input.status,
    }));
  });

  it("loads the current profile into the form when opened", async () => {
    renderDialog();

    expect(screen.getByRole("dialog", { name: "Profile & account" })).toBeInTheDocument();
    expect(screen.getByText("Loading profile...")).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByLabelText("Display name")).toHaveValue("Ada Lovelace"),
    );
    expect(screen.getByLabelText("Status")).toHaveValue("Available");
    expect(mockedFetchCurrentUser).toHaveBeenCalledWith("token-123");
  });

  it("saves display name and status and notifies the dashboard", async () => {
    const { props } = renderDialog();
    const nameInput = await screen.findByLabelText("Display name");
    fireEvent.change(nameInput, { target: { value: "  Ada Byron  " } });
    fireEvent.change(screen.getByLabelText("Status"), {
      target: { value: "  In   a meeting  " },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(mockedUpdateCurrentUser).toHaveBeenCalledWith(
        {
          name: "Ada Byron",
          avatar_url: null,
          status: "In a meeting",
        },
        "token-123",
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Profile saved.");
    expect(props.onProfileUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Ada Byron", status: "In a meeting" }),
    );
  });

  it("rejects invalid avatar URLs before saving", async () => {
    renderDialog();
    await screen.findByLabelText("Display name");

    const urlInput = screen.getByLabelText("Or paste an image URL");
    fireEvent.change(urlInput, { target: { value: "ftp://example.com/avatar.png" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Image URL must start with http:// or https://.",
    );
    expect(mockedUpdateCurrentUser).not.toHaveBeenCalled();

    fireEvent.change(urlInput, {
      target: { value: "https://example.com/avatar.png" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(mockedUpdateCurrentUser).toHaveBeenCalledWith(
        {
          name: "Ada Lovelace",
          avatar_url: "https://example.com/avatar.png",
          status: "Available",
        },
        "token-123",
      ),
    );
  });

  it("removes an existing avatar", async () => {
    mockedFetchCurrentUser.mockResolvedValue({
      ...baseProfile,
      avatar_url: "https://example.com/ada.png",
    });
    renderDialog();
    await screen.findByLabelText("Display name");

    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(mockedUpdateCurrentUser).toHaveBeenCalledWith(
        expect.objectContaining({ avatar_url: null }),
        "token-123",
      ),
    );
  });

  it("previews and saves an uploaded avatar", async () => {
    mockedFileToAvatarDataUrl.mockResolvedValue("data:image/png;base64,abc");
    renderDialog();
    await screen.findByLabelText("Display name");

    const file = new File(["image"], "avatar.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Upload avatar image"), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(screen.getByAltText("Avatar preview")).toHaveAttribute(
        "src",
        "data:image/png;base64,abc",
      ),
    );
    expect(screen.getByLabelText("Or paste an image URL")).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(mockedUpdateCurrentUser).toHaveBeenCalledWith(
        expect.objectContaining({ avatar_url: "data:image/png;base64,abc" }),
        "token-123",
      ),
    );
  });

  it("shows avatar processing errors", async () => {
    mockedFileToAvatarDataUrl.mockRejectedValue(new Error("Image must be 5 MB or smaller."));
    renderDialog();
    await screen.findByLabelText("Display name");

    fireEvent.change(screen.getByLabelText("Upload avatar image"), {
      target: { files: [new File(["x"], "big.png", { type: "image/png" })] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("5 MB or smaller");
  });

  it("shows profile load errors", async () => {
    mockedFetchCurrentUser.mockRejectedValue(new Error("Server unavailable"));
    renderDialog();

    expect(await screen.findByRole("alert")).toHaveTextContent("Server unavailable");
    expect(screen.getByLabelText("Display name")).toHaveValue("");
  });

  it("validates and submits a password change", async () => {
    mockedChangePassword.mockResolvedValue(undefined);
    renderDialog();
    await screen.findByLabelText("Display name");

    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    const current = screen.getByLabelText("Current password");
    const next = screen.getByLabelText("New password");
    const confirm = screen.getByLabelText("Confirm new password");

    fireEvent.change(current, { target: { value: "Password123!" } });
    fireEvent.change(next, { target: { value: "short" } });
    fireEvent.change(confirm, { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "at least 8 characters",
    );
    expect(mockedChangePassword).not.toHaveBeenCalled();

    fireEvent.change(next, { target: { value: "NewPassword456!" } });
    fireEvent.change(confirm, { target: { value: "DifferentPass456!" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "New passwords do not match.",
    );
    expect(mockedChangePassword).not.toHaveBeenCalled();

    fireEvent.change(confirm, { target: { value: "NewPassword456!" } });
    expect(screen.getByText(/Password strength:/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() =>
      expect(mockedChangePassword).toHaveBeenCalledWith(
        "Password123!",
        "NewPassword456!",
        "token-123",
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Password updated.");
    expect(screen.getByLabelText("Current password")).toHaveValue("");
    expect(screen.getByLabelText("New password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm new password")).toHaveValue("");
  });

  it("shows server errors from password change", async () => {
    mockedChangePassword.mockRejectedValue(
      new Error("Current password is incorrect."),
    );
    renderDialog();
    await screen.findByLabelText("Display name");

    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    fireEvent.change(screen.getByLabelText("Current password"), {
      target: { value: "WrongPassword1!" },
    });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "NewPassword456!" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "NewPassword456!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Current password is incorrect.",
    );
  });

  it("closes with the close button and Escape once idle", async () => {
    const { props } = renderDialog();
    await screen.findByLabelText("Display name");

    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });
});
