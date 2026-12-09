import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, ChevronDown, Clock3, FileAudio2, HeartHandshake, Loader2, LockKeyhole, Mic, Pause, Play, ShieldCheck, Trash2, UserRoundPlus, Volume2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { audioBlobToBase64, getApiErrorMessage, useAudioCapture } from "@/components/legacy-voice/audio-capture";

type VoiceRecording = {
  id: number;
  title: string;
  mediaType: "audio" | "video";
  durationSeconds: number;
  hasAudio: boolean;
  transcript: string;
  transcriptSha256: string;
  transcriptApproved: boolean;
  selected: boolean;
  storyDate: string | null;
};

type LegacyVoiceData = {
  profile: { id: number; status: string; providerStatus: string };
  displayName: string;
  consentStatement: string;
  consent: { statementText: string; statementVersion: string; consentedAt: string } | null;
  speakerSubscription: { status: string; active: boolean; currentPeriodEnd: string | null } | null;
  providerConfigured: boolean;
  stripeReady: boolean;
  collections: Array<{ id: number; name: string; recordingIds: number[] }>;
  recordings: VoiceRecording[];
  contacts: Array<{ id: number; email: string; status: string; createdAt: string }>;
  selectedAudioSeconds: number;
  audioTargetSeconds: number;
  audioProgress: number;
  usageRateCentsPerMinute: number | null;
  monthlyPriceCents: number;
};

type VoiceChallenge = {
  challengeDataUrl: string;
  issuedAt: string;
  timeLimitSeconds: number;
  instruction: string;
};

function formatDuration(seconds: number): string {
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours} hr ${minutes} min` : `${totalMinutes} min`;
}

function formatMoney(cents: number): string {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(cents / 100);
}

async function postJson<T>(url: string, method: string, data?: unknown): Promise<T> {
  const response = await apiRequest(method, url, data);
  return response.json();
}

function SectionEyebrow({ children }: { children: React.ReactNode }) {
  return <p className="text-xs uppercase tracking-[0.18em] font-semibold text-[#7a693f]">{children}</p>;
}

function VoiceVerification({ onCompleted }: { onCompleted: () => void }) {
  const { toast } = useToast();
  const capture = useAudioCapture();
  const [challenge, setChallenge] = useState<VoiceChallenge | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  useEffect(() => {
    if (!challenge) return;
    const expiresAt = Date.parse(challenge.issuedAt) + challenge.timeLimitSeconds * 1000;
    const update = () => setSecondsLeft(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [challenge]);

  async function requestChallenge() {
    setIsLoading(true);
    capture.reset();
    try {
      const response = await fetch("/api/legacy-voice/captcha", { credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not load verification phrase");
      setChallenge(data);
    } catch (error) {
      toast({ title: "Voice check unavailable", description: getApiErrorMessage(error), variant: "destructive" });
    } finally {
      setIsLoading(false);
    }
  }

  async function submitRecording() {
    if (!capture.audioBlob || !challenge || secondsLeft <= 0) return;
    setIsVerifying(true);
    try {
      await postJson("/api/legacy-voice/captcha", "POST", {
        audioBase64: await audioBlobToBase64(capture.audioBlob),
        contentType: capture.audioBlob.type || "audio/webm",
      });
      toast({ title: "Voice confirmed", description: "Training has started. You can close this panel and check back shortly." });
      setChallenge(null);
      capture.reset();
      onCompleted();
    } catch (error) {
      toast({ title: "Voice check did not pass", description: getApiErrorMessage(error), variant: "destructive" });
    } finally {
      setIsVerifying(false);
    }
  }

  return (
    <Card className="border-[#d9c9a8] bg-[#fffdf8]">
      <CardHeader>
        <SectionEyebrow>Step 4 · Live voice check</SectionEyebrow>
        <CardTitle className="font-serif text-2xl">Confirm it’s your voice</CardTitle>
        <CardDescription>
          The voice provider gives you a short phrase. Read it aloud within two minutes; it compares this live sample with the recordings you selected.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!challenge ? (
          <Button onClick={requestChallenge} disabled={isLoading} className="bg-[#17304d] text-[#f5cb45] hover:bg-[#244363]">
            {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}
            Request a verification phrase
          </Button>
        ) : (
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 rounded-md border border-[#d9c9a8] bg-white p-3">
              <img src={challenge.challengeDataUrl} alt="Voice provider verification phrase" className="max-h-36 max-w-full" />
            </div>
            <p className="text-sm text-muted-foreground">{challenge.instruction}</p>
            <div className={`flex items-center gap-2 text-sm font-semibold ${secondsLeft <= 15 ? "text-red-700" : "text-[#17304d]"}`} aria-live="polite">
              <Clock3 className="h-4 w-4" />
              {secondsLeft > 0 ? `${secondsLeft} seconds remaining` : "Phrase expired"}
            </div>
            {capture.error && <p role="alert" className="text-sm text-red-700">{capture.error}</p>}
            <div className="flex flex-wrap gap-2">
              {!capture.isRecording ? (
                <Button onClick={capture.start} disabled={secondsLeft <= 0} variant="outline">
                  <Mic className="mr-2 h-4 w-4" /> Record phrase
                </Button>
              ) : (
                <Button onClick={capture.stop} variant="destructive">Stop recording</Button>
              )}
              {capture.audioBlob && !capture.isRecording && (
                <Button onClick={submitRecording} disabled={isVerifying || secondsLeft <= 0}>
                  {isVerifying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                  Submit voice check
                </Button>
              )}
              <Button variant="ghost" onClick={() => { setChallenge(null); capture.reset(); }}>Cancel</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function LegacyVoicePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const capture = useAudioCapture();
  const [contactEmail, setContactEmail] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [reviewedIds, setReviewedIds] = useState<number[]>([]);
  const [savingConsent, setSavingConsent] = useState(false);

  const { data, isLoading, refetch } = useQuery<LegacyVoiceData>({
    queryKey: ["/api/legacy-voice/me"],
  });
  const statusQuery = useQuery<{ status: string; providerStatus: string }>({
    queryKey: ["/api/legacy-voice/status"],
    enabled: data?.profile.providerStatus === "training",
    refetchInterval: data?.profile.providerStatus === "training" ? 5000 : false,
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    if (!data) return;
    const approvedIds = data.recordings.filter(recording => recording.selected && recording.transcriptApproved).map(recording => recording.id);
    setSelectedIds(approvedIds);
    setReviewedIds(approvedIds);
  }, [data]);

  useEffect(() => {
    if (statusQuery.data?.providerStatus === "ready") {
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/me"] });
      toast({ title: "Legacy Voice training is ready", description: "Your voice can now be activated only after admin review of proof of death." });
    }
  }, [statusQuery.data?.providerStatus, queryClient, toast]);

  const consentStatement = data?.consentStatement ?? "";
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const reviewedSet = useMemo(() => new Set(reviewedIds), [reviewedIds]);

  const contactMutation = useMutation({
    mutationFn: (email: string) => postJson<{ invitationSent: boolean; message: string }>("/api/legacy-voice/contacts", "POST", { email }),
    onSuccess: result => {
      setContactEmail("");
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/me"] });
      toast({ title: result.invitationSent ? "Contact invited" : "Contact saved", description: result.message });
    },
    onError: error => toast({ title: "Could not add contact", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const selectionMutation = useMutation({
    mutationFn: (approvals: Array<{ recordingId: number; transcriptSha256: string }>) =>
      postJson("/api/legacy-voice/selections", "PUT", { approvals }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/me"] });
      toast({ title: "Recording scope saved", description: "Only these reviewed recordings can be used for Legacy Voice." });
    },
    onError: error => toast({ title: "Could not save recordings", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const trainingMutation = useMutation({
    mutationFn: () => postJson("/api/legacy-voice/training", "POST", {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/me"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/status"] });
      toast({ title: "Voice samples uploaded", description: "Complete the live voice check to begin training." });
    },
    onError: error => toast({ title: "Could not start setup", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const checkoutMutation = useMutation({
    mutationFn: (profileId: number) => postJson<{ url: string }>("/api/legacy-voice/checkout", "POST", { profileId, payerRole: "speaker" }),
    onSuccess: result => { window.location.assign(result.url); },
    onError: error => toast({ title: "Checkout unavailable", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const profileMutation = useMutation({
    mutationFn: (action: "pause" | "resume") => postJson(`/api/legacy-voice/profile`, "PATCH", { action }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/me"] });
      toast({ title: "Legacy Voice updated" });
    },
    onError: error => toast({ title: "Could not update Legacy Voice", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const removeContactMutation = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/legacy-voice/contacts/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/me"] });
      toast({ title: "Contact removed" });
    },
    onError: error => toast({ title: "Could not remove contact", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  async function saveConsent() {
    if (!capture.audioBlob || capture.isRecording || !consentStatement) return;
    setSavingConsent(true);
    try {
      await postJson("/api/legacy-voice/consent", "POST", {
        statementText: consentStatement,
        audioBase64: await audioBlobToBase64(capture.audioBlob),
        contentType: capture.audioBlob.type || "audio/webm",
      });
      capture.reset();
      await refetch();
      toast({ title: "Consent recorded", description: "Your spoken consent is saved as a permanent record." });
    } catch (error) {
      toast({ title: "Could not save consent", description: getApiErrorMessage(error), variant: "destructive" });
    } finally {
      setSavingConsent(false);
    }
  }

  function toggleSelected(id: number, checked: boolean) {
    setSelectedIds(current => checked ? [...new Set([...current, id])] : current.filter(value => value !== id));
    if (!checked) setReviewedIds(current => current.filter(value => value !== id));
  }

  function toggleReviewed(id: number, checked: boolean) {
    setReviewedIds(current => checked ? [...new Set([...current, id])] : current.filter(value => value !== id));
  }

  function toggleCollection(recordingIds: number[], checked: boolean) {
    const available = recordingIds.filter(id => data?.recordings.some(recording => recording.id === id && recording.hasAudio));
    setSelectedIds(current => checked ? [...new Set([...current, ...available])] : current.filter(id => !available.includes(id)));
    if (!checked) setReviewedIds(current => current.filter(id => !available.includes(id)));
  }

  function saveSelection() {
    const chosen = data?.recordings.filter(recording => selectedSet.has(recording.id)) ?? [];
    if (chosen.some(recording => !reviewedSet.has(recording.id))) {
      toast({ title: "Review each selected transcript", description: "Confirm the exact transcript before saving its recording.", variant: "destructive" });
      return;
    }
    selectionMutation.mutate(chosen.map(recording => ({
      recordingId: recording.id,
      transcriptSha256: recording.transcriptSha256,
    })));
  }

  async function permanentlyDelete() {
    const approved = window.confirm(
      "Permanently delete the Legacy Voice clone, selected training scope, contact access, and private conversations? Your original recordings will remain. The spoken consent record is retained as the permanent consent receipt.",
    );
    if (!approved) return;
    try {
      await apiRequest("DELETE", "/api/legacy-voice/profile");
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/me"] });
      toast({ title: "Legacy Voice deleted", description: "Your clone and training scope were removed; original recordings remain." });
    } catch (error) {
      toast({ title: "Could not delete Legacy Voice", description: getApiErrorMessage(error), variant: "destructive" });
    }
  }

  if (isLoading || !data) {
    return <div className="mx-auto max-w-5xl p-6"><Card className="h-48 animate-pulse bg-muted" /></div>;
  }

  const isLocked = data.profile.status === "memorial" || data.profile.status === "deleted";
  const paid = data.speakerSubscription?.active ?? false;
  const selectedNotReviewed = data.recordings.some(recording => selectedSet.has(recording.id) && !reviewedSet.has(recording.id));
  const hasReviewedSelection = selectedIds.length > 0 && !selectedNotReviewed;
  const savedIds = data.recordings.filter(recording => recording.selected && recording.transcriptApproved).map(recording => recording.id);
  const unsavedScope = savedIds.length !== selectedIds.length || savedIds.some(id => !selectedSet.has(id));

  return (
    <main className="min-h-screen bg-[#f5f0e5] text-[#182d45]">
      <div className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6 lg:py-12">
        <section className="relative overflow-hidden rounded-[28px] bg-[#17304d] px-6 py-8 text-white shadow-xl sm:px-10 sm:py-10">
          <div className="absolute -right-10 -top-16 h-56 w-56 rounded-full border border-white/10" />
          <div className="absolute -right-2 -top-8 h-40 w-40 rounded-full border border-[#f5cb45]/30" />
          <div className="relative max-w-3xl space-y-4">
            <SectionEyebrow><span className="text-[#f5cb45]">A private legacy, on your terms</span></SectionEyebrow>
            <h1 className="font-serif text-4xl leading-tight sm:text-5xl">Legacy Voice</h1>
            <p className="max-w-2xl text-base leading-7 text-white/80">
              Set up your own voice while you are here. After an administrator reviews proof of death, the people you choose can ask about your memories and hear only words you actually recorded.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Badge className="border border-white/20 bg-white/10 text-white hover:bg-white/10"><LockKeyhole className="mr-1 h-3 w-3" /> Invite-only access</Badge>
              <Badge className="border border-white/20 bg-white/10 text-white hover:bg-white/10"><Volume2 className="mr-1 h-3 w-3" /> Original clips linked</Badge>
              <Badge className="border border-[#f5cb45]/30 bg-[#f5cb45]/10 text-[#f5cb45] hover:bg-[#f5cb45]/10">AI voice, clearly labeled</Badge>
            </div>
          </div>
        </section>

        {(data.profile.status === "memorial" || data.profile.status === "deleted") ? (
          <Card className="border-[#d9c9a8] bg-[#fffdf8]">
            <CardContent className="flex items-start gap-3 p-6">
              <ShieldCheck className="mt-1 h-5 w-5 text-[#557652]" />
              <div>
                <h2 className="font-semibold">{data.profile.status === "memorial" ? "This account is a memorial" : "Legacy Voice has been deleted"}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {data.profile.status === "memorial"
                    ? "Training and changes are permanently locked. Named contacts may request access after administrator review."
                    : "The voice clone and training scope have been removed. The consent receipt remains on file."}
                </p>
              </div>
            </CardContent>
          </Card>
        ) : (
          <>
            {!paid && (
              <Card className="border-[#d9c9a8] bg-[#fffdf8]">
                <CardContent className="flex flex-col justify-between gap-5 p-6 sm:flex-row sm:items-center sm:p-8">
                  <div className="max-w-xl">
                    <SectionEyebrow>Separate add-on</SectionEyebrow>
                    <h2 className="mt-2 font-serif text-2xl">Keep setup under your control</h2>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      The speaker setup plan is {formatMoney(data.monthlyPriceCents)} per month. Legacy contacts subscribe separately after activation; generated voice minutes are billed at the administrator-set rate.
                    </p>
                  </div>
                  <Button
                    onClick={() => checkoutMutation.mutate(data.profile.id)}
                    disabled={!data.stripeReady || checkoutMutation.isPending}
                    className="shrink-0 bg-[#17304d] text-[#f5cb45] hover:bg-[#244363]"
                  >
                    {checkoutMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Subscribe to set up
                  </Button>
                </CardContent>
              </Card>
            )}

            {!data.stripeReady && (
              <div role="status" className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
                <p>Stripe is not connected yet, so Legacy Voice subscriptions are unavailable. Your saved setup remains safe while payments are being configured.</p>
              </div>
            )}
            {!data.providerConfigured && (
              <div className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
                <p>The voice provider is not connected yet. Your consent and recording choices can be prepared, but training stays disabled until its server secret is configured.</p>
              </div>
            )}

            <section className="grid gap-6 lg:grid-cols-[0.82fr_1.18fr]">
              <Card className="border-[#d9c9a8] bg-[#fffdf8]">
                <CardHeader>
                  <SectionEyebrow>Step 1 · Consent</SectionEyebrow>
                  <CardTitle className="font-serif text-2xl">Your voice, your decision</CardTitle>
                  <CardDescription>Only you can set up Legacy Voice for your account. Space guest recordings are never eligible.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="rounded-xl border border-[#e4d7bd] bg-[#f8f3e9] p-4 text-sm leading-6">
                    {consentStatement}
                  </div>
                  {data.consent && (
                    <p className="text-xs text-[#557652]" role="status">
                      Consent recorded {new Date(data.consent.consentedAt).toLocaleString()}. A permanent consent receipt is on file.
                    </p>
                  )}
                  {capture.error && <p className="text-sm text-red-700" role="alert">{capture.error}</p>}
                  <div className="flex flex-wrap gap-2">
                    {!capture.isRecording ? (
                      <Button variant="outline" onClick={capture.start}>
                        <Mic className="mr-2 h-4 w-4" /> Record spoken consent
                      </Button>
                    ) : (
                      <Button variant="destructive" onClick={capture.stop}>Stop recording</Button>
                    )}
                    {capture.audioBlob && !capture.isRecording && (
                      <Button onClick={saveConsent} disabled={savingConsent} className="bg-[#17304d] text-[#f5cb45] hover:bg-[#244363]">
                        {savingConsent && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Save permanent consent
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className="border-[#d9c9a8] bg-[#fffdf8]">
                <CardHeader>
                  <SectionEyebrow>Step 2 · People you choose</SectionEyebrow>
                  <CardTitle className="font-serif text-2xl">Name legacy contacts</CardTitle>
                  <CardDescription>Contacts must accept their email invitation. They cannot activate the voice without administrator approval.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <form
                    className="flex flex-col gap-2 sm:flex-row"
                    onSubmit={event => { event.preventDefault(); contactMutation.mutate(contactEmail); }}
                  >
                    <div className="flex-1">
                      <Label htmlFor="legacy-contact-email" className="sr-only">Contact email</Label>
                      <Input id="legacy-contact-email" type="email" value={contactEmail} onChange={event => setContactEmail(event.target.value)} placeholder="name@example.com" required maxLength={254} />
                    </div>
                    <Button type="submit" disabled={contactMutation.isPending || !contactEmail.trim()} variant="outline">
                      {contactMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UserRoundPlus className="mr-2 h-4 w-4" />}
                      Invite contact
                    </Button>
                  </form>
                  {data.contacts.length === 0 ? (
                    <p className="rounded-lg bg-[#f8f3e9] p-4 text-sm text-muted-foreground">Add at least one contact before starting voice training.</p>
                  ) : (
                    <ul className="divide-y divide-[#e7dcc6]">
                      {data.contacts.map(contact => (
                        <li key={contact.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div>
                            <p className="text-sm font-medium">{contact.email}</p>
                            <p className="text-xs text-muted-foreground">{contact.status === "claimed" ? "Invitation accepted" : "Invitation pending"}</p>
                          </div>
                          <div className="flex gap-2">
                            {contact.status === "invited" && (
                              <Button size="sm" variant="ghost" onClick={async () => {
                                try {
                                  const result = await postJson<{ sent: boolean }>(`/api/legacy-voice/contacts/${contact.id}/resend`, "POST", {});
                                  toast({ title: result.sent ? "Invitation resent" : "Email still unavailable" });
                                } catch (error) {
                                  toast({ title: "Could not resend invitation", description: getApiErrorMessage(error), variant: "destructive" });
                                }
                              }}>Resend</Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-red-700 hover:text-red-800"
                              onClick={() => {
                                if (window.confirm(`Remove ${contact.email} from your legacy contacts?`)) removeContactMutation.mutate(contact.id);
                              }}
                            >
                              Remove
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </section>

            <Card className="border-[#d9c9a8] bg-[#fffdf8]">
              <CardHeader>
                <SectionEyebrow>Step 3 · Recordings and transcript approval</SectionEyebrow>
                <CardTitle className="font-serif text-2xl">Choose what your voice can use</CardTitle>
                <CardDescription>
                  Review the transcript exactly as shown. Only approved transcript text can be retrieved or spoken. Selected original clips stay in your account and cannot be deleted until you remove them from this scope.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="rounded-xl bg-[#17304d] p-5 text-white">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                    <div>
                      <p className="text-sm text-white/75">Selected clean audio</p>
                      <p className="mt-1 font-serif text-3xl text-[#f5cb45]">
                        {formatDuration(data.selectedAudioSeconds)}
                        <span className="ml-2 text-sm font-sans text-white/70">of 30 min recommended</span>
                      </p>
                    </div>
                    <p className="text-sm text-white/70">{data.audioProgress}% of recommended target</p>
                  </div>
                  <Progress value={data.audioProgress} className="mt-4 h-2 bg-white/20 [&>div]:bg-[#f5cb45]" />
                  <p className="mt-3 text-xs leading-5 text-white/70">
                    Thirty minutes is a quality target, not a guaranteed provider minimum. The provider may request additional clean audio after reviewing your samples.
                  </p>
                </div>

                {data.collections.length > 0 && (
                  <details className="rounded-xl border border-[#e4d7bd] bg-[#f8f3e9] p-4">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold">
                      Include recordings from a collection
                      <ChevronDown className="h-4 w-4" />
                    </summary>
                    <div className="mt-3 space-y-2">
                      {data.collections.map(collection => (
                        <label key={collection.id} className="flex items-center gap-3 rounded-lg bg-white px-3 py-2 text-sm">
                          <Checkbox
                            checked={collection.recordingIds.length > 0 && collection.recordingIds.every(id => selectedSet.has(id))}
                            onCheckedChange={checked => toggleCollection(collection.recordingIds, Boolean(checked))}
                          />
                          <span>{collection.name}</span>
                          <span className="ml-auto text-xs text-muted-foreground">{collection.recordingIds.length} recordings</span>
                        </label>
                      ))}
                    </div>
                  </details>
                )}

                <div className="space-y-3">
                  {data.recordings.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-[#d9c9a8] p-6 text-center text-sm text-muted-foreground">
                      Your own recordings will appear here after they have audio and a transcript. Guest recordings in Spaces are excluded.
                    </p>
                  ) : data.recordings.map(recording => (
                    <article key={recording.id} className={`rounded-xl border p-4 transition-colors ${selectedSet.has(recording.id) ? "border-[#b99745] bg-[#fffaf0]" : "border-[#e4d7bd] bg-white"}`}>
                      <div className="flex items-start gap-3">
                        <Checkbox
                          id={`legacy-recording-${recording.id}`}
                          checked={selectedSet.has(recording.id)}
                          disabled={!recording.hasAudio || !recording.transcript.trim()}
                          onCheckedChange={checked => toggleSelected(recording.id, Boolean(checked))}
                          className="mt-1"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Label htmlFor={`legacy-recording-${recording.id}`} className="cursor-pointer font-medium">{recording.title}</Label>
                            <Badge variant="outline" className="text-[10px]">{recording.mediaType}</Badge>
                            <span className="text-xs text-muted-foreground">{formatDuration(recording.durationSeconds)}</span>
                            {recording.transcriptApproved && <Badge className="bg-[#e9f1e6] text-[#3d6739] hover:bg-[#e9f1e6]"><Check className="mr-1 h-3 w-3" />Reviewed</Badge>}
                          </div>
                          {!recording.hasAudio && <p className="mt-1 text-xs text-red-700">Original audio is unavailable.</p>}
                          {!recording.transcript.trim() && <p className="mt-1 text-xs text-red-700">Add a transcript before selecting this recording.</p>}
                          {recording.transcript && (
                            <details className="mt-3 rounded-lg bg-[#f7f4ee] p-3">
                              <summary className="cursor-pointer text-xs font-semibold text-[#5c4b2a]">Review the exact transcript</summary>
                              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#293b50]">{recording.transcript}</p>
                              {selectedSet.has(recording.id) && (
                                <label className="mt-3 flex items-start gap-2 border-t border-[#e4d7bd] pt-3 text-xs leading-5">
                                  <Checkbox
                                    checked={reviewedSet.has(recording.id)}
                                    onCheckedChange={checked => toggleReviewed(recording.id, Boolean(checked))}
                                    className="mt-0.5"
                                  />
                                  <span>I reviewed and approve this exact transcript for retrieval and voice playback.</span>
                                </label>
                              )}
                            </details>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
                <div className="flex flex-col justify-between gap-3 border-t border-[#e7dcc6] pt-4 sm:flex-row sm:items-center">
                  <p className="text-xs text-muted-foreground">{selectedIds.length} selected · {selectedNotReviewed ? "Review every selected transcript before saving." : "Guest contributions are not eligible."}</p>
                  <Button onClick={saveSelection} disabled={selectionMutation.isPending || selectedNotReviewed}>
                    {selectionMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Save recording scope
                  </Button>
                </div>
              </CardContent>
            </Card>

            <section className="grid gap-6 lg:grid-cols-[1fr_0.8fr]">
              <Card className="border-[#d9c9a8] bg-[#fffdf8]">
                <CardHeader>
                  <SectionEyebrow>Step 4 · Verify and train</SectionEyebrow>
                  <CardTitle className="font-serif text-2xl">Check and prepare your voice</CardTitle>
                  <CardDescription>Training can begin only after you have consented, subscribed, named a contact, and selected reviewed audio.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {!paid ? (
                    <p className="rounded-lg bg-[#f8f3e9] p-4 text-sm">Subscribe to the speaker setup plan before uploading training samples.</p>
                  ) : !data.consent ? (
                    <p className="rounded-lg bg-[#f8f3e9] p-4 text-sm">Record your spoken consent before continuing.</p>
                  ) : !hasReviewedSelection ? (
                    <p className="rounded-lg bg-[#f8f3e9] p-4 text-sm">Choose recordings and approve each exact transcript before continuing.</p>
                  ) : data.contacts.length === 0 ? (
                    <p className="rounded-lg bg-[#f8f3e9] p-4 text-sm">Name at least one legacy contact before continuing.</p>
                  ) : data.profile.providerStatus === "training" ? (
                    <div className="flex items-center gap-3 rounded-lg bg-[#edf2e9] p-4 text-sm">
                      <Loader2 className="h-5 w-5 animate-spin text-[#557652]" />
                      <span>Training is underway. This page checks the provider for updates automatically.</span>
                    </div>
                  ) : data.profile.providerStatus === "awaiting_verification" ? (
                    <VoiceVerification onCompleted={() => {
                      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/me"] });
                      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/status"] });
                    }} />
                  ) : data.profile.providerStatus === "ready" ? (
                    <div className="flex items-start gap-3 rounded-lg bg-[#edf2e9] p-4">
                      <ShieldCheck className="mt-0.5 h-5 w-5 text-[#557652]" />
                      <div>
                        <p className="font-semibold">Your voice is trained</p>
                        <p className="mt-1 text-sm text-muted-foreground">Nothing is active yet. Access requires proof of death and administrator approval.</p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-sm leading-6 text-muted-foreground">
                        Choose clear recordings of your own voice with little background noise. Suggested prompts: a favorite family tradition, a lesson you learned, a place you loved, or advice you want your family to remember.
                      </p>
                      <Button
                        onClick={() => trainingMutation.mutate()}
                        disabled={!data.providerConfigured || trainingMutation.isPending || selectedIds.length === 0 || unsavedScope || selectedNotReviewed}
                        className="bg-[#17304d] text-[#f5cb45] hover:bg-[#244363]"
                      >
                        {trainingMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileAudio2 className="mr-2 h-4 w-4" />}
                        Upload approved samples
                      </Button>
                      {unsavedScope && <p className="text-xs text-amber-800">Save your reviewed recording scope before uploading samples.</p>}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-[#d9c9a8] bg-[#fffdf8]">
                <CardHeader>
                  <SectionEyebrow>After setup</SectionEyebrow>
                  <CardTitle className="font-serif text-2xl">You stay in control</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm leading-6">
                  <ul className="space-y-3">
                    <li className="flex gap-2"><Pause className="mt-1 h-4 w-4 shrink-0" /> Pause or resume the living voice while you remain in control.</li>
                    <li className="flex gap-2"><ShieldCheck className="mt-1 h-4 w-4 shrink-0" /> After approval, the memorial voice cannot be retrained or changed.</li>
                    <li className="flex gap-2"><Trash2 className="mt-1 h-4 w-4 shrink-0" /> Permanently delete the clone and training scope at any time before activation.</li>
                  </ul>
                  <div className="flex flex-wrap gap-2 border-t border-[#e7dcc6] pt-4">
                    {data.profile.status === "paused" ? (
                      <Button variant="outline" onClick={() => profileMutation.mutate("resume")} disabled={profileMutation.isPending}>Resume Legacy Voice</Button>
                    ) : data.profile.providerStatus === "ready" && (
                      <Button variant="outline" onClick={() => profileMutation.mutate("pause")} disabled={profileMutation.isPending}>Pause Legacy Voice</Button>
                    )}
                    <Button variant="ghost" className="text-red-700 hover:text-red-800" onClick={permanentlyDelete}>
                      <Trash2 className="mr-2 h-4 w-4" /> Permanently delete
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </section>
          </>
        )}

        <section className="rounded-2xl border border-[#d9c9a8] bg-[#fffdf8] px-5 py-4 text-sm text-muted-foreground">
          <p>
            Legacy Voice is a separate subscription at {formatMoney(data.monthlyPriceCents)} per month, plus generated audio usage for the contact who subscribes. The final per-minute rate is set by an administrator. See the{" "}
            <Link href="/terms" className="font-medium text-[#17304d] underline">Terms</Link> and{" "}
            <Link href="/privacy" className="font-medium text-[#17304d] underline">Privacy Policy</Link>.
          </p>
        </section>

        {data.profile.providerStatus === "ready" && data.profile.status === "ready" && (
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline">Verified</Badge>
            <Badge variant="outline">Ready for administrator review after proof submission</Badge>
          </div>
        )}

        <section className="space-y-3">
          <SectionEyebrow>Named contacts</SectionEyebrow>
          <ContactProfilesSection />
        </section>
      </div>
    </main>
  );
}

function ContactProfilesSection() {
  const { data, isLoading } = useQuery<Array<{
    profileId: number;
    contactId: number;
    speakerName: string;
    status: string;
    activationRequest: { status: string; createdAt: string; notificationStatus: string } | null;
  }>>({ queryKey: ["/api/legacy-voice/contact-profiles"] });
  if (isLoading || !data?.length) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {data.map(item => (
        <Card key={item.profileId} className="border-[#d9c9a8] bg-[#fffdf8]">
          <CardContent className="flex items-center justify-between gap-3 p-4">
            <div>
              <p className="font-medium">{item.speakerName}</p>
              <p className="text-xs text-muted-foreground">
                {item.status === "memorial"
                  ? "Memorial account"
                  : item.activationRequest?.status === "pending"
                    ? "Activation request under review"
                    : "You were named as a legacy contact"}
              </p>
            </div>
            <Link href={`/legacy-voice/${item.profileId}`}>
              <Button size="sm" variant="outline">{item.status === "memorial" ? "Talk with" : "Request access"}</Button>
            </Link>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
