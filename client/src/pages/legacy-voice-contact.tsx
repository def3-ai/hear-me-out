import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useRoute } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, FileUp, Loader2, LockKeyhole, Mic, Send, ShieldCheck, Volume2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { audioBlobToBase64, fileToBase64, getApiErrorMessage, useAudioCapture } from "@/components/legacy-voice/audio-capture";

type ContactProfile = {
  profileId: number;
  contactId: number;
  speakerName: string;
  status: string;
  providerReady: boolean;
  activationRequest: { status: string; createdAt: string; notificationStatus: string } | null;
};

type SourceClip = {
  recordingId: number;
  title: string;
  url: string;
  mediaType?: "audio" | "video";
};

type ConversationData = {
  profileId: number;
  speakerLabel: string;
  aiVoiceDisclosure: string;
  history: Array<{
    id: number;
    role: string;
    content: string;
    createdAt: string;
    sources: SourceClip[];
  }>;
  usage: {
    pendingSeconds: number;
    pendingChargeCents: number;
    needsBillingReview: boolean;
    audioSeconds: number;
    minutes: number;
    estimatedChargeCents: number;
    periodStart: string | null;
    periodEnd: string | null;
    rateCentsPerMinute: number | null;
  };
};

type SubscriptionQuote = { needsSubscription: true; monthlyPriceCents: number; usageRateCentsPerMinute: number | null; stripeReady: boolean; pendingSeconds: number; pendingChargeCents: number };

async function getConversation(profileId: number): Promise<ConversationData | SubscriptionQuote> {
  const response = await fetch(`/api/legacy-voice/profiles/${profileId}/conversation`, { credentials: "include" });
  const data = await response.json();
  if (response.status === 402) return { ...data, needsSubscription: true };
  if (!response.ok) throw new Error(data.message || "Could not load conversation");
  return data;
}

function formatMoney(cents: number): string {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(cents / 100);
}

function SourceClipPlayer({ source }: { source: SourceClip }) {
  const props = {
    src: source.url,
    controls: true,
    controlsList: "nodownload noplaybackrate",
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
    className: "mt-2 w-full max-w-lg",
  };
  return (
    <details className="mt-3 rounded-lg border border-[#e4d7bd] bg-[#fffdf8] p-3">
      <summary className="cursor-pointer text-sm font-medium text-[#17304d]">
        Play original clip · {source.title}
      </summary>
      {source.mediaType === "video" ? (
        <video {...props} playsInline disablePictureInPicture />
      ) : (
        <audio {...props} />
      )}
    </details>
  );
}

export function LegacyVoiceClaimPage() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const { toast } = useToast();
  const [status, setStatus] = useState<"ready" | "claiming" | "claimed" | "error">("ready");
  const [message, setMessage] = useState("");
  const attempted = useRef(false);
  const token = useMemo(() => new URLSearchParams(window.location.search).get("token") ?? "", []);
  const redirect = encodeURIComponent(`/legacy-voice/claim?token=${encodeURIComponent(token)}`);

  useEffect(() => {
    if (!isAuthenticated || !user?.id || !token || attempted.current) return;
    attempted.current = true;
    setStatus("claiming");
    apiRequest("POST", "/api/legacy-voice/claim", { token })
      .then(() => {
        setStatus("claimed");
        setMessage("Invitation accepted. You can request access after the speaker’s account is reviewed and activated.");
      })
      .catch(error => {
        setStatus("error");
        setMessage(getApiErrorMessage(error));
      });
  }, [isAuthenticated, user?.id, token]);

  return (
    <main className="min-h-screen bg-[#f5f0e5] px-4 py-12 text-[#182d45]">
      <Card className="mx-auto max-w-xl border-[#d9c9a8] bg-[#fffdf8] shadow-lg">
        <CardHeader>
          <p className="text-xs uppercase tracking-[0.18em] font-semibold text-[#7a693f]">A personal invitation</p>
          <CardTitle className="font-serif text-3xl">Legacy Voice contact</CardTitle>
          <CardDescription>This invitation is private and tied to the email address it was sent to.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!token ? (
            <p className="text-sm text-red-700">This invitation link is incomplete. Ask the speaker to send a new one.</p>
          ) : isLoading || status === "claiming" ? (
            <div className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" /> Checking invitation…</div>
          ) : status === "claimed" ? (
            <>
              <div className="flex gap-3 rounded-lg bg-[#edf2e9] p-4 text-sm">
                <Check className="h-5 w-5 shrink-0 text-[#557652]" /> {message}
              </div>
              <Link href="/legacy-voice"><Button className="bg-[#17304d] text-[#f5cb45] hover:bg-[#244363]">Open Legacy Voice</Button></Link>
            </>
          ) : status === "error" ? (
            <>
              <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800">{message}</p>
              <p className="text-sm text-muted-foreground">Sign in with the invited email address. If the link expired, ask the speaker to resend it.</p>
              <Link href={`/auth?redirect=${redirect}`}><Button>Sign in to accept</Button></Link>
            </>
          ) : !isAuthenticated ? (
            <>
              <p className="text-sm leading-6">Sign in or create an account using the same email address that received this invitation. Accepting it does not activate access.</p>
              <Link href={`/auth?redirect=${redirect}`}><Button className="bg-[#17304d] text-[#f5cb45] hover:bg-[#244363]">Sign in to continue</Button></Link>
            </>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}

export function LegacyVoiceConversationPage() {
  const [match, params] = useRoute<{ profileId: string }>("/legacy-voice/:profileId");
  const profileId = Number(params?.profileId);
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const capture = useAudioCapture();
  const [question, setQuestion] = useState("");
  const [relationship, setRelationship] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [currentAudioUrl, setCurrentAudioUrl] = useState<string | null>(null);
  const conversationScope = useRef(`${user?.id}:${profileId}`);
  conversationScope.current = `${user?.id}:${profileId}`;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => {
    if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
  }, [currentAudioUrl]);
  useEffect(() => {
    setCurrentAudioUrl(null);
  }, [user?.id, profileId]);

  const { data: profiles } = useQuery<ContactProfile[]>({ queryKey: ["/api/legacy-voice/contact-profiles"] });
  const contact = profiles?.find(item => item.profileId === profileId);
  const conversationQuery = useQuery<ConversationData | SubscriptionQuote>({
    queryKey: ["/api/legacy-voice/profiles", profileId, "conversation"],
    queryFn: () => getConversation(profileId),
    enabled: Number.isSafeInteger(profileId) && profileId > 0 && contact?.status === "memorial" && contact.activationRequest?.status === "approved",
    refetchOnWindowFocus: true,
    refetchInterval: query => {
      const value = query.state.data;
      return value && ("needsSubscription" in value ? value.pendingSeconds : value.usage.pendingSeconds) > 0 ? 5000 : false;
    },
  });
  const quote = conversationQuery.data && "needsSubscription" in conversationQuery.data ? conversationQuery.data : null;

  const checkoutMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/legacy-voice/checkout", {
      profileId, payerRole: "contact", expectedRateCentsPerMinute: quote?.usageRateCentsPerMinute,
    }).then(response => response.json()),
    onSuccess: result => window.location.assign(result.url),
    onError: error => {
      void conversationQuery.refetch();
      toast({ title: "Checkout unavailable", description: getApiErrorMessage(error), variant: "destructive" });
    },
  });

  const activationMutation = useMutation({
    mutationFn: async () => {
      if (!proofFile) throw new Error("Choose an obituary or death certificate.");
      return apiRequest("POST", `/api/legacy-voice/profiles/${profileId}/activation-requests`, {
        relationship,
        contentType: proofFile.type,
        proofBase64: await fileToBase64(proofFile),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/contact-profiles"] });
      toast({ title: "Activation request submitted", description: "An administrator must review the proof before anything activates." });
      setProofFile(null);
      setRelationship("");
    },
    onError: error => toast({ title: "Could not submit request", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  async function ask(textOverride?: string) {
    const requestScope = conversationScope.current;
    const text = textOverride ?? question.trim();
    if (!text && !capture.audioBlob) return;
    setSending(true);
    setCurrentAudioUrl(null);
    try {
      const payload = capture.audioBlob && !text ? {
        audioBase64: await audioBlobToBase64(capture.audioBlob),
        contentType: capture.audioBlob.type || "audio/webm",
      } : { text };
      const response = await apiRequest("POST", `/api/legacy-voice/profiles/${profileId}/conversation/ask`, payload);
      const result = await response.json();
      if (!mounted.current || conversationScope.current !== requestScope) return;
      if (typeof result.answer.audioBase64 === "string") {
        const bytes = Uint8Array.from(atob(result.answer.audioBase64), character => character.charCodeAt(0));
        setCurrentAudioUrl(URL.createObjectURL(new Blob([bytes], { type: result.answer.audioContentType || "audio/mpeg" })));
      }
      setQuestion("");
      capture.reset();
      await queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/profiles", profileId, "conversation"] });
      toast({ title: result.answer.audioBase64 ? "Verbatim memory reply ready" : "No matching recording", description: result.answer.audioBase64 ? "The answer is drawn from the linked original clips." : "No generated voice was created for this question." });
    } catch (error) {
      void queryClient.invalidateQueries({ queryKey: ["/api/legacy-voice/profiles", profileId, "conversation"] });
      toast({ title: "Could not send question", description: getApiErrorMessage(error), variant: "destructive" });
    } finally {
      setSending(false);
    }
  }

  if (!match || !Number.isSafeInteger(profileId) || profileId < 1) {
    return <main className="p-8">This Legacy Voice link is not valid.</main>;
  }

  if (!contact) {
    return (
      <main className="min-h-screen bg-[#f5f0e5] px-4 py-10">
        <Card className="mx-auto max-w-xl border-[#d9c9a8] bg-[#fffdf8]">
          <CardContent className="space-y-3 p-6">
            <h1 className="font-serif text-2xl">Legacy Voice access</h1>
            <p className="text-sm text-muted-foreground">This account is not listed as a claimed legacy contact. Accept your invitation first.</p>
            <Link href="/legacy-voice"><Button variant="outline"><ArrowLeft className="mr-2 h-4 w-4" />Back to Legacy Voice</Button></Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  const displayName = contact.speakerName;
  const activation = contact.activationRequest;
  const conversation = conversationQuery.data && "history" in conversationQuery.data ? conversationQuery.data : null;
  const needsSubscription = !!conversationQuery.data && "needsSubscription" in conversationQuery.data;

  return (
    <main className="min-h-screen bg-[#f5f0e5] px-4 py-8 text-[#182d45] sm:px-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <Link href="/legacy-voice" className="inline-flex items-center gap-2 text-sm text-[#17304d] hover:underline">
          <ArrowLeft className="h-4 w-4" /> Legacy Voice
        </Link>
        <section className="rounded-[26px] bg-[#17304d] p-6 text-white shadow-lg sm:p-8">
          <p className="text-xs uppercase tracking-[0.18em] font-semibold text-[#f5cb45]">Named legacy contact</p>
          <h1 className="mt-2 font-serif text-3xl sm:text-4xl">{contact.status === "memorial" ? `Talk with ${displayName}` : `${displayName}’s Legacy Voice`}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-white/80">
            {contact.status === "memorial"
              ? "AI voice built only from this person’s reviewed recordings. Every spoken reply links to the original clip."
              : "Access does not begin until an administrator reviews proof of death and approves the request."}
          </p>
          <Badge className="mt-4 border border-[#f5cb45]/30 bg-[#f5cb45]/10 text-[#f5cb45] hover:bg-[#f5cb45]/10">
            <LockKeyhole className="mr-1 h-3 w-3" /> Private to your signed-in account
          </Badge>
        </section>

        {contact.status !== "memorial" || activation?.status !== "approved" ? (
          <Card className="border-[#d9c9a8] bg-[#fffdf8]">
            <CardHeader>
              <CardTitle className="font-serif text-2xl">Request activation review</CardTitle>
              <CardDescription>Upload a death certificate or obituary and describe your relationship. Nothing activates until an administrator approves.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {activation?.status === "pending" ? (
                <div className="rounded-lg bg-[#f8f3e9] p-4 text-sm" role="status">
                  Your request is awaiting administrator review, submitted {new Date(activation.createdAt).toLocaleString()}.
                </div>
              ) : (
                <form onSubmit={event => { event.preventDefault(); activationMutation.mutate(); }} className="space-y-4">
                  {activation?.status === "declined" && <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">The previous request was declined. You may submit additional proof for review.</p>}
                  <div className="space-y-2">
                    <Label htmlFor="legacy-relationship">Your relationship to the speaker</Label>
                    <Input id="legacy-relationship" value={relationship} onChange={event => setRelationship(event.target.value)} placeholder="For example, daughter or spouse" minLength={2} maxLength={120} required />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="legacy-proof">Death certificate or obituary</Label>
                    <Input id="legacy-proof" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={event => setProofFile(event.target.files?.[0] ?? null)} required />
                    <p className="text-xs text-muted-foreground">PDF, PNG, or JPEG · 10 MB maximum. The file is private and removed after a decision.</p>
                  </div>
                  <Button type="submit" disabled={activationMutation.isPending || !proofFile}>
                    {activationMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileUp className="mr-2 h-4 w-4" />}
                    Submit for review
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        ) : (
          <>
            {needsSubscription && (
              <Card className="border-[#d9c9a8] bg-[#fffdf8]">
                <CardContent className="flex flex-col justify-between gap-4 p-6 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="font-serif text-2xl">Subscribe to talk privately</h2>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {formatMoney(quote?.monthlyPriceCents ?? 2499)} per month
                      {quote?.usageRateCentsPerMinute
                        ? ` plus ${formatMoney(quote.usageRateCentsPerMinute)} per minute of generated voice, billed by the second.`
                        : ". Usage pricing is not configured yet; subscriptions are unavailable."}
                      {" "}The speaker’s setup subscription is separate. The displayed usage rate is locked in for this subscription.
                      {quote && !quote.stripeReady && " Payments are not connected yet."}
                      {quote && quote.pendingSeconds > 0 && ` A previous ${(quote.pendingSeconds / 60).toFixed(2)} generated minutes (${formatMoney(quote.pendingChargeCents)}) is awaiting billing confirmation; new checkout is paused until it is resolved.`}
                    </p>
                  </div>
                  <Button onClick={() => checkoutMutation.mutate()} disabled={checkoutMutation.isPending || !quote?.usageRateCentsPerMinute || !quote.stripeReady || quote.pendingSeconds > 0} className="bg-[#17304d] text-[#f5cb45] hover:bg-[#244363]">
                    {checkoutMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Subscribe
                  </Button>
                </CardContent>
              </Card>
            )}

            {conversation && (
              <>
                <Card className="border-[#d9c9a8] bg-[#fffdf8]">
                  <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                    <div>
                      <p className="flex items-center gap-2 text-sm font-semibold"><Volume2 className="h-4 w-4 text-[#7a693f]" /> This billing period</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {conversation.usage.minutes.toFixed(1)} minutes · estimated usage {formatMoney(conversation.usage.estimatedChargeCents)}
                        {conversation.usage.rateCentsPerMinute !== null && ` · ${formatMoney(conversation.usage.rateCentsPerMinute)} per minute`}
                      </p>
                      {conversation.usage.pendingSeconds > 0 && (
                        <p role="status" className="mt-2 max-w-xl text-sm text-amber-800">
                          Billing confirmation pending for {(conversation.usage.pendingSeconds / 60).toFixed(2)} generated minutes
                          {" "}({formatMoney(conversation.usage.pendingChargeCents)}). These amounts may already have reached Stripe.
                          New voice generation is paused while confirmation retries automatically.
                          {conversation.usage.needsBillingReview && " An administrator must verify older unresolved charges."}
                        </p>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {conversation.usage.periodStart && conversation.usage.periodEnd
                        ? `${new Date(conversation.usage.periodStart).toLocaleDateString()} – ${new Date(conversation.usage.periodEnd).toLocaleDateString()}`
                        : "Billing period unavailable"}
                    </p>
                  </CardContent>
                </Card>

                <Card className="border-[#d9c9a8] bg-[#fffdf8]">
                  <CardHeader>
                    <CardTitle className="font-serif text-2xl">Private conversation</CardTitle>
                    <CardDescription>{conversation.aiVoiceDisclosure}. Replies use only exact passages from the speaker-approved transcripts; a no-match answer is text only.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    {conversation.history.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#d9c9a8] p-7 text-center">
                        <p className="font-serif text-xl">Ask about a memory</p>
                        <p className="mt-2 text-sm text-muted-foreground">Try a family tradition, a favorite place, or a lesson they recorded.</p>
                      </div>
                    ) : (
                      <div className="max-h-[45vh] space-y-4 overflow-y-auto pr-1">
                        {conversation.history.map(message => (
                          <article key={message.id} className={`rounded-xl p-4 ${message.role === "user" ? "ml-8 bg-[#e9eef3]" : "mr-8 border border-[#e4d7bd] bg-[#fffaf0]"}`}>
                            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7a693f]">
                              {message.role === "user" ? "Your question" : "AI voice · approved recording excerpts"}
                            </p>
                            <p className="whitespace-pre-wrap text-sm leading-6">{message.content}</p>
                            {message.sources.map(source => <SourceClipPlayer key={source.recordingId} source={source} />)}
                          </article>
                        ))}
                      </div>
                    )}
                    {currentAudioUrl && (
                      <div className="rounded-xl border border-[#d9c9a8] bg-[#f8f3e9] p-4">
                        <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><Volume2 className="h-4 w-4" /> AI voice response</p>
                        <audio
                          src={currentAudioUrl}
                          controls
                          preload="none"
                          ref={element => element?.setAttribute("disableremoteplayback", "")}
                          controlsList="nodownload noplaybackrate"
                          onContextMenu={event => event.preventDefault()}
                          onError={() => toast({ title: "Playback session expired", description: "Ask the question again to create a new temporary playback session." })}
                          className="w-full"
                        />
                        <p className="mt-2 text-xs text-muted-foreground">Generated audio is temporary and only played here while you are signed in. It is not saved as an export or shareable recording.</p>
                      </div>
                    )}
                    {capture.error && <p className="text-sm text-red-700" role="alert">{capture.error}</p>}
                    <form onSubmit={event => { event.preventDefault(); void ask(); }} className="space-y-3 border-t border-[#e7dcc6] pt-4">
                      <Label htmlFor="legacy-question">Ask a question about the recordings</Label>
                      <Textarea id="legacy-question" value={question} onChange={event => setQuestion(event.target.value)} maxLength={800} placeholder="What family traditions did they talk about?" rows={3} />
                      <p className="text-xs text-muted-foreground">No “say this” or read-aloud requests. The voice cannot invent memories or opinions.</p>
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" disabled={sending || (!question.trim() && !capture.audioBlob)}>
                          {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                          Ask from memories
                        </Button>
                        {!capture.isRecording ? (
                          <Button type="button" variant="outline" onClick={capture.start}><Mic className="mr-2 h-4 w-4" /> Ask by voice</Button>
                        ) : (
                          <Button type="button" variant="destructive" onClick={capture.stop}>Stop question</Button>
                        )}
                        {capture.audioBlob && !capture.isRecording && <Badge variant="outline">Voice question ready</Badge>}
                      </div>
                    </form>
                  </CardContent>
                </Card>
              </>
            )}
            {conversationQuery.isLoading && <Card className="h-24 animate-pulse bg-white/60" />}
            {conversationQuery.isError && (
              <Card className="border-red-200 bg-red-50">
                <CardContent className="p-5 text-sm text-red-800">{getApiErrorMessage(conversationQuery.error)}</CardContent>
              </Card>
            )}
          </>
        )}
        <p className="text-xs leading-5 text-muted-foreground">
          Conversation history is private to your signed-in account. Do not use this feature for emergency, legal, financial, or medical advice.
        </p>
      </div>
    </main>
  );
}
