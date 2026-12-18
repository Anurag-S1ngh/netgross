"use server";

import { signOut } from "@workos-inc/authkit-nextjs";
import { headers } from "next/headers";

/**
 * POST-only sign-out server action. Clears the WorkOS session cookie and redirects to the
 * WorkOS logout endpoint, returning to this deployment's home page.
 */
export async function signOutAction(): Promise<void> {
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "http";
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const origin = host ? `${proto}://${host}` : undefined;
  await signOut(origin ? { returnTo: `${origin}/` } : undefined);
}
