import { useState, useRef, useEffect } from "react";
import { useParams, Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useSearchUsers } from "@/hooks/use-recordings";
import {
  useSpace, useSpaceMembers, useSpaceInvites, useSpaceRecordings,
  useAddSpaceMember, useRemoveSpaceMember, useUpdateSpaceMemberRole,
  useCreateSpaceInvite, useRevokeSpaceInvite, useUpdateSpace, useInviteByEmail,
} from "@/hooks/use-spaces";
import type { SpaceRecording, SpaceMemberWithUser } from "@/hooks/use-spaces";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { format } from "date-fns";
import {
  Users, Plus, Trash2, ChevronLeft, Crown, Eye, Mic, Clock, Link2,
  Copy, Check, Ban, Search, Settings, Play, Pause, MicOff, Send, Loader2, CheckCircle,
} from "lucide-react";

const ROLE_LABELS: Record<string, { label: string; color: string }> = {
  owner: { label: "Owner", color: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" },
  contributor: { label: "Contributor", color: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300" },
  viewer: { label: "Viewer", color: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
};

const ROLE_ICONS: Record<string, JSX.Element> = {
  owner: <Crown className="w-3 h-3" />,
  contributor: <Mic className="w-3 h-3" />,
  viewer: <Eye className="w-3 h-3" />,
};

function initials(first?: string | null, last?: string | null): string {
  return [(first || "").charAt(0), (last || "").charAt(0)].filter(Boolean).join("").toUpperCase() || "?";
}

function RecordingCard({ recording }: { recording: SpaceRecording }) {
  const [playing, setPlaying] = useState(false);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);

  const togglePlay = () => {
    const src = recording.audioUrl;
    if (!src) return;
    if (playing && audio) {
      audio.pause();
      setPlaying(false);
      return;
    }
    const a = new Audio(src);
    a.onended = () => setPlaying(false);
    a.play();
    setAudio(a);
    setPlaying(true);
  };

  const contributorName = recording.contributorName ||
    (recording.contributorInfo
      ? [recording.contributorInfo.firstName, recording.contributorInfo.lastName].filter(Boolean).join(" ") || "Anonymous"
      : "Anonymous");

  const displayTitle = recording.aiTitle || recording.title || "Untitled Recording";
  const date = recording.storyDate || recording.recordedAt;

  return (
    <Card data-testid={`card-space-recording-${recording.id}`} className="hover:shadow-md transition-shadow">
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          {recording.mediaType !== "video" && (
            <Button
              variant="outline"
              size="icon"
              className="shrink-0 h-10 w-10 rounded-full"
              onClick={togglePlay}
              data-testid={`button-play-space-recording-${recording.id}`}
              aria-label={playing ? "Pause Space recording" : "Play Space recording"}
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </Button>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <p className="font-medium text-sm truncate" data-testid={`text-space-recording-title-${recording.id}`}>
                {displayTitle}
              </p>
              {date && (
                <span className="text-xs text-muted-foreground shrink-0 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {format(new Date(date), "MMM d, yyyy")}
                </span>
              )}
            </div>
            {recording.aiSummary && (
              <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{recording.aiSummary}</p>
            )}
            <div className="flex items-center gap-1 mt-2">
              <Avatar className="h-5 w-5">
                {recording.contributorInfo?.profileImageUrl && (
                  <AvatarImage src={recording.contributorInfo.profileImageUrl} />
                )}
                <AvatarFallback className="text-[8px]">
                  {contributorName.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <span className="text-xs text-muted-foreground" data-testid={`text-contributor-${recording.id}`}>
                {contributorName}
              </span>
            </div>
            {recording.mediaType === "video" && recording.videoUrl && (
              <video
                src={recording.videoUrl}
                controls
                className="mt-3 w-full rounded-md bg-black"
                aria-label={`Video recording: ${displayTitle}`}
                data-testid={`video-space-recording-${recording.id}`}
              />
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

type RecordState = "idle" | "recording" | "recorded" | "submitting" | "done";

function RecordInSpaceDialog({ spaceId, onClose }: { spaceId: number; onClose: () => void }) {
  const [state, setState] = useState<RecordState>("idle");
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [title, setTitle] = useState("");
  const [duration, setDuration] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    };
  }, []);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        setAudioBlob(new Blob(chunksRef.current, { type: "audio/webm" }));
        setState("recorded");
        stream.getTracks().forEach(t => t.stop());
        if (timerRef.current) clearInterval(timerRef.current);
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setState("recording");
      setDuration(0);
      timerRef.current = setInterval(() => setDuration(d => d + 1), 1000);
    } catch {
      toast({ title: "Microphone access denied", description: "Please allow microphone access to record.", variant: "destructive" });
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
  };

  const handleSubmit = async () => {
    if (!audioBlob) return;
    setState("submitting");
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = (reader.result as string).split(",")[1];
          const res = await apiRequest("POST", "/api/recordings", {
            audioData: base64,
            title: title.trim() || undefined,
            spaceId,
          });
          if (!res.ok) {
            const err = await res.json();
            throw new Error(err.message || "Failed to submit recording");
          }
          await queryClient.invalidateQueries({ queryKey: ["/api/spaces", spaceId, "recordings"] });
          setState("done");
        } catch (error: any) {
          toast({ title: "Error", description: error.message, variant: "destructive" });
          setState("recorded");
        }
      };
      reader.readAsDataURL(audioBlob);
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
      setState("recorded");
    }
  };

  const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;

  return (
    <DialogContent className="max-w-sm">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Mic className="w-4 h-4" />
          Record a memory
        </DialogTitle>
      </DialogHeader>
      <div className="flex flex-col items-center gap-4 py-4">
        {state === "done" ? (
          <>
            <div className="w-16 h-16 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
              <CheckCircle className="w-8 h-8 text-green-600" />
            </div>
            <p className="text-sm text-center text-muted-foreground">
              Recording submitted! It will appear in the timeline once processed.
            </p>
            <div className="flex gap-2 w-full">
              <Button variant="outline" className="flex-1" onClick={() => { setAudioBlob(null); setTitle(""); setState("idle"); }} data-testid="button-record-another">
                Record another
              </Button>
              <Button className="flex-1" onClick={onClose} data-testid="button-done-recording">
                Done
              </Button>
            </div>
          </>
        ) : (
          <>
            {state === "idle" && (
              <Button size="lg" className="w-20 h-20 rounded-full" onClick={startRecording} data-testid="button-start-space-recording">
                <Mic className="w-8 h-8" />
              </Button>
            )}
            {state === "recording" && (
              <>
                <Button size="lg" variant="destructive" className="w-20 h-20 rounded-full animate-pulse" onClick={stopRecording} data-testid="button-stop-space-recording">
                  <MicOff className="w-8 h-8" />
                </Button>
                <p className="text-2xl font-mono font-bold text-destructive" data-testid="text-space-recording-timer">{fmt(duration)}</p>
              </>
            )}
            {(state === "recorded" || state === "submitting") && (
              <div className="w-20 h-20 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                <CheckCircle className="w-10 h-10 text-green-600" />
              </div>
            )}
            {(state === "recorded" || state === "submitting") && (
              <div className="w-full space-y-3">
                <Input
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Recording title (optional)…"
                  data-testid="input-space-recording-title"
                  disabled={state === "submitting"}
                />
                {state === "recorded" ? (
                  <div className="flex gap-2">
                    <Button variant="outline" className="flex-1" onClick={() => { setAudioBlob(null); setDuration(0); setState("idle"); }} data-testid="button-discard-space-recording">
                      Discard
                    </Button>
                    <Button className="flex-1" onClick={handleSubmit} data-testid="button-submit-space-recording">
                      <Send className="w-4 h-4 mr-1" />
                      Submit
                    </Button>
                  </div>
                ) : (
                  <Button disabled className="w-full" data-testid="button-submitting-space-recording">
                    <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                    Submitting…
                  </Button>
                )}
              </div>
            )}
            {state === "idle" && (
              <p className="text-xs text-muted-foreground text-center">Tap to start recording</p>
            )}
          </>
        )}
      </div>
    </DialogContent>
  );
}

function InviteLinkDialog({ spaceId, onClose }: { spaceId: number; onClose: () => void }) {
  const [role, setRole] = useState("contributor");
  const [daysValid, setDaysValid] = useState("7");
  const [email, setEmail] = useState("");
  const [guestName, setGuestName] = useState("");
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const createInvite = useCreateSpaceInvite(spaceId);
  const { toast } = useToast();

  const handleGenerate = async () => {
    try {
      const invite = await createInvite.mutateAsync({
        role,
        daysValid: parseInt(daysValid),
        email: email.trim() || undefined,
        guestName: guestName.trim() || undefined,
      });
      setGeneratedToken(invite.token);
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const inviteUrl = generatedToken
    ? `${window.location.origin}/spaces/join?token=${generatedToken}`
    : null;

  const handleCopy = async () => {
    if (!inviteUrl) return;
    await navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Link2 className="w-4 h-4" />
          Generate Magic Link
        </DialogTitle>
      </DialogHeader>
      <div className="space-y-4 pt-2">
        <div>
          <label className="text-sm font-medium mb-1 block">Invite by email (optional)</label>
          <Input
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="e.g. grandma@example.com"
            data-testid="input-invite-email"
          />
          <p className="text-xs text-muted-foreground mt-1">
            Associate this link with an email so you can track who it was sent to.
          </p>
        </div>
        <div>
          <label className="text-sm font-medium mb-1 block">Guest name (optional)</label>
          <Input
            value={guestName}
            onChange={e => setGuestName(e.target.value)}
            placeholder="e.g. Grandma Rose"
            data-testid="input-invite-guest-name"
          />
          <p className="text-xs text-muted-foreground mt-1">
            Pre-fill the contributor's name for guests recording without an account.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-sm font-medium mb-1 block">Role</label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger data-testid="select-invite-role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="contributor">Contributor</SelectItem>
                <SelectItem value="viewer">Viewer</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-sm font-medium mb-1 block">Valid for (days)</label>
            <Select value={daysValid} onValueChange={setDaysValid}>
              <SelectTrigger data-testid="select-invite-days">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1 day</SelectItem>
                <SelectItem value="7">7 days</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
                <SelectItem value="90">90 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {!generatedToken ? (
          <Button
            className="w-full"
            onClick={handleGenerate}
            disabled={createInvite.isPending}
            data-testid="button-generate-invite"
          >
            <Link2 className="w-4 h-4 mr-2" />
            {createInvite.isPending ? "Generating…" : "Generate Link"}
          </Button>
        ) : (
          <div className="space-y-2">
            <label className="text-sm font-medium block">Magic link</label>
            <div className="flex gap-2">
              <Input
                value={inviteUrl || ""}
                readOnly
                className="text-xs font-mono"
                data-testid="input-invite-link"
              />
              <Button
                variant="outline"
                size="icon"
                onClick={handleCopy}
                data-testid="button-copy-invite-link"
              >
                {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Share this link{email ? ` with ${email}` : ""}. Anyone with it can join as a <strong>{role}</strong> for <strong>{daysValid} days</strong>.
              Guests can record without creating an account.
            </p>
            <Button variant="outline" className="w-full" onClick={() => { setGeneratedToken(null); setEmail(""); setGuestName(""); }}>
              Generate another
            </Button>
          </div>
        )}
      </div>
    </DialogContent>
  );
}

export default function SpaceDetailPage() {
  const params = useParams<{ id: string }>();
  const spaceId = parseInt(params.id || "0");
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const { toast } = useToast();

  const { data: space, isLoading: spaceLoading } = useSpace(spaceId);
  const { data: members, isLoading: membersLoading } = useSpaceMembers(spaceId);
  const { data: invites, isLoading: invitesLoading } = useSpaceInvites(spaceId);
  const { data: recordings, isLoading: recordingsLoading } = useSpaceRecordings(spaceId);

  const removeSpaceMember = useRemoveSpaceMember(spaceId);
  const updateMemberRole = useUpdateSpaceMemberRole(spaceId);
  const revokeInvite = useRevokeSpaceInvite(spaceId);
  const updateSpace = useUpdateSpace();

  const [showInviteDialog, setShowInviteDialog] = useState(false);
  const [showRecordDialog, setShowRecordDialog] = useState(false);
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberSearchQuery, setMemberSearchQuery] = useState("");
  const [showEditName, setShowEditName] = useState(false);
  const [editName, setEditName] = useState("");
  const [showEmailInvite, setShowEmailInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteEmailRole, setInviteEmailRole] = useState<"contributor" | "viewer">("contributor");
  const [emailInviteResult, setEmailInviteResult] = useState<{ type: string; inviteUrl?: string; email?: string } | null>(null);

  const { data: searchResults, isLoading: searchLoading } = useSearchUsers(
    memberSearchQuery.length >= 2 ? memberSearchQuery : ""
  );

  const addSpaceMember = useAddSpaceMember(spaceId);
  const inviteByEmail = useInviteByEmail(spaceId);

  const isOwner = space?.role === "owner";
  const isContributor = space?.role === "contributor" || isOwner;

  if (spaceLoading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (!space) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-8 text-center">
        <p className="text-muted-foreground">Space not found or access denied.</p>
        <Link href="/spaces">
          <Button variant="outline" className="mt-4">Back to Spaces</Button>
        </Link>
      </div>
    );
  }

  const handleRemoveMember = async (memberId: string, name: string) => {
    const isSelf = memberId === user?.id;
    if (!confirm(isSelf ? "Leave this space?" : `Remove ${name} from this space?`)) return;
    try {
      await removeSpaceMember.mutateAsync(memberId);
      if (isSelf) navigate("/spaces");
      else toast({ title: "Member removed" });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const handleRoleChange = async (memberId: string, newRole: string) => {
    try {
      await updateMemberRole.mutateAsync({ memberId, role: newRole });
      toast({ title: "Role updated" });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const handleRevokeInvite = async (inviteId: number) => {
    if (!confirm("Revoke this invite link?")) return;
    try {
      await revokeInvite.mutateAsync(inviteId);
      toast({ title: "Invite revoked" });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const handleAddMember = async (userId: string) => {
    try {
      await addSpaceMember.mutateAsync({ userId, role: "contributor" });
      setMemberSearchQuery("");
      setShowAddMember(false);
      toast({ title: "Member added" });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const handleSaveSpaceName = async () => {
    if (!editName.trim()) return;
    try {
      await updateSpace.mutateAsync({ id: spaceId, name: editName.trim() });
      setShowEditName(false);
      toast({ title: "Space updated" });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const activeInvites = invites?.filter(i => !i.isRevoked && new Date(i.expiresAt) > new Date()) || [];
  const recs: SpaceRecording[] = recordings || [];

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <Link href="/spaces">
          <Button variant="ghost" size="icon" className="h-8 w-8" data-testid="button-back-spaces">
            <ChevronLeft className="w-4 h-4" />
          </Button>
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold" data-testid="text-space-title">{space.name}</h1>
            {isOwner && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => { setEditName(space.name); setShowEditName(true); }}
                data-testid="button-edit-space-name"
              >
                <Settings className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
          {space.description && (
            <p className="text-sm text-muted-foreground">{space.description}</p>
          )}
        </div>
        <Badge className={ROLE_LABELS[space.role]?.color || ""} data-testid="badge-my-role">
          {ROLE_ICONS[space.role]}
          <span className="ml-1">{ROLE_LABELS[space.role]?.label || space.role}</span>
        </Badge>
      </div>

      <Tabs defaultValue="timeline">
        <TabsList className="mb-4" data-testid="tabs-space">
          <TabsTrigger value="timeline" data-testid="tab-timeline">
            Timeline {recs.length > 0 && <span className="ml-1 text-xs opacity-70">({recs.length})</span>}
          </TabsTrigger>
          <TabsTrigger value="members" data-testid="tab-members">
            Members {members && <span className="ml-1 text-xs opacity-70">({members.length})</span>}
          </TabsTrigger>
          {isOwner && (
            <TabsTrigger value="invites" data-testid="tab-invites">
              Invites {activeInvites.length > 0 && <span className="ml-1 text-xs opacity-70">({activeInvites.length})</span>}
            </TabsTrigger>
          )}
        </TabsList>

        {/* Timeline Tab */}
        <TabsContent value="timeline">
          {isContributor && (
            <div className="flex justify-end mb-3">
              <Button size="sm" onClick={() => setShowRecordDialog(true)} data-testid="button-record-in-space">
                <Mic className="w-4 h-4 mr-1" />
                Record a memory
              </Button>
            </div>
          )}
          {recordingsLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map(i => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
            </div>
          ) : recs.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                <Mic className="w-10 h-10 text-muted-foreground mb-3" />
                <h3 className="font-medium mb-1">No recordings yet</h3>
                <p className="text-sm text-muted-foreground">
                  {isContributor
                    ? "Tap \"Record a memory\" above to contribute, or invite guests with a magic link."
                    : "No one has added a recording to this space yet."}
                </p>
                {isOwner && (
                  <Button
                    className="mt-4"
                    variant="outline"
                    onClick={() => setShowInviteDialog(true)}
                    data-testid="button-invite-from-timeline"
                  >
                    <Link2 className="w-4 h-4 mr-2" />
                    Invite contributors
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {recs.map((r) => <RecordingCard key={r.id} recording={r} />)}
            </div>
          )}
        </TabsContent>

        {/* Members Tab */}
        <TabsContent value="members">
          <div className="space-y-3">
            {isOwner && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => { setShowEmailInvite(v => !v); setEmailInviteResult(null); }} data-testid="button-invite-by-email">
                    <Send className="w-4 h-4 mr-1" />
                    Invite by email
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setShowAddMember(true)} data-testid="button-add-member">
                    <Plus className="w-4 h-4 mr-1" />
                    Add member
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setShowInviteDialog(true)} data-testid="button-generate-link">
                    <Link2 className="w-4 h-4 mr-1" />
                    Magic link
                  </Button>
                </div>
                {showEmailInvite && (
                  <Card className="border-dashed">
                    <CardContent className="p-3 space-y-2">
                      {emailInviteResult ? (
                        <div className="space-y-2">
                          {emailInviteResult.type === "added" ? (
                            <div className="flex items-center gap-2 text-sm text-green-600 dark:text-green-400">
                              <CheckCircle className="w-4 h-4" />
                              <span>{emailInviteResult.email} was added as a member.</span>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 text-sm text-blue-600 dark:text-blue-400">
                                <Link2 className="w-4 h-4" />
                                <span>No account found — invite link created for {emailInviteResult.email}.</span>
                              </div>
                              {emailInviteResult.inviteUrl && (
                                <div className="flex gap-2">
                                  <Input value={emailInviteResult.inviteUrl} readOnly className="text-xs font-mono" data-testid="input-email-invite-link" />
                                  <Button variant="outline" size="icon" onClick={async () => { await navigator.clipboard.writeText(emailInviteResult.inviteUrl!); toast({ title: "Copied!" }); }} data-testid="button-copy-email-invite-link">
                                    <Copy className="w-4 h-4" />
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}
                          <Button variant="ghost" size="sm" onClick={() => { setEmailInviteResult(null); setInviteEmail(""); }}>
                            Invite another
                          </Button>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <Input
                            type="email"
                            placeholder="email@example.com"
                            value={inviteEmail}
                            onChange={e => setInviteEmail(e.target.value)}
                            className="flex-1"
                            data-testid="input-email-invite"
                          />
                          <Select value={inviteEmailRole} onValueChange={v => setInviteEmailRole(v as "contributor" | "viewer")}>
                            <SelectTrigger className="w-32" data-testid="select-email-invite-role">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="contributor">Contributor</SelectItem>
                              <SelectItem value="viewer">Viewer</SelectItem>
                            </SelectContent>
                          </Select>
                          <Button
                            size="sm"
                            disabled={!inviteEmail.trim() || inviteByEmail.isPending}
                            data-testid="button-send-email-invite"
                            onClick={async () => {
                              try {
                                const result = await inviteByEmail.mutateAsync({ email: inviteEmail.trim(), role: inviteEmailRole });
                                setEmailInviteResult({ type: result.type, inviteUrl: result.type === "invited" ? result.inviteUrl : undefined, email: inviteEmail.trim() });
                              } catch (err: any) {
                                toast({ title: "Error", description: err.message, variant: "destructive" });
                              }
                            }}
                          >
                            {inviteByEmail.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send"}
                          </Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}
              </div>
            )}
            {membersLoading ? (
              <div className="space-y-2">
                {[1, 2].map(i => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}
              </div>
            ) : (
              members?.map(member => {
                const memberUser = member.user;
                const displayName = memberUser
                  ? [memberUser.firstName, memberUser.lastName].filter(Boolean).join(" ") || memberUser.email || "Unknown"
                  : member.userId;
                const isSelf = member.userId === user?.id;
                const isThisOwner = member.role === "owner";

                return (
                  <Card key={member.id} data-testid={`card-member-${member.userId}`}>
                    <CardContent className="p-3">
                      <div className="flex items-center gap-3">
                        <Avatar className="h-9 w-9">
                          {memberUser?.profileImageUrl && <AvatarImage src={memberUser.profileImageUrl} />}
                          <AvatarFallback className="text-xs">
                            {initials(memberUser?.firstName, memberUser?.lastName)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate" data-testid={`text-member-name-${member.userId}`}>
                            {displayName} {isSelf && <span className="text-muted-foreground font-normal">(you)</span>}
                          </p>
                          {memberUser?.email && (
                            <p className="text-xs text-muted-foreground truncate">{memberUser.email}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {isOwner && !isSelf ? (
                            <Select
                              value={member.role}
                              onValueChange={val => handleRoleChange(member.userId, val)}
                            >
                              <SelectTrigger className="h-7 text-xs w-32" data-testid={`select-role-${member.userId}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="owner">Owner</SelectItem>
                                <SelectItem value="contributor">Contributor</SelectItem>
                                <SelectItem value="viewer">Viewer</SelectItem>
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${ROLE_LABELS[member.role]?.color || ""}`}>
                              {ROLE_ICONS[member.role]}
                              {ROLE_LABELS[member.role]?.label || member.role}
                            </span>
                          )}
                          {(isOwner || isSelf) && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive hover:text-destructive"
                              onClick={() => handleRemoveMember(member.userId, displayName)}
                              data-testid={`button-remove-member-${member.userId}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </TabsContent>

        {/* Invites Tab (owner only) */}
        {isOwner && (
          <TabsContent value="invites">
            <div className="space-y-3">
              <div className="flex justify-end mb-2">
                <Button variant="outline" size="sm" onClick={() => setShowInviteDialog(true)} data-testid="button-new-invite">
                  <Plus className="w-4 h-4 mr-1" />
                  New invite link
                </Button>
              </div>
              {invitesLoading ? (
                <div className="space-y-2">
                  {[1, 2].map(i => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}
                </div>
              ) : !invites?.length ? (
                <p className="text-sm text-muted-foreground text-center py-8">No invite links generated yet.</p>
              ) : (
                invites.map(invite => {
                  const expired = new Date(invite.expiresAt) < new Date();
                  const status = invite.isRevoked ? "revoked" : expired ? "expired" : "active";

                  return (
                    <Card key={invite.id} data-testid={`card-invite-${invite.id}`}>
                      <CardContent className="p-3">
                        <div className="flex items-start gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${
                                status === "active" ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                                : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                              }`} data-testid={`badge-invite-status-${invite.id}`}>
                                {status}
                              </span>
                              <span className={`text-xs px-1.5 py-0.5 rounded ${ROLE_LABELS[invite.role]?.color || ""}`}>
                                {ROLE_LABELS[invite.role]?.label || invite.role}
                              </span>
                              {invite.guestName && (
                                <span className="text-xs text-muted-foreground">for: {invite.guestName}</span>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground">
                              Expires: {format(new Date(invite.expiresAt), "MMM d, yyyy")}
                              {invite.usedAt && ` · Used ${format(new Date(invite.usedAt), "MMM d")}`}
                            </p>
                            {status === "active" && (
                              <div className="flex items-center gap-1 mt-1">
                                <code className="text-xs font-mono text-muted-foreground truncate max-w-xs">
                                  {window.location.origin}/spaces/join?token={invite.token.substring(0, 12)}…
                                </code>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6"
                                  onClick={async () => {
                                    await navigator.clipboard.writeText(`${window.location.origin}/spaces/join?token=${invite.token}`);
                                    toast({ title: "Link copied" });
                                  }}
                                  data-testid={`button-copy-invite-${invite.id}`}
                                >
                                  <Copy className="w-3 h-3" />
                                </Button>
                              </div>
                            )}
                          </div>
                          {status === "active" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive hover:text-destructive shrink-0"
                              onClick={() => handleRevokeInvite(invite.id)}
                              data-testid={`button-revoke-invite-${invite.id}`}
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </div>
          </TabsContent>
        )}
      </Tabs>

      {/* Add Member Dialog */}
      <Dialog open={showAddMember} onOpenChange={setShowAddMember}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add member</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Enter exact email address…"
                value={memberSearchQuery}
                onChange={e => setMemberSearchQuery(e.target.value)}
                data-testid="input-member-search"
              />
            </div>
            {memberSearchQuery.length >= 2 && (
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {searchLoading ? (
                  <p className="text-sm text-muted-foreground text-center py-4">Searching…</p>
                ) : !searchResults?.length ? (
                  <p className="text-sm text-muted-foreground text-center py-4">No users found</p>
                ) : (
                  searchResults.map((u) => {
                    const name = [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;
                    const alreadyMember = members?.some(m => m.userId === u.id);
                    return (
                      <div
                        key={u.id}
                        className="flex items-center gap-2 p-2 rounded hover:bg-muted cursor-pointer"
                        onClick={() => !alreadyMember && handleAddMember(u.id)}
                        data-testid={`row-user-search-${u.id}`}
                      >
                        <Avatar className="h-7 w-7">
                          {u.profileImageUrl && <AvatarImage src={u.profileImageUrl} />}
                          <AvatarFallback className="text-xs">{initials(u.firstName, u.lastName)}</AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{name}</p>
                          {u.email && <p className="text-xs text-muted-foreground truncate">{u.email}</p>}
                        </div>
                        {alreadyMember ? (
                          <span className="text-xs text-muted-foreground">Already a member</span>
                        ) : (
                          <Button size="sm" variant="outline" className="h-6 text-xs" data-testid={`button-add-user-${u.id}`}>
                            Add
                          </Button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Space Name Dialog */}
      <Dialog open={showEditName} onOpenChange={setShowEditName}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Space</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <Input
              value={editName}
              onChange={e => setEditName(e.target.value)}
              placeholder="Space name"
              data-testid="input-edit-space-name"
              onKeyDown={e => e.key === "Enter" && handleSaveSpaceName()}
            />
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setShowEditName(false)}>Cancel</Button>
              <Button onClick={handleSaveSpaceName} disabled={!editName.trim() || updateSpace.isPending} data-testid="button-save-space-name">
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Record in Space Dialog */}
      <Dialog open={showRecordDialog} onOpenChange={setShowRecordDialog}>
        <RecordInSpaceDialog spaceId={spaceId} onClose={() => setShowRecordDialog(false)} />
      </Dialog>

      {/* Invite Link Dialog */}
      <Dialog open={showInviteDialog} onOpenChange={setShowInviteDialog}>
        <InviteLinkDialog spaceId={spaceId} onClose={() => setShowInviteDialog(false)} />
      </Dialog>
    </div>
  );
}
