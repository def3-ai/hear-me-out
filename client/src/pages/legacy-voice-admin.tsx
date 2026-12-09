import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Loader2, RefreshCw, ShieldAlert, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { getApiErrorMessage } from "@/components/legacy-voice/audio-capture";

type ActivationRequest = {
  id: number;
  profileId: number;
  contactEmail: string;
  speakerId: string;
  relationship: string;
  status: string;
  requestedAt: string;
  proofContentType: string | null;
  proofByteSize: number | null;
  proofUrl: string;
};

type FailedNotification = {
  id: number;
  profileId: number;
  contactEmail: string;
  speakerId: string;
  status: "approved" | "declined";
  relationship: string;
  decidedAt: string | null;
};

type BillingIssue = {
  id: number; status: string; identifier: string; durationSeconds: number;
  rateCentsPerMinute: number; customerId: string | null; createdAt: string; timestamp: number;
};

export default function LegacyVoiceAdminPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [rateInput, setRateInput] = useState("");
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [billingNotes, setBillingNotes] = useState<Record<number, string>>({});
  const billingQuery = useQuery<BillingIssue[]>({ queryKey: ["/api/admin/legacy-voice/billing-issues"] });
  const resolveBilling = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: "accepted" | "failed" }) =>
      apiRequest("POST", `/api/admin/legacy-voice/billing-issues/${id}/resolve`, {
        decision, note: billingNotes[id],
      }),
    onSuccess: () => {
      void billingQuery.refetch();
      toast({ title: "Billing confirmation recorded", description: "The Stripe verification note was added to the audit log." });
    },
    onError: error => toast({ title: "Billing confirmation was not saved", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const rateQuery = useQuery<{ centsPerMinute: number | null }>({ queryKey: ["/api/admin/legacy-voice/usage-rate"] });
  const queueQuery = useQuery<ActivationRequest[]>({ queryKey: ["/api/admin/legacy-voice/activation-requests"] });
  const failedNotificationsQuery = useQuery<FailedNotification[]>({
    queryKey: ["/api/admin/legacy-voice/failed-notifications"],
  });
  const proofCleanupQuery = useQuery<Array<{ id: number; contactEmail: string; status: string }>>({
    queryKey: ["/api/admin/legacy-voice/proof-cleanup"],
  });
  const retryProofCleanup = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/admin/legacy-voice/activation-requests/${id}/retry-proof-cleanup`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/legacy-voice/proof-cleanup"] });
      toast({ title: "Retained proof deleted" });
    },
    onError: error => toast({ title: "Proof cleanup failed", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const saveRate = useMutation({
    mutationFn: () => apiRequest("PUT", "/api/admin/legacy-voice/usage-rate", { centsPerMinute: Number(rateInput) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/legacy-voice/usage-rate"] });
      toast({ title: "Usage rate saved", description: "This rate applies to new Legacy Voice contact subscriptions." });
      setRateInput("");
    },
    onError: error => toast({ title: "Could not save rate", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const decide = useMutation({
    mutationFn: async ({ id, decision }: { id: number; decision: "approved" | "declined" }) => {
      const response = await apiRequest("POST", `/api/admin/legacy-voice/activation-requests/${id}/decision`, {
        decision,
        reviewNote: reviewNotes[id] || undefined,
      });
      return response.json() as Promise<{ status: string; notificationSent: boolean }>;
    },
    onSuccess: result => {
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/legacy-voice/activation-requests"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/legacy-voice/failed-notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/legacy-voice/proof-cleanup"] });
      toast({
        title: result.status === "approved" ? "Memorial account activated" : "Request declined",
        description: result.notificationSent ? "The requester was emailed." : "The decision was saved, but email delivery needs attention.",
      });
    },
    onError: error => toast({ title: "Review could not be saved", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const retryNotification = useMutation({
    mutationFn: async (id: number) => {
      const response = await apiRequest("POST", `/api/admin/legacy-voice/activation-requests/${id}/notify`, {});
      return response.json() as Promise<{ sent: boolean }>;
    },
    onSuccess: result => {
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/legacy-voice/failed-notifications"] });
      toast({ title: result.sent ? "Notification sent" : "Email delivery still unavailable" });
    },
    onError: error => toast({ title: "Could not retry email", description: getApiErrorMessage(error), variant: "destructive" }),
  });

  const currentRate = rateQuery.data?.centsPerMinute;
  const queue = queueQuery.data ?? [];

  return (
    <main className="min-h-screen bg-[#f5f0e5] px-4 py-8 text-[#182d45] sm:px-6">
      <div className="mx-auto max-w-5xl space-y-7">
        <Link href="/profile" className="text-sm text-[#17304d] underline">Back to profile</Link>
        <section className="rounded-[26px] bg-[#17304d] p-7 text-white shadow-lg">
          <p className="text-xs uppercase tracking-[0.18em] font-semibold text-[#f5cb45]">Administrator controls</p>
          <h1 className="mt-2 font-serif text-4xl">Legacy Voice review</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-white/80">
            Review proof before activation. Approval permanently locks the speaker’s voice training. All decisions and proof access are audited.
          </p>
        </section>

        <Card className="border-[#d9c9a8] bg-[#fffdf8]">
          <CardHeader>
            <CardTitle className="font-serif text-2xl">Generated voice usage rate</CardTitle>
            <CardDescription>Set the per-minute metered rate for new contact subscriptions. Existing subscriptions keep their original rate.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="space-y-2">
                <Label htmlFor="legacy-voice-rate">Cents per generated audio minute</Label>
                <Input
                  id="legacy-voice-rate"
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  value={rateInput}
                  onChange={event => setRateInput(event.target.value)}
                  placeholder={currentRate === null || currentRate === undefined ? "Not configured" : String(currentRate)}
                  className="w-full sm:w-64"
                />
              </div>
              <Button onClick={() => saveRate.mutate()} disabled={!rateInput || saveRate.isPending}>
                {saveRate.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save rate
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              Current rate: {currentRate === null || currentRate === undefined ? "not configured; conversations remain disabled" : `$${(currentRate / 100).toFixed(2)} per minute`}
            </p>
          </CardContent>
        </Card>

        <Card className="border-[#d9c9a8] bg-[#fffdf8]">
          <CardHeader>
            <CardTitle>Pending billing confirmations</CardTitle>
            <CardDescription>
              Ambiguous Stripe responses retry with the original identifier for up to 23 hours.
              Older cases require verification in Stripe. These controls only reconcile local records; they never charge or refund money.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button variant="outline" onClick={() => void billingQuery.refetch()}>Refresh confirmations</Button>
            {billingQuery.isError && <p role="alert">Could not load billing confirmations.</p>}
            {billingQuery.data?.length === 0 && <p className="text-sm text-muted-foreground">No unresolved billing confirmations.</p>}
            {billingQuery.data?.map(issue => (
              <div key={issue.id} className="space-y-3 rounded-xl border p-4">
                <p className="text-sm font-medium">{(issue.durationSeconds / 60).toFixed(2)} generated minutes · ${(issue.durationSeconds * issue.rateCentsPerMinute / 6000).toFixed(2)} · {issue.status.replace("_", " ")}</p>
                <p className="break-all text-xs">Stripe customer: {issue.customerId ?? "unavailable"} · Event identifier: {issue.identifier}</p>
                <Label htmlFor={`billing-note-${issue.id}`}>How was this event verified in Stripe?</Label>
                <Textarea id={`billing-note-${issue.id}`} value={billingNotes[issue.id] ?? ""} onChange={event => setBillingNotes(notes => ({ ...notes, [issue.id]: event.target.value }))} placeholder="Record the Stripe evidence confirming whether this identifier was billed." />
                <div className="flex flex-wrap gap-3">
                  <Button disabled={resolveBilling.isPending || Date.now() - issue.timestamp * 1000 < 23 * 3600_000 || (billingNotes[issue.id]?.trim().length ?? 0) < 10} onClick={() => resolveBilling.mutate({ id: issue.id, decision: "accepted" })}>Confirm billed in Stripe</Button>
                  <Button variant="outline" disabled={resolveBilling.isPending || Date.now() - issue.timestamp * 1000 < 23 * 3600_000 || (billingNotes[issue.id]?.trim().length ?? 0) < 10} onClick={() => resolveBilling.mutate({ id: issue.id, decision: "failed" })}>Confirm not billed in Stripe</Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <section className="space-y-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[0.18em] font-semibold text-[#7a693f]">Admin review queue</p>
              <h2 className="mt-1 font-serif text-2xl">Activation requests</h2>
            </div>
            <Button variant="outline" size="sm" onClick={() => void queueQuery.refetch()} disabled={queueQuery.isFetching}>
              <RefreshCw className={`mr-2 h-4 w-4 ${queueQuery.isFetching ? "animate-spin" : ""}`} /> Refresh
            </Button>
          </div>
          {queueQuery.isLoading ? (
            <Card className="h-24 animate-pulse bg-white/60" />
          ) : queue.length === 0 ? (
            <Card className="border-dashed border-[#d9c9a8] bg-[#fffdf8]">
              <CardContent className="p-7 text-center text-sm text-muted-foreground">No activation requests are waiting for review.</CardContent>
            </Card>
          ) : queue.map(item => (
            <Card key={item.id} className="border-[#d9c9a8] bg-[#fffdf8]">
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle className="font-serif text-xl">Request #{item.id}</CardTitle>
                    <CardDescription className="mt-1">
                      {item.contactEmail} · {item.relationship} · {new Date(item.requestedAt).toLocaleString()}
                    </CardDescription>
                  </div>
                  <Badge variant="outline">Pending proof review</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-center gap-3 rounded-lg bg-[#f8f3e9] p-3 text-sm">
                  <ShieldAlert className="h-4 w-4 text-[#7a693f]" />
                  <span>Speaker account: {item.speakerId}</span>
                  <span className="text-muted-foreground">
                    {item.proofContentType || "Proof file"}{item.proofByteSize ? ` · ${(item.proofByteSize / (1024 * 1024)).toFixed(1)} MB` : ""}
                  </span>
                  <a href={item.proofUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-[#17304d] underline">
                    Open private proof <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`review-note-${item.id}`}>Review note (optional; required for a decline by policy)</Label>
                  <Textarea
                    id={`review-note-${item.id}`}
                    value={reviewNotes[item.id] ?? ""}
                    onChange={event => setReviewNotes(current => ({ ...current, [item.id]: event.target.value }))}
                    maxLength={1000}
                    rows={2}
                    placeholder="Record the reason for your decision."
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => decide.mutate({ id: item.id, decision: "approved" })} disabled={decide.isPending}>
                    {decide.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                    Approve and memorialize
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (!reviewNotes[item.id]?.trim()) {
                        toast({ title: "Add a reason before declining", variant: "destructive" });
                        return;
                      }
                      decide.mutate({ id: item.id, decision: "declined" });
                    }}
                    disabled={decide.isPending}
                  >
                    <X className="mr-2 h-4 w-4" /> Decline
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </section>

        {!!proofCleanupQuery.data?.length && (
          <section className="space-y-4">
            <h2 className="font-serif text-2xl">Proof files needing cleanup</h2>
            {proofCleanupQuery.data.map(item => (
              <Card key={item.id} className="border-amber-300 bg-amber-50">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <p className="text-sm">{item.contactEmail} · {item.status} · request #{item.id}</p>
                  <Button variant="outline" size="sm" disabled={retryProofCleanup.isPending} onClick={() => retryProofCleanup.mutate(item.id)}>
                    Retry proof deletion
                  </Button>
                </CardContent>
              </Card>
            ))}
          </section>
        )}
        {!!failedNotificationsQuery.data?.length && (
          <section className="space-y-4">
            <div>
              <p className="text-xs uppercase tracking-[0.18em] font-semibold text-[#7a693f]">Email delivery</p>
              <h2 className="mt-1 font-serif text-2xl">Decision notices needing retry</h2>
            </div>
            {failedNotificationsQuery.data.map(item => (
              <Card key={item.id} className="border-amber-300 bg-amber-50">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <p className="font-medium">{item.contactEmail} · {item.status}</p>
                    <p className="text-xs text-muted-foreground">
                      Request #{item.id} · {item.relationship} · {item.decidedAt ? new Date(item.decidedAt).toLocaleString() : "decision date unavailable"}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => retryNotification.mutate(item.id)} disabled={retryNotification.isPending}>
                    {retryNotification.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                    Retry email
                  </Button>
                </CardContent>
              </Card>
            ))}
          </section>
        )}
      </div>
    </main>
  );
}
