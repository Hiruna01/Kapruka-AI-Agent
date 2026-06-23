"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  getSupabaseBrowserClient,
  isSupabaseConfigured,
} from "@/lib/supabase/client";
import { DEMO_EMAIL, DEMO_PASSWORD } from "@/lib/supabase/memory";

/**
 * Auth state for the concierge. Auth is OPTIONAL — anonymous browsing always
 * works. When Supabase isn't configured, `enabled` is false and every action
 * is a no-op, so the UI simply hides the sign-in affordances and nothing else
 * changes about the existing anonymous chat flow.
 */
interface AuthState {
  /** Whether Supabase is configured at all (controls whether auth UI shows). */
  enabled: boolean;
  /** Still resolving the initial session. */
  loading: boolean;
  user: User | null;
  session: Session | null;
  /** A friendly display name (full name, else the email's local part). */
  displayName: string | null;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string) => Promise<{ error: string | null }>;
  signInAsDemo: () => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/** Map Supabase auth errors to short, human messages. */
function friendlyError(message: string | undefined): string {
  if (!message) return "Something went wrong. Please try again.";
  if (/invalid login credentials/i.test(message))
    return "That email and password don't match.";
  if (/user already registered/i.test(message))
    return "An account with that email already exists — try signing in.";
  if (/password should be at least/i.test(message))
    return "Please use a password of at least 6 characters.";
  return message;
}

function nameFromUser(user: User | null): string | null {
  if (!user) return null;
  const meta = user.user_metadata as { full_name?: string; name?: string } | undefined;
  return meta?.full_name || meta?.name || user.email?.split("@")[0] || null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const client = useMemo(() => getSupabaseBrowserClient(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    if (!client) return;
    let active = true;

    client.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
    });

    const { data: sub } = client.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [client]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!client) return { error: "Sign-in isn't available right now." };
      const { error } = await client.auth.signInWithPassword({ email, password });
      return { error: error ? friendlyError(error.message) : null };
    },
    [client],
  );

  const signUp = useCallback(
    async (email: string, password: string) => {
      if (!client) return { error: "Sign-up isn't available right now." };
      const { error } = await client.auth.signUp({ email, password });
      return { error: error ? friendlyError(error.message) : null };
    },
    [client],
  );

  const signInAsDemo = useCallback(
    () => signIn(DEMO_EMAIL, DEMO_PASSWORD),
    [signIn],
  );

  const signOut = useCallback(async () => {
    if (!client) return;
    await client.auth.signOut();
  }, [client]);

  const value = useMemo<AuthState>(
    () => ({
      enabled: isSupabaseConfigured,
      loading,
      user: session?.user ?? null,
      session,
      displayName: nameFromUser(session?.user ?? null),
      signIn,
      signUp,
      signInAsDemo,
      signOut,
    }),
    [loading, session, signIn, signUp, signInAsDemo, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
