import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { Space, SpaceMember, SpaceInvite, Recording } from "@shared/schema";

export type SpaceMemberRole = "owner" | "contributor" | "viewer";
export type InviteRole = "contributor" | "viewer";

export type SpaceRecording = Recording & {
  contributorInfo?: { firstName: string | null; lastName: string | null; profileImageUrl: string | null } | null;
};

export type InviteInfo = {
  spaceId: number;
  spaceName: string;
  role: InviteRole;
  guestName?: string;
  token: string;
};

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return res.json();
}

export type SpaceWithRole = Space & { role: string };

export function useSpaces() {
  return useQuery<SpaceWithRole[]>({
    queryKey: ["/api/spaces"],
    queryFn: () => fetchJson("/api/spaces"),
  });
}

export function useSpace(id: number) {
  return useQuery<SpaceWithRole>({
    queryKey: ["/api/spaces", id],
    queryFn: () => fetchJson(`/api/spaces/${id}`),
    enabled: !!id,
  });
}

export function useCreateSpace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string; description?: string }) => {
      const res = await apiRequest("POST", "/api/spaces", data);
      return res.json() as Promise<SpaceWithRole>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces"] });
    },
  });
}

export function useUpdateSpace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id: number; name?: string; description?: string }) => {
      const res = await apiRequest("PATCH", `/api/spaces/${id}`, data);
      return res.json() as Promise<Space>;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces"] });
      queryClient.invalidateQueries({ queryKey: ["/api/spaces", vars.id] });
    },
  });
}

export function useDeleteSpace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/spaces/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces"] });
    },
  });
}

export type SpaceMemberWithUser = SpaceMember & {
  user?: { firstName: string | null; lastName: string | null; email: string | null; profileImageUrl: string | null };
};

export function useSpaceMembers(spaceId: number) {
  return useQuery<SpaceMemberWithUser[]>({
    queryKey: ["/api/spaces", spaceId, "members"],
    queryFn: () => fetchJson(`/api/spaces/${spaceId}/members`),
    enabled: !!spaceId,
  });
}

export function useAddSpaceMember(spaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { userId: string; role?: string }) => {
      const res = await apiRequest("POST", `/api/spaces/${spaceId}/members`, data);
      return res.json() as Promise<SpaceMember>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces", spaceId, "members"] });
    },
  });
}

export function useUpdateSpaceMemberRole(spaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ memberId, role }: { memberId: string; role: string }) => {
      await apiRequest("PATCH", `/api/spaces/${spaceId}/members/${memberId}`, { role });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces", spaceId, "members"] });
    },
  });
}

export function useRemoveSpaceMember(spaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (memberId: string) => {
      await apiRequest("DELETE", `/api/spaces/${spaceId}/members/${memberId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces", spaceId, "members"] });
    },
  });
}

export function useSpaceInvites(spaceId: number) {
  return useQuery<SpaceInvite[]>({
    queryKey: ["/api/spaces", spaceId, "invites"],
    queryFn: () => fetchJson(`/api/spaces/${spaceId}/invites`),
    enabled: !!spaceId,
  });
}

export function useInviteByEmail(spaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { email: string; role: SpaceMemberRole }) => {
      const res = await apiRequest("POST", `/api/spaces/${spaceId}/invite-by-email`, data);
      return res.json() as Promise<
        | { type: "added"; member: SpaceMember }
        | { type: "invited"; invite: SpaceInvite; inviteUrl: string }
      >;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces", spaceId, "members"] });
      queryClient.invalidateQueries({ queryKey: ["/api/spaces", spaceId, "invites"] });
    },
  });
}

export function useCreateSpaceInvite(spaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { role?: string; daysValid?: number; email?: string; guestName?: string }) => {
      const res = await apiRequest("POST", `/api/spaces/${spaceId}/invites`, data);
      return res.json() as Promise<SpaceInvite>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces", spaceId, "invites"] });
    },
  });
}

export function useRevokeSpaceInvite(spaceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (inviteId: number) => {
      await apiRequest("DELETE", `/api/spaces/${spaceId}/invites/${inviteId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces", spaceId, "invites"] });
    },
  });
}

export type RecentSpaceActivityItem = SpaceRecording & { spaceName: string | null };

export function useRecentSpaceActivity(limit = 5) {
  return useQuery<RecentSpaceActivityItem[]>({
    queryKey: ["/api/spaces/recent-activity", limit],
    queryFn: () => fetchJson(`/api/spaces/recent-activity?limit=${limit}`),
  });
}

export function useSpaceRecordings(spaceId: number) {
  return useQuery<SpaceRecording[]>({
    queryKey: ["/api/spaces", spaceId, "recordings"],
    queryFn: () => fetchJson(`/api/spaces/${spaceId}/recordings`),
    enabled: !!spaceId,
  });
}

export function useJoinSpace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (token: string) => {
      const res = await apiRequest("POST", `/api/invite/${token}/join`, {});
      return res.json() as Promise<{ spaceId: number; role: InviteRole }>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/spaces"] });
    },
  });
}

export function useInviteInfo(token: string) {
  return useQuery<InviteInfo>({
    queryKey: ["/api/invite", token],
    queryFn: () => fetchJson<InviteInfo>(`/api/invite/${token}`),
    enabled: !!token,
    retry: false,
  });
}
