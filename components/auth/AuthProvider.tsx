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
  /** Register with the shopper's name + mobile (saved to their profile). */
  signUp: (
    email: string,
    password: string,
    profile?: { fullName?: string; phone?: string },
  ) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  /** True when the account carries the admin role (app_metadata.role==="admin",
   *  set from the Supabase dashboard — NOT user-writable). Gates admin tools. */
  isAdmin: boolean;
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

/** Admin role lives in app_metadata (set via the Supabase dashboard, never by
 *  the client) so it can't be self-assigned. Carried in the JWT — no DB call. */
function isAdminUser(user: User | null): boolean {
  const meta = user?.app_metadata as { role?: string } | undefined;
  return meta?.role === "admin";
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
    async (
      email: string,
      password: string,
      profile?: { fullName?: string; phone?: string },
    ) => {
      if (!client) return { error: "Sign-up isn't available right now." };
      const fullName = profile?.fullName?.trim() || undefined;
      const phone = profile?.phone?.trim() || undefined;
      const { data, error } = await client.auth.signUp({
        email,
        password,
        // Store the name in auth metadata so displayName resolves immediately.
        ...(fullName ? { options: { data: { full_name: fullName } } } : {}),
      });
      if (error) return { error: friendlyError(error.message) };

      // Persist name + mobile to the customer_profile. Email confirmation is off,
      // so signUp returns a live session — the browser client is now authenticated
      // and RLS lets the new user write their OWN row. Best-effort: a failed write
      // never blocks registration (the agent just won't know the phone yet).
      const userId = data.user?.id;
      if (userId && (fullName || phone)) {
        try {
          await client.from("customer_profile").upsert(
            {
              user_id: userId,
              ...(fullName ? { full_name: fullName } : {}),
              ...(phone ? { default_phone: phone } : {}),
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id" },
          );
        } catch {
          /* profile enrichment only — ignore */
        }
      }
      return { error: null };
    },
    [client],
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
      signOut,
      isAdmin: isAdminUser(session?.user ?? null),
    }),
    [loading, session, signIn, signUp, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
