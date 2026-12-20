"use client";

import { useState } from "react";
import { getCurrentUserId } from "@/lib/utils/auth";

export function useCurrentUser(): number | null {
  const [currentUserId] = useState<number | null>(() => {
    if (typeof document === "undefined") return null;
    try {
      return getCurrentUserId();
    } catch {
      return null;
    }
  });

  return currentUserId;
}
