import { useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

const AUTH_SESSION_CHANGED_KEY = "hearmeout:auth-session-changed";
const AUTH_SESSION_CHANNEL_NAME = "hearmeout:auth-session";

function createAuthSessionChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;

  try {
    return new BroadcastChannel(AUTH_SESSION_CHANNEL_NAME);
  } catch (error) {
    console.warn("BroadcastChannel is unavailable; using storage events for account changes:", error);
    return null;
  }
}

const authSessionChannel = createAuthSessionChannel();

type AuthSessionSubscription = {
  subscriberCount: number;
  handleMessage: () => void;
  handleStorage: (event: StorageEvent) => void;
};

const authSessionSubscriptions = new WeakMap<QueryClient, AuthSessionSubscription>();

function subscribeToAuthSessionChanges(queryClient: QueryClient): () => void {
  const current = authSessionSubscriptions.get(queryClient);
  if (current) {
    current.subscriberCount += 1;
    return () => unsubscribeFromAuthSessionChanges(queryClient);
  }

  const handleMessage = () => {
    void queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
  };
  const handleStorage = (event: StorageEvent) => {
    if (event.key === AUTH_SESSION_CHANGED_KEY && event.newValue !== null) handleMessage();
  };
  const subscription = { subscriberCount: 1, handleMessage, handleStorage };
  authSessionSubscriptions.set(queryClient, subscription);
  authSessionChannel?.addEventListener("message", handleMessage);
  window.addEventListener("storage", handleStorage);

  return () => unsubscribeFromAuthSessionChanges(queryClient);
}

function unsubscribeFromAuthSessionChanges(queryClient: QueryClient): void {
  const subscription = authSessionSubscriptions.get(queryClient);
  if (!subscription) return;
  subscription.subscriberCount -= 1;
  if (subscription.subscriberCount > 0) return;

  authSessionChannel?.removeEventListener("message", subscription.handleMessage);
  window.removeEventListener("storage", subscription.handleStorage);
  authSessionSubscriptions.delete(queryClient);
}

function notifyOtherTabsOfAuthChange(): void {
  if (authSessionChannel) {
    try {
      authSessionChannel.postMessage("changed");
      return;
    } catch (error) {
      console.warn("Failed to notify other tabs through BroadcastChannel:", error);
    }
  }

  try {
    window.localStorage.setItem(AUTH_SESSION_CHANGED_KEY, `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  } catch (error) {
    console.warn("Failed to notify other tabs about an account change:", error);
  }
}

export interface UserData {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  timeZone: string;
  savedTimeZone: string | null;
  role: "user" | "superAdmin";
  subscription: {
    status: "free" | "active" | "cancelled" | "expired";
    monthlyRecordingCount: number;
    hasVideoAccess: boolean;
  };
  canRecord: boolean;
  recordingsRemaining: number | "unlimited";
  recordingLimit: number;
  recordingResetAt: string;
  hasVideoAccess: boolean;
}

export async function fetchUser(): Promise<UserData | null> {
  const response = await fetch("/api/auth/user", {
    credentials: "include",
  });

  if (response.status === 401) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`${response.status}: ${response.statusText}`);
  }

  return response.json();
}

export function useAuth() {
  const queryClient = useQueryClient();

  useEffect(() => {
    return subscribeToAuthSessionChanges(queryClient);
  }, [queryClient]);

  const { data: user, isLoading } = useQuery<UserData | null>({
    queryKey: ["/api/auth/user"],
    queryFn: fetchUser,
    retry: false,
    staleTime: 1000 * 60 * 5,
  });

  useEffect(() => {
    if (!user?.id || user.savedTimeZone) return;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone) return;

    apiRequest("PUT", "/api/account/time-zone", { timeZone, detected: true })
      .then(async response => {
        const result = await response.json() as { timeZone: string; resetAt: string };
        queryClient.setQueryData<UserData | null>(["/api/auth/user"], current => current ? {
          ...current,
          timeZone: result.timeZone,
          savedTimeZone: result.timeZone,
          recordingResetAt: result.resetAt,
        } : current);
        queryClient.setQueryData<SubscriptionData>(["/api/subscription"], current => current ? {
          ...current,
          timeZone: result.timeZone,
          recordingResetAt: result.resetAt,
          monthlyResetDate: result.resetAt,
        } : current);
        void queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      })
      .catch(error => {
        console.warn("Could not save account timezone; quota checks will use the last saved timezone:", error);
      });
  }, [queryClient, user?.id, user?.savedTimeZone]);

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/auth/logout");
    },
    onSuccess: () => {
      notifyOtherTabsOfAuthChange();
      queryClient.setQueryData(["/api/auth/user"], null);
      window.location.href = "/";
    },
  });

  const loginMutation = useMutation({
    mutationFn: async (data: { email: string; password: string; totpToken?: string }) => {
      const res = await apiRequest("POST", "/api/auth/login", data);
      return res.json();
    },
    onSuccess: (data) => {
      if (!data?.requiresTOTP) {
        notifyOtherTabsOfAuthChange();
        queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      }
    },
  });

  const registerMutation = useMutation({
    mutationFn: async (data: { email: string; password: string; firstName?: string; lastName?: string }) => {
      const res = await apiRequest("POST", "/api/auth/register", data);
      return res.json();
    },
    onSuccess: () => {
      notifyOtherTabsOfAuthChange();
      queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
    },
  });

  const isAuthenticated = !!user;
  const isPremium = user?.subscription?.status === "active";
  const hasVideoAccess = user?.hasVideoAccess ?? false;
  const isSuperAdmin = user?.role === "superAdmin";

  return {
    user,
    isLoading,
    isAuthenticated,
    isPremium,
    hasVideoAccess,
    isSuperAdmin,
    login: (mode?: "login" | "register") => { window.location.href = mode === "register" ? "/auth?mode=register" : "/auth"; },
    loginWithCredentials: loginMutation.mutateAsync,
    loginError: loginMutation.error,
    isLoggingIn: loginMutation.isPending,
    register: registerMutation.mutateAsync,
    registerError: registerMutation.error,
    isRegistering: registerMutation.isPending,
    logout: logoutMutation.mutate,
    isLoggingOut: logoutMutation.isPending,
  };
}

export interface SubscriptionData {
  id: number;
  userId: string;
  status: "free" | "active" | "cancelled" | "expired";
  billingCycle: "monthly" | "annual" | null;
  hasVideoAccess: boolean;
  monthlyRecordingCount: number;
  monthlyResetDate: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  price: number;
  videoPrice: number;
  freeLimit: number;
  recordingsRemaining: number | "unlimited";
  canRecord: boolean;
  timeZone: string;
  recordingResetAt: string;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return res.json();
}

export function useSubscription() {
  return useQuery<SubscriptionData>({
    queryKey: ["/api/subscription"],
    queryFn: () => fetchJson<SubscriptionData>("/api/subscription"),
  });
}
