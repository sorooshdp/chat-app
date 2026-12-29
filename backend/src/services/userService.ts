import bcrypt from "bcryptjs";
import type { User } from "../types/database";
import db from "../db";
import { validatePasswordStrength } from "../utils/passwordValidation";

export const MAX_NAME_LENGTH = 100;
export const MAX_STATUS_LENGTH = 80;
export const MAX_AVATAR_URL_LENGTH = 2048;
export const MAX_AVATAR_DATA_URL_BYTES = 2 * 1024 * 1024;
export const ALLOWED_AVATAR_DATA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export type PublicUser = Pick<
  User,
  "id" | "name" | "email" | "avatar_url" | "status" | "last_seen"
>;

export interface UpdateProfileInput {
  name?: unknown;
  avatar_url?: unknown;
  status?: unknown;
}

/** Error with an HTTP status so controllers can map failures consistently. */
export class UserServiceError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "UserServiceError";
  }
}

const PROFILE_COLUMNS = "id, name, email, avatar_url, status, last_seen";
const DATA_URL_PATTERN =
  /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/;
const AVATAR_ERROR_MESSAGE =
  "Avatar must be an http(s) image URL or a PNG, JPEG, WebP, or GIF upload.";

function hasOwn(input: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(input, key);
}

function normalizeName(value: unknown): string {
  if (typeof value !== "string") {
    throw new UserServiceError("Display name is required.", 400);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new UserServiceError("Display name cannot be empty.", 400);
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    throw new UserServiceError(
      `Name must be ${MAX_NAME_LENGTH} characters or fewer.`,
      400,
    );
  }
  return trimmed;
}

function normalizeStatus(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new UserServiceError("Status must be text.", 400);
  }
  const normalized = value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (normalized.length > MAX_STATUS_LENGTH) {
    throw new UserServiceError(
      `Status must be ${MAX_STATUS_LENGTH} characters or fewer.`,
      400,
    );
  }
  return normalized;
}

function detectImageType(buffer: Buffer): (typeof ALLOWED_AVATAR_DATA_TYPES)[number] | null {
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") {
      return "image/gif";
    }
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function validateAvatarDataUrl(value: string): void {
  const match = DATA_URL_PATTERN.exec(value);
  if (!match) {
    throw new UserServiceError(AVATAR_ERROR_MESSAGE, 400);
  }

  const declaredType = match[1] as (typeof ALLOWED_AVATAR_DATA_TYPES)[number];
  const base64 = match[2]!;
  const maxEncodedLength = Math.ceil(MAX_AVATAR_DATA_URL_BYTES / 3) * 4;
  if (base64.length > maxEncodedLength) {
    throw new UserServiceError("Avatar image must be 2 MB or smaller.", 400);
  }

  const buffer = Buffer.from(base64, "base64");
  if (buffer.length === 0 || buffer.length > MAX_AVATAR_DATA_URL_BYTES) {
    throw new UserServiceError("Avatar image must be 2 MB or smaller.", 400);
  }

  if (detectImageType(buffer) !== declaredType) {
    throw new UserServiceError(AVATAR_ERROR_MESSAGE, 400);
  }
}

function normalizeAvatarUrl(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new UserServiceError(AVATAR_ERROR_MESSAGE, 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("data:")) {
    validateAvatarDataUrl(trimmed);
    return trimmed;
  }

  if (trimmed.length > MAX_AVATAR_URL_LENGTH) {
    throw new UserServiceError(
      `Avatar URL must be ${MAX_AVATAR_URL_LENGTH} characters or fewer.`,
      400,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UserServiceError(AVATAR_ERROR_MESSAGE, 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UserServiceError(AVATAR_ERROR_MESSAGE, 400);
  }
  return trimmed;
}

export class UserService {
  static async getProfile(userId: number): Promise<PublicUser> {
    const { rows } = await db.query<PublicUser>(
      `SELECT ${PROFILE_COLUMNS}
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const user = rows[0];
    if (!user) {
      throw new UserServiceError("User not found.", 404);
    }
    return user;
  }

  static async updateProfile(
    userId: number,
    input: UpdateProfileInput,
  ): Promise<PublicUser> {
    const assignments: string[] = [];
    const values: unknown[] = [userId];

    if (hasOwn(input, "name")) {
      values.push(normalizeName(input.name));
      assignments.push(`name = $${values.length}`);
    }
    if (hasOwn(input, "avatar_url")) {
      values.push(normalizeAvatarUrl(input.avatar_url));
      assignments.push(`avatar_url = $${values.length}`);
    }
    if (hasOwn(input, "status")) {
      values.push(normalizeStatus(input.status));
      assignments.push(`status = $${values.length}`);
    }

    if (assignments.length === 0) {
      throw new UserServiceError("No profile fields provided.", 400);
    }

    const { rows } = await db.query<PublicUser>(
      `UPDATE users
       SET ${assignments.join(", ")}
       WHERE id = $1
       RETURNING ${PROFILE_COLUMNS}`,
      values,
    );
    const user = rows[0];
    if (!user) {
      throw new UserServiceError("User not found.", 404);
    }
    return user;
  }

  static async changePassword(
    userId: number,
    currentPassword: unknown,
    newPassword: unknown,
  ): Promise<void> {
    if (typeof currentPassword !== "string" || !currentPassword) {
      throw new UserServiceError("Current password is required.", 400);
    }
    if (typeof newPassword !== "string" || !newPassword) {
      throw new UserServiceError("New password is required.", 400);
    }

    const policyError = validatePasswordStrength(newPassword);
    if (policyError) {
      throw new UserServiceError(policyError, 400);
    }
    if (newPassword === currentPassword) {
      throw new UserServiceError(
        "New password must be different from your current password.",
        400,
      );
    }

    const { rows } = await db.query<Pick<User, "pass">>(
      "SELECT pass FROM users WHERE id = $1 LIMIT 1",
      [userId],
    );
    const user = rows[0];
    if (!user) {
      throw new UserServiceError("User not found.", 404);
    }

    const matches = await bcrypt.compare(currentPassword, user.pass);
    if (!matches) {
      throw new UserServiceError("Current password is incorrect.", 400);
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await db.query("UPDATE users SET pass = $2 WHERE id = $1", [
      userId,
      hashedPassword,
    ]);
  }

  static async searchUsers(
    query: string,
    currentUserId: number,
    limit: number = 20,
  ): Promise<Array<Pick<User, "id" | "name" | "email" | "avatar_url" | "status">>> {
    const trimmed = query?.trim();
    if (!trimmed || trimmed.length < 2) {
      return [];
    }

    // Escape SQL LIKE wildcards (%, _, \)
    const escaped = trimmed.replace(/[%_\\]/g, "\\$&");
    const searchTerm = `%${escaped}%`;

    try {
      const { rows } = await db.query<Pick<User, "id" | "name" | "email" | "avatar_url" | "status">>(
        `SELECT id, name, email, avatar_url, status
         FROM users
         WHERE id <> $1
           AND (name ILIKE $2 ESCAPE '\\' OR email ILIKE $2 ESCAPE '\\')
         LIMIT $3`,
        [currentUserId, searchTerm, limit],
      );

      return rows;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      throw new Error(`User search failed: ${message}`);
    }
  }
}
