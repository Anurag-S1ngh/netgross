import { authkitProxy } from "@workos-inc/authkit-nextjs";

/**
 * Refreshes the WorkOS AuthKit session on every app page (Next.js 16 proxy).
 * Static assets, the public pitch video, the signature-verified Razorpay webhook and the
 * auth routes themselves are excluded so they never depend on a browser session.
 */
export default authkitProxy();

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|netgross-pitch.mp4|api/razorpay/webhook|auth/).*)"],
};
