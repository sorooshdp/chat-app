export const MAX_AVATAR_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_AVATAR_URL_LENGTH = 2048;
export const MAX_AVATAR_DATA_URL_BYTES = 2 * 1024 * 1024;
export const AVATAR_OUTPUT_DIMENSION = 512;
export const AVATAR_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
export const ALLOWED_AVATAR_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export function validateAvatarUrlInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_AVATAR_URL_LENGTH) {
    return `Image URL must be ${MAX_AVATAR_URL_LENGTH} characters or fewer.`;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "Enter a valid image URL starting with http:// or https://.";
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "Image URL must start with http:// or https://.";
  }
  return null;
}

export function validateAvatarFile(file: Pick<File, "type" | "size">): string | null {
  if (!ALLOWED_AVATAR_MIME_TYPES.includes(file.type as (typeof ALLOWED_AVATAR_MIME_TYPES)[number])) {
    return "Choose a PNG, JPEG, WebP, or GIF image.";
  }
  if (file.size > MAX_AVATAR_FILE_BYTES) {
    return "Image must be 5 MB or smaller.";
  }
  return null;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not read that image. Try another file."));
    };
    image.src = objectUrl;
  });
}

/**
 * Validate and downscale an uploaded avatar in the browser so the payload sent
 * to PATCH /api/users/me stays small (max 512 px, <= 2 MB data URL).
 */
export async function fileToAvatarDataUrl(file: File): Promise<string> {
  const validationError = validateAvatarFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const image = await loadImage(file);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) {
    throw new Error("Could not read that image. Try another file.");
  }

  const scale = Math.min(1, AVATAR_OUTPUT_DIMENSION / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Image processing is not supported in this browser.");
  }

  context.drawImage(image, 0, 0, width, height);
  let dataUrl = canvas.toDataURL("image/webp", 0.9);
  if (!dataUrl.startsWith("data:image/webp")) {
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#0f172a";
    context.fillRect(0, 0, width, height);
    dataUrl = canvas.toDataURL("image/jpeg", 0.9);
  }
  if (!dataUrl.startsWith("data:image/")) {
    throw new Error("Image processing is not supported in this browser.");
  }

  const base64 = dataUrl.split(",")[1] ?? "";
  const approximateBytes = Math.floor((base64.length * 3) / 4);
  if (approximateBytes > MAX_AVATAR_DATA_URL_BYTES) {
    throw new Error("Resized avatar is still too large. Try a smaller image.");
  }
  return dataUrl;
}

export function getAvatarInitial(
  name: string | null | undefined,
  email?: string | null,
): string {
  const label = name?.trim() || email?.trim() || "User";
  return label.charAt(0).toUpperCase();
}
