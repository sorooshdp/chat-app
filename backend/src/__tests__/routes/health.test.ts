import request from "supertest";
import express from "express";
import db from "../../db";
import { createHealthRouter } from "../../routes/health";

jest.mock("../../db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

const mockedQuery = db.query as jest.Mock;
const VERSION = "1.2.3";

const app = express();
app.use("/api/health", createHealthRouter(VERSION));

describe("Health routes", () => {
  const originalTimeout = process.env.HEALTH_DB_TIMEOUT_MS;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    if (originalTimeout === undefined) delete process.env.HEALTH_DB_TIMEOUT_MS;
    else process.env.HEALTH_DB_TIMEOUT_MS = originalTimeout;
  });

  it("reports readiness when the database responds", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });

    const response = await request(app).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "ok",
      version: VERSION,
      checks: { database: "ok" },
    });
    expect(typeof response.body.timestamp).toBe("string");
    expect(mockedQuery).toHaveBeenCalledWith("SELECT 1");
  });

  it("returns 503 from readiness when the database is unavailable", async () => {
    mockedQuery.mockRejectedValueOnce(new Error("connection refused"));

    const response = await request(app).get("/api/health");

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      status: "error",
      version: VERSION,
      checks: { database: "error" },
    });
  });

  it("returns 503 from /ready when the database query hangs", async () => {
    process.env.HEALTH_DB_TIMEOUT_MS = "25";
    mockedQuery.mockReturnValueOnce(new Promise(() => {}));

    const response = await request(app).get("/api/health/ready");

    expect(response.status).toBe(503);
    expect(response.body.checks.database).toBe("error");
  });

  it("keeps liveness up without touching the database", async () => {
    mockedQuery.mockRejectedValue(new Error("database down"));

    const response = await request(app).get("/api/health/live");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "ok", version: VERSION });
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});
