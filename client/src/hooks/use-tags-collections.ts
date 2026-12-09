import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { Tag, Collection } from "@shared/schema";

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return res.json();
}

export type CollectionWithCount = Collection & { recordingCount: number };

// Tags
export function useTags() {
  return useQuery<Tag[]>({
    queryKey: ["/api/tags"],
    queryFn: () => fetchJson("/api/tags"),
  });
}

export function useCreateTag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string; color?: string }) => {
      const res = await apiRequest("POST", "/api/tags", data);
      return res.json() as Promise<Tag>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tags"] });
    },
  });
}

export function useUpdateTag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id: number; name?: string; color?: string }) => {
      const res = await apiRequest("PATCH", `/api/tags/${id}`, data);
      return res.json() as Promise<Tag>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tags"] });
    },
  });
}

export function useDeleteTag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/tags/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tags"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
    },
  });
}

export function useRecordingTags(recordingId: number) {
  return useQuery<Tag[]>({
    queryKey: ["/api/recordings", recordingId, "tags"],
    queryFn: () => fetchJson(`/api/recordings/${recordingId}/tags`),
    enabled: !!recordingId,
  });
}

export function useSetRecordingTags() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ recordingId, tagIds }: { recordingId: number; tagIds: number[] }) => {
      const res = await apiRequest("PUT", `/api/recordings/${recordingId}/tags`, { tagIds });
      return res.json() as Promise<Tag[]>;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/recordings", variables.recordingId, "tags"] });
    },
  });
}

// Collections
export function useCollections() {
  return useQuery<CollectionWithCount[]>({
    queryKey: ["/api/collections"],
    queryFn: () => fetchJson("/api/collections"),
  });
}

export function useCreateCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string; description?: string }) => {
      const res = await apiRequest("POST", "/api/collections", data);
      return res.json() as Promise<CollectionWithCount>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/collections"] });
    },
  });
}

export function useUpdateCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id: number; name?: string; description?: string }) => {
      const res = await apiRequest("PATCH", `/api/collections/${id}`, data);
      return res.json() as Promise<CollectionWithCount>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/collections"] });
    },
  });
}

export function useDeleteCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/collections/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/collections"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
    },
  });
}

export function useAddRecordingToCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ collectionId, recordingId }: { collectionId: number; recordingId: number }) => {
      await apiRequest("POST", `/api/collections/${collectionId}/recordings/${recordingId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/collections"] });
    },
  });
}

export function useBulkTagRecordings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ recordingIds, tagIds }: { recordingIds: number[]; tagIds: number[] }) => {
      const res = await apiRequest("POST", "/api/recordings/bulk-tags", { recordingIds, tagIds });
      return res.json();
    },
    onSuccess: (_, variables) => {
      for (const rid of variables.recordingIds) {
        queryClient.invalidateQueries({ queryKey: ["/api/recordings", rid, "tags"] });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
    },
  });
}

export function useBulkAddRecordingsToCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ collectionId, recordingIds }: { collectionId: number; recordingIds: number[] }) => {
      const res = await apiRequest("POST", `/api/collections/${collectionId}/recordings/bulk`, { recordingIds });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/collections"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
    },
  });
}

export function useRemoveRecordingFromCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ collectionId, recordingId }: { collectionId: number; recordingId: number }) => {
      await apiRequest("DELETE", `/api/collections/${collectionId}/recordings/${recordingId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/collections"] });
    },
  });
}
