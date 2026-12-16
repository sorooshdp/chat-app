import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { DashboardClient } from "@/components/common/dashboard-client";
import type { JSX } from "react";

/**
 * The middleware already protects this route; this check only covers direct
 * renders (for example, a stale prefetch after clearing the cookie).
 *
 * Conversations are loaded by `DashboardClient` in the browser instead of
 * here. A Server Component fetch to the API blocks navigation; when the API
 * is slow (cold start) the RSC stream can be closed by the platform and the
 * browser shows "Connection closed." Loading in the client keeps the
 * dashboard responsive and lets us show a retry state.
 */
export default async function Dashboard(): Promise<JSX.Element> {
  const cookieStore = await cookies();
  const token = cookieStore.get("token")?.value;

  if (!token) {
    redirect("/login");
  }

  return <DashboardClient />;
}
