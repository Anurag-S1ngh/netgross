"use client";

import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { signOutAction } from "@/app/auth/actions";

/** Header account menu: signed-in user + POST sign-out, or a WorkOS sign-in link. */
export function AuthMenu() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <span className="auth-status" aria-live="polite">
        Checking session…
      </span>
    );
  }

  if (!user) {
    return (
      <a className="btn btn-primary btn-small" href="/auth/sign-in">
        Sign in
      </a>
    );
  }

  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || "Account";
  return (
    <div className="auth-menu">
      <span className="auth-user" title={user.email ?? name}>
        {user.email ?? name}
      </span>
      <form action={signOutAction}>
        <button type="submit" className="btn btn-secondary btn-small">
          Sign out
        </button>
      </form>
    </div>
  );
}
