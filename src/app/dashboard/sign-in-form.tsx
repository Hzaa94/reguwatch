"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Mode = "signin" | "signup";

/**
 * Email/password auth form for the dashboard, toggling between sign-in and
 * sign-up. On success the `@supabase/ssr` browser client persists the session
 * to cookies, then `router.refresh()` re-runs the Server Component in page.tsx
 * so it picks up the authenticated user and renders the control panel.
 *
 * Built on the project's existing browser client rather than the deprecated
 * `@supabase/auth-ui-react` package.
 */
export function SignInForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;

    setBusy(true);
    setError(null);
    setNotice(null);

    const supabase = createClient();
    const credentials = { email: email.trim(), password };

    if (mode === "signup") {
      const { data, error: signUpError } = await supabase.auth.signUp(
        credentials,
      );

      if (signUpError) {
        setError(signUpError.message);
        setBusy(false);
        return;
      }

      // Supabase only returns a session here when email confirmation is
      // disabled. If it is, the account exists but can't be logged into until
      // the user confirms — surface that instead of a silent no-op.
      if (!data.session) {
        setNotice(
          "Account created. Check your email to confirm your address, then sign in.",
        );
        setMode("signin");
        setPassword("");
        setBusy(false);
        return;
      }

      // Session cookies are set; re-render the Server Component so it sees the
      // newly signed-in user.
      router.refresh();
      return;
    }

    const { error: signInError } =
      await supabase.auth.signInWithPassword(credentials);

    if (signInError) {
      setError(signInError.message);
      setBusy(false);
      return;
    }

    router.refresh();
  }

  const isSignUp = mode === "signup";

  return (
    <form onSubmit={submit} className="mt-6 space-y-4">
      <div className="space-y-1">
        <label htmlFor="email" className="block text-sm font-medium text-gray-700">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          required
          className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={busy}
        />
      </div>

      <div className="space-y-1">
        <label
          htmlFor="password"
          className="block text-sm font-medium text-gray-700"
        >
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete={isSignUp ? "new-password" : "current-password"}
          required
          className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
        />
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {notice && <p className="text-sm text-green-700">{notice}</p>}

      <button
        type="submit"
        className="w-full rounded bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        disabled={busy || !email.trim() || !password}
      >
        {busy
          ? isSignUp
            ? "Creating account…"
            : "Signing in…"
          : isSignUp
            ? "Sign up"
            : "Sign in"}
      </button>

      <p className="text-center text-sm text-gray-600">
        {isSignUp ? "Already have an account?" : "Need an account?"}{" "}
        <button
          type="button"
          className="font-medium text-black underline disabled:opacity-50"
          onClick={() => switchMode(isSignUp ? "signin" : "signup")}
          disabled={busy}
        >
          {isSignUp ? "Sign in" : "Sign up"}
        </button>
      </p>
    </form>
  );
}
