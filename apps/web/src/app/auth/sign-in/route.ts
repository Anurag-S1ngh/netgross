import { getSignInUrl } from "@workos-inc/authkit-nextjs";
import { redirect } from "next/navigation";

/**
 * Starts the AuthKit hosted sign-in flow. Used as a plain link so Next.js prefetching
 * never triggers PKCE cookie writes on hover.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  redirect(await getSignInUrl());
}
