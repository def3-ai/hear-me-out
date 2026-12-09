import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { Recording, Comment, Share } from "@shared/schema";

export interface RecordingUsage {
  used: number;
  limit: number;
  remaining: number | "unlimited";
  canRecord: boolean;
  isPremium: boolean;
  timeZone: string;
  resetAt: string;
  quotaOwner: "account" | "space";
  canUpgrade: boolean;
}

export interface RecordingCreationError extends Error {
  code?: string;
  resetAt?: string;
  upgradeUrl?: string | null;
}

interface RecordingCreateResult {
  id?: number;
  storageWarning?: boolean;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return res.json();
}

async function createRecordingRequest<T>(url: string, data: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.message || `${response.status}: ${response.statusText}`) as RecordingCreationError;
    error.code = result.code;
    error.resetAt = result.resetAt;
    error.upgradeUrl = result.upgradeUrl;
    throw error;
  }
  return result as T;
}

export interface RecordingsPage {
  my: Recording[];
  shared: Recording[];
  nextCursor: string | null;
}

export function useRecordings(url?: string) {
  const effectiveUrl = url || "/api/recordings";
  return useQuery<RecordingsPage>({
    queryKey: ["/api/recordings", effectiveUrl],
    queryFn: () => fetchJson(effectiveUrl),
  });
}

export function useInfiniteRecordings(baseUrl?: string) {
  const base = baseUrl || "/api/recordings";
  return useInfiniteQuery<RecordingsPage>({
    queryKey: ["/api/recordings/infinite", base],
    queryFn: ({ pageParam }) => {
      const url = pageParam
        ? `${base}${base.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(pageParam as string)}`
        : base;
      return fetchJson(url);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? null,
  });
}

export function useRecording(id: number) {
  return useQuery<Recording>({
    queryKey: ["/api/recordings", id],
    queryFn: () => fetchJson(`/api/recordings/${id}`),
    enabled: !!id,
  });
}

export function useCreateRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      audioData: string;
      title?: string;
      storyDate?: string;
      spaceId?: number;
      clientUploadKey?: string;
    }) => {
      return createRecordingRequest<RecordingCreateResult>("/api/recordings", data);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recording-usage"] });
      if (variables.spaceId) {
        queryClient.invalidateQueries({ queryKey: ["/api/spaces", variables.spaceId, "recordings"] });
      }
    },
  });
}

export function useRecordingUsage(spaceId?: number) {
  const query = spaceId === undefined ? "" : `?spaceId=${encodeURIComponent(spaceId)}`;
  return useQuery<RecordingUsage>({
    queryKey: ["/api/recording-usage", spaceId ?? "personal"],
    queryFn: () => fetchJson(`/api/recording-usage${query}`),
  });
}

export function useCreateVideoRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      videoData: string;
      videoContentType?: string;
      title?: string;
      storyDate?: string;
      spaceId?: number;
      clientUploadKey?: string;
    }) => {
      return createRecordingRequest<RecordingCreateResult>("/api/recordings/video", data);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recording-usage"] });
      if (variables.spaceId) {
        queryClient.invalidateQueries({ queryKey: ["/api/spaces", variables.spaceId, "recordings"] });
      }
    },
  });
}

export function useUpdateRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id: number; title?: string; storyDate?: string; transcription?: string; visibility?: string; aiTitle?: string; aiSummary?: string; speakerMap?: string; transcriptEdited?: string | null }) => {
      const res = await apiRequest("PATCH", `/api/recordings/${id}`, data);
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recordings", variables.id] });
    },
  });
}

export function useReanalyzeRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", `/api/recordings/${id}/enrich`);
      return res.json() as Promise<Recording>;
    },
    onSuccess: (updated, id) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recordings", id] });
    },
  });
}

export function useDeleteRecording() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/recordings/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
    },
  });
}

export function useComments(recordingId: number) {
  return useQuery<(Comment & { author?: { firstName: string | null; lastName: string | null; profileImageUrl: string | null } })[]>({
    queryKey: ["/api/recordings", recordingId, "comments"],
    queryFn: () => fetchJson(`/api/recordings/${recordingId}/comments`),
    enabled: !!recordingId,
  });
}

export function useCreateComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ recordingId, content }: { recordingId: number; content: string }) => {
      const res = await apiRequest("POST", `/api/recordings/${recordingId}/comments`, { content });
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings", variables.recordingId, "comments"] });
    },
  });
}

export function useShares(recordingId: number) {
  return useQuery<(Share & { sharedWith?: { id: string; firstName: string | null; lastName: string | null; profileImageUrl: string | null } })[]>({
    queryKey: ["/api/recordings", recordingId, "shares"],
    queryFn: () => fetchJson(`/api/recordings/${recordingId}/shares`),
    enabled: !!recordingId,
  });
}

export function useCreateShare() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ recordingId, sharedWithUserId }: { recordingId: number; sharedWithUserId: string }) => {
      const res = await apiRequest("POST", `/api/recordings/${recordingId}/shares`, { sharedWithUserId });
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings", variables.recordingId, "shares"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
    },
  });
}

export function useDeleteShare() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ shareId, recordingId }: { shareId: number; recordingId: number }) => {
      await apiRequest("DELETE", `/api/shares/${shareId}`);
      return recordingId;
    },
    onSuccess: (recordingId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings", recordingId, "shares"] });
    },
  });
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function useSearchUsers(query: string) {
  return useQuery<{ id: string; firstName: string | null; lastName: string | null; email: string | null; profileImageUrl: string | null }[]>({
    queryKey: ["/api/users/search", query],
    queryFn: () => fetchJson(`/api/users/search?q=${encodeURIComponent(query)}`),
    // Only fire when the input is a syntactically valid email address.
    // This prevents prefix/substring enumeration attempts from the UI,
    // avoids wasted round-trips while the user is still typing, and
    // keeps client behaviour consistent with the server's exact-email
    // enforcement in storage.searchUsers().
    enabled: EMAIL_REGEX.test(query.trim()),
  });
}

export function useUpdateWaveform() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, waveformData }: { id: number; waveformData: number[] }) => {
      const res = await apiRequest("PATCH", `/api/recordings/${id}/waveform`, { waveformData });
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
    },
  });
}
