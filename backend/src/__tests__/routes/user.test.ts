import request from "supertest";
import express, { type Express } from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import userRouter from "../../routes/user";
import db from "../../db";

jest.mock("../../db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

const mockedQuery = db.query as jest.Mock;

const app = express();
app.use(express.json({ limit: "3mb" }));
app.use("/api/users", userRouter);

const JWT_SECRET = process.env.JWT_SECRET!;
const USER_ID = 10;
const authHeader = `Bearer ${jwt.sign({ id: USER_ID, email: "ada@example.com" }, JWT_SECRET, { expiresIn: "1h" })}`;

const profile = {
  id: USER_ID,
  name: "Ada Lovelace",
  email: "ada@example.com",
  avatar_url: null,
  status: null,
  last_seen: null,
};

const tinyPng = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]).toString("base64");

describe("User profile routes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("requires authentication", async () => {
    expect((await request(app).get("/api/users/me")).status).toBe(401);
    expect((await request(app).patch("/api/users/me").send({ name: "X" })).status).toBe(401);
    expect(
      (
        await request(app)
          .put("/api/users/me/password")
          .send({ currentPassword: "a", newPassword: "b" })
      ).status,
    ).toBe(401);
  });

  it("returns the current profile", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [profile] });

    const response = await request(app).get("/api/users/me").set("Authorization", authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: profile });
    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringContaining("SELECT id, name, email, avatar_url, status, last_seen"),
      [USER_ID],
    );
  });

  it("updates display name, avatar URL, and status", async () => {
    const updated = {
      ...profile,
      name: "Ada",
      avatar_url: "https://example.com/ada.png",
      status: "In a meeting",
    };
    mockedQuery.mockResolvedValueOnce({ rows: [updated] });

    const response = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({
        name: "  Ada  ",
        avatar_url: "  https://example.com/ada.png  ",
        status: "  In   a meeting  ",
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: updated });
    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringMatching(/UPDATE users\s+SET name = \$2, avatar_url = \$3, status = \$4/),
      [USER_ID, "Ada", "https://example.com/ada.png", "In a meeting"],
    );
  });

  it("clears avatar and status when given null or blank values", async () => {
    const updated = { ...profile, avatar_url: null, status: null };
    mockedQuery.mockResolvedValueOnce({ rows: [updated] });

    const response = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({ avatar_url: null, status: "   " });

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual(updated);
    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringMatching(/UPDATE users\s+SET avatar_url = \$2, status = \$3/),
      [USER_ID, null, null],
    );
  });

  it("accepts a valid uploaded avatar data URL", async () => {
    const avatarUrl = `data:image/png;base64,${tinyPng}`;
    mockedQuery.mockResolvedValueOnce({ rows: [{ ...profile, avatar_url: avatarUrl }] });

    const response = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({ avatar_url: avatarUrl });

    expect(response.status).toBe(200);
    expect(response.body.user.avatar_url).toBe(avatarUrl);
  });

  it("rejects empty update bodies and unknown fields", async () => {
    const empty = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({});
    const unknown = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({ email: "new@example.com" });

    expect(empty.status).toBe(400);
    expect(empty.body.error).toContain("No profile fields");
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toContain("No profile fields");
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("rejects blank or overly long names", async () => {
    const blank = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({ name: "   " });
    const long = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({ name: "a".repeat(101) });

    expect(blank.status).toBe(400);
    expect(blank.body.error).toContain("Display name");
    expect(long.status).toBe(400);
    expect(long.body.error).toContain("100 characters");
  });

  it("rejects overly long status values", async () => {
    const response = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({ status: "a".repeat(81) });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain("80 characters");
  });

  it("rejects unsafe or malformed avatar URLs", async () => {
    const cases = [
      "javascript:alert(1)",
      "https://",
      "https://example.com/" + "a".repeat(2040),
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      "data:image/png;base64,AAAA",
      "data:image/jpeg;base64," + tinyPng,
    ];

    for (const avatar_url of cases) {
      const response = await request(app)
        .patch("/api/users/me")
        .set("Authorization", authHeader)
        .send({ avatar_url });

      expect(response.status).toBe(400);
      expect(response.body.error).toBeTruthy();
    }
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("rejects oversized avatar uploads", async () => {
    const oversized = `data:image/png;base64,${"A".repeat(2_800_000)}`;
    const response = await request(app)
      .patch("/api/users/me")
      .set("Authorization", authHeader)
      .send({ avatar_url: oversized });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain("2 MB");
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("maps a missing user to 404", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [] });

    const response = await request(app).get("/api/users/me").set("Authorization", authHeader);

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("User not found.");
  });
});

describe("Change password route", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("requires current and new passwords", async () => {
    const missingCurrent = await request(app)
      .put("/api/users/me/password")
      .set("Authorization", authHeader)
      .send({ newPassword: "Password456!" });
    const missingNew = await request(app)
      .put("/api/users/me/password")
      .set("Authorization", authHeader)
      .send({ currentPassword: "Password123!" });

    expect(missingCurrent.status).toBe(400);
    expect(missingCurrent.body.error).toContain("Current password");
    expect(missingNew.status).toBe(400);
    expect(missingNew.body.error).toContain("New password");
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("applies the same password policy as signup", async () => {
    const weakPasswords = ["short1!", "lowercase123!", "NoNumbers!", "Password123"];

    for (const newPassword of weakPasswords) {
      const response = await request(app)
        .put("/api/users/me/password")
        .set("Authorization", authHeader)
        .send({ currentPassword: "Password123!", newPassword });

      expect(response.status).toBe(400);
      expect(response.body.error).toContain("Password");
    }
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("rejects the current password when it is incorrect", async () => {
    const hash = await bcrypt.hash("Password123!", 10);
    mockedQuery.mockResolvedValueOnce({ rows: [{ pass: hash }] });

    const response = await request(app)
      .put("/api/users/me/password")
      .set("Authorization", authHeader)
      .send({ currentPassword: "WrongPassword123!", newPassword: "NewPassword456!" });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Current password is incorrect.");
    expect(mockedQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects a new password that matches the current password", async () => {
    const response = await request(app)
      .put("/api/users/me/password")
      .set("Authorization", authHeader)
      .send({ currentPassword: "Password123!", newPassword: "Password123!" });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain("different");
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("hashes and stores the new password after verifying the current one", async () => {
    const currentHash = await bcrypt.hash("Password123!", 10);
    mockedQuery
      .mockResolvedValueOnce({ rows: [{ pass: currentHash }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const response = await request(app)
      .put("/api/users/me/password")
      .set("Authorization", authHeader)
      .send({ currentPassword: "Password123!", newPassword: "NewPassword456!" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ message: "Password updated" });
    expect(mockedQuery).toHaveBeenCalledTimes(2);
    expect(mockedQuery).toHaveBeenNthCalledWith(
      2,
      "UPDATE users SET pass = $2 WHERE id = $1",
      [USER_ID, expect.any(String)],
    );
    const storedHash = mockedQuery.mock.calls[1]![1][1] as string;
    expect(storedHash).not.toBe("NewPassword456!");
    await expect(bcrypt.compare("NewPassword456!", storedHash)).resolves.toBe(true);
  });

  it("returns 404 when the authenticated user no longer exists", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .put("/api/users/me/password")
      .set("Authorization", authHeader)
      .send({ currentPassword: "Password123!", newPassword: "NewPassword456!" });

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("User not found.");
  });

  it("rate limits repeated password change attempts", async () => {
    let limitedApp!: Express;
    jest.isolateModules(() => {
      const previous = process.env.PASSWORD_CHANGE_RATE_LIMIT_MAX;
      process.env.PASSWORD_CHANGE_RATE_LIMIT_MAX = "2";
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const limitedRouter = require("../../routes/user").default;
      if (previous === undefined) delete process.env.PASSWORD_CHANGE_RATE_LIMIT_MAX;
      else process.env.PASSWORD_CHANGE_RATE_LIMIT_MAX = previous;

      limitedApp = express();
      limitedApp.use(express.json());
      limitedApp.use("/api/users", limitedRouter);
    });

    const attempt = () =>
      request(limitedApp)
        .put("/api/users/me/password")
        .set("Authorization", authHeader)
        .send({});

    expect((await attempt()).status).toBe(400);
    expect((await attempt()).status).toBe(400);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toContain("Too many password change attempts");
  });
});
