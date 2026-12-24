"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { SessionProvider, useSession } from "next-auth/react";
import { Analytics } from "@vercel/analytics/react";
import { SentryUserContext } from "@/components/SentryUserContext";
import { PWAProvider } from "@/components/PWAProvider";
import { PWAInstallBanner } from "@/components/PWAInstallBanner";
import { IntlProvider } from "@/components/IntlProvider";
import { QueryInvalidationProvider } from "@/lib/queryInvalidation";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const THEME_STORAGE_KEY = "theme-preference";
const PROFILE_ENDPOINT = "/api/profile";

interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function readStoredPreference(): ThemePreference | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : null;
  } catch {
    return null;
  }
}

function writeStoredPreference(preference: ThemePreference) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage failures (private mode, quota, etc.)
  }
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === "system" ? getSystemTheme() : preference;
}

function applyThemeToDocument(resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", resolved);
  document.documentElement.style.colorScheme = resolved;
}

interface ThemeProviderProps {
  children: React.ReactNode;
  initialPreference?: ThemePreference;
}

export function ThemeProvider({ children, initialPreference }: ThemeProviderProps) {
  const { status } = useSession();
  const [preference, setPreferenceState] = useState<ThemePreference>(
    initialPreference ?? "system"
  );
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>("light");
  const hydratedRef = useRef(false);

  // Apply the resolved theme to the document whenever it changes.
  useEffect(() => {
    const resolved = resolveTheme(preference);
    setResolvedTheme(resolved);
    applyThemeToDocument(resolved);
  }, [preference]);

  // Listen for OS preference changes while in "system" mode.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => {
      if (preference !== "system") return;
      const resolved = mediaQuery.matches ? "dark" : "light";
      setResolvedTheme(resolved);
      applyThemeToDocument(resolved);
    };
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    }
    // Legacy Safari support
    mediaQuery.addListener(handleChange);
    return () => mediaQuery.removeListener(handleChange);
  }, [preference]);

  // Initialize from persisted preference: prop -> profile API -> localStorage -> system.
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;

    if (initialPreference) {
      setPreferenceState(initialPreference);
      writeStoredPreference(initialPreference);
      return;
    }

    const stored = readStoredPreference();
    if (stored) {
      setPreferenceState(stored);
    }

    if (status !== "authenticated") return;

    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(PROFILE_ENDPOINT, {
          method: "GET",
          headers: { Accept: "application/json" },
          credentials: "same-origin",
        });
        if (!response.ok) return;
        const data = await response.json();
        const remote = data?.themePreference ?? data?.theme ?? data?.preferences?.theme;
        if (!cancelled && isThemePreference(remote)) {
          setPreferenceState(remote);
          writeStoredPreference(remote);
        }
      } catch {
        // Fall back to localStorage / system preference.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialPreference, status]);

  const setPreference = useCallback((next: ThemePreference) => {
    if (!isThemePreference(next)) return;
    setPreferenceState(next);
    writeStoredPreference(next);
    const resolved = resolveTheme(next);
    setResolvedTheme(resolved);
    applyThemeToDocument(resolved);

    // Persist to the user's profile; failures are non-fatal (localStorage still holds it).
    void fetch(PROFILE_ENDPOINT, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ themePreference: next }),
    }).catch(() => {
      // Ignore network errors; preference remains applied locally.
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ preference, resolvedTheme, setPreference }),
    [preference, resolvedTheme, setPreference]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}

interface ProvidersProps {
  children: React.ReactNode;
  locale: string;
  messages: any;
}

export function Providers({ children, locale, messages }: ProvidersProps) {
  return (
    <SessionProvider>
      <ThemeProvider>
        <IntlProvider locale={locale} messages={messages}>
          <QueryInvalidationProvider>
            <SentryUserContext />
            {children}
            <PWAProvider />
            <PWAInstallBanner />
            <Analytics />
          </QueryInvalidationProvider>
        </IntlProvider>
      </ThemeProvider>
    </SessionProvider>
  );
}