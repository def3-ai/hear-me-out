import { useCallback, useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useRecordings } from "@/hooks/use-recordings";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Mic, Clock, Share2, MessageCircle, Crown, ArrowRight, Lightbulb, History, ChevronRight, Users } from "lucide-react";
import { useRecentSpaceActivity } from "@/hooks/use-spaces";
import { format } from "date-fns";
import { Link, useLocation } from "wouter";
import Landing from "./landing";
import type { Prompt, Recording } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useState } from "react";

function ShareOnThisDayButton({ recording }: { recording: Recording }) {
  const { toast } = useToast();
  const [pending, setPending] = useState(false);

  const handleShare = async (e: React.MouseEvent) => {
    // The card itself is a <Link>; without stopping propagation, the click
    // navigates to /timeline before the share dialog appears.
    e.preventDefault();
    e.stopPropagation();
    if (pending) return;
    setPending(true);
    try {
      const res = await apiRequest("POST", `/api/recordings/${recording.id}/share-link`);
      const { url } = (await res.json()) as { url: string };
      const title = recording.aiTitle || recording.title || "A memory from hear me out!";
      const date = recording.storyDate ? new Date(recording.storyDate) : new Date(recording.recordedAt);
      const yearLabel = date.getFullYear();
      const text = `A memory from ${yearLabel} — ${title}`;

      const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { share?: (data: ShareData) => Promise<void> }) : undefined;
      if (nav?.share) {
        try {
          await nav.share({ title, text, url });
          return;
        } catch (err: any) {
          // User cancelled the native sheet — silently bail. Any other error
          // falls through to the clipboard path below.
          if (err?.name === "AbortError") return;
        }
      }

      try {
        await navigator.clipboard.writeText(url);
        toast({ title: "Link copied", description: "Share it with anyone — valid for up to 30 days." });
      } catch {
        // Last-ditch fallback for very old browsers / insecure contexts.
        toast({
          title: "Share link ready",
          description: url,
        });
      }
    } catch (err: any) {
      toast({
        title: "Couldn't create share link",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPending(false);
    }
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-8 w-8 shrink-0"
      onClick={handleShare}
      disabled={pending}
      aria-label="Share this memory"
      data-testid={`button-share-otd-${recording.id}`}
    >
      <Share2 className="w-4 h-4" />
    </Button>
  );
}

function DailyPromptCard() {
  const [, setLocation] = useLocation();
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  const { data: prompt, isLoading } = useQuery<Prompt | null>({
    queryKey: ["/api/prompts/daily"],
    staleTime: midnight.getTime() - Date.now(),
    gcTime: midnight.getTime() - Date.now() + 60_000,
  });

  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (!prompt) return null;

  const handleRecord = () => {
    setLocation(`/record?prompt=${encodeURIComponent(prompt.text)}`);
  };

  const categoryLabel: Record<string, string> = {
    childhood: "Childhood",
    family: "Family",
    career: "Career",
    travel: "Travel",
    relationships: "Relationships",
    challenges: "Challenges",
    achievements: "Achievements",
    values: "Values",
    general: "General",
  };

  return (
    <Card className="border-primary/20 bg-primary/5" data-testid="card-daily-prompt">
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
            <Lightbulb className="w-4 h-4 text-primary" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs font-medium text-primary uppercase tracking-wide">Today's Prompt</span>
              <Badge variant="secondary" className="text-xs py-0">
                {categoryLabel[prompt.category] ?? prompt.category}
              </Badge>
            </div>
            <p className="text-sm font-medium leading-snug mb-3" data-testid="text-daily-prompt">
              {prompt.text}
            </p>
            <Button
              size="sm"
              onClick={handleRecord}
              data-testid="button-record-prompt"
            >
              <Mic className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
              Record this
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function RecentSpaceActivitySection() {
  const { data: items, isLoading } = useRecentSpaceActivity(5);

  if (isLoading) return <Skeleton className="h-20 w-full" />;
  if (!items || items.length === 0) return null;

  return (
    <div className="space-y-3" role="region" aria-label="Recent activity from your Spaces">
      <div className="flex items-center gap-2">
        <Users className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-base font-semibold">Recent from your Spaces</h2>
      </div>
      <div className="space-y-2">
        {items.map((rec) => {
          const contributor = rec.contributorInfo;
          const contributorName = contributor
            ? [contributor.firstName, contributor.lastName].filter(Boolean).join(" ").trim() || "A member"
            : rec.contributorName || "Guest";
          const when = rec.recordedAt ? format(new Date(rec.recordedAt), "MMM d") : "";
          return (
            <Link key={rec.id} href={`/spaces/${rec.spaceId}`}>
              <Card
                className="hover-elevate cursor-pointer"
                role="listitem"
                data-testid={`card-space-activity-${rec.id}`}
              >
                <CardContent className="p-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <Mic className="w-4 h-4 text-primary" aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate" data-testid={`text-space-activity-title-${rec.id}`}>
                        {rec.aiTitle || rec.title || "Untitled"}
                      </p>
                      <p className="text-xs text-muted-foreground truncate" data-testid={`text-space-activity-meta-${rec.id}`}>
                        <span className="font-medium">{contributorName}</span>
                        {rec.spaceName ? <> in <span className="font-medium">{rec.spaceName}</span></> : null}
                        {when ? <> · {when}</> : null}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function OnThisDaySection() {
  const { data: onThisDay, isLoading } = useQuery<Recording[]>({
    queryKey: ["/api/recordings/on-this-day"],
  });

  if (isLoading) return <Skeleton className="h-20 w-full" />;
  if (!onThisDay || onThisDay.length === 0) return null;

  const today = new Date();
  const formattedDate = format(today, "MMMM d");

  return (
    <div className="space-y-3" role="region" aria-label="On this day memories">
      <div className="flex items-center gap-2">
        <History className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-base font-semibold">On This Day — {formattedDate}</h2>
      </div>
      <div className="space-y-2">
        {onThisDay.slice(0, 3).map((recording) => {
          const date = recording.storyDate
            ? new Date(recording.storyDate)
            : new Date(recording.recordedAt);
          const yearsAgo = today.getFullYear() - date.getFullYear();
          return (
            <Link key={recording.id} href={`/timeline?id=${recording.id}`}>
              <Card
                className="hover-elevate cursor-pointer border-amber-200 bg-amber-50/50 dark:border-amber-800/30 dark:bg-amber-950/10"
                role="listitem"
                data-testid={`card-on-this-day-${recording.id}`}
              >
                <CardContent className="p-3">
                  <div className="flex items-center gap-3">
                    <div className="text-center shrink-0 w-12">
                      <p className="text-lg font-bold text-amber-700 dark:text-amber-400 leading-none">
                        {date.getFullYear()}
                      </p>
                      <p className="text-xs text-amber-600 dark:text-amber-500">
                        {yearsAgo} {yearsAgo === 1 ? "yr" : "yrs"} ago
                      </p>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate" data-testid={`text-otd-title-${recording.id}`}>
                        {recording.aiTitle || recording.title || "Untitled"}
                      </p>
                      {(recording.aiSummary || recording.transcription) && (
                        <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                          {recording.aiSummary || recording.transcription}
                        </p>
                      )}
                    </div>
                    <ShareOnThisDayButton recording={recording} />
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export default function Home() {
  const { user, isLoading: authLoading, isAuthenticated, login, isPremium } = useAuth();
  const { data: recordings, isLoading: recordingsLoading } = useRecordings();

  useEffect(() => {
    if (isAuthenticated) {
      document.title = "hear me out! — Your Memories";
    }
  }, [isAuthenticated]);

  if (authLoading) {
    return (
      <div className="flex-1 p-6 space-y-6" aria-busy="true" aria-label="Loading your memories">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Landing />;
  }

  const myRecordings = recordings?.my || [];
  const sharedRecordings = recordings?.shared || [];
  const recentRecordings = [...myRecordings].slice(0, 3);

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-6 space-y-6">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="text-welcome">
              Welcome back, {user?.firstName || "there"}
            </h1>
            {isPremium && (
              <Badge variant="secondary" aria-label="Premium plan">
                <Crown className="w-3 h-3 mr-1" aria-hidden="true" />
                Premium
              </Badge>
            )}
          </div>
          <p className="text-muted-foreground">
            {isPremium
              ? "Premium — 5 GB storage, priority AI, advanced exports"
              : "Record as much as you want — free to start"}
          </p>
        </div>

        <DailyPromptCard />

        <OnThisDaySection />

        <RecentSpaceActivitySection />

        <div className="grid grid-cols-3 gap-4" role="region" aria-label="Your recording stats">
          <Card>
            <CardContent className="p-4 text-center">
              <p className="text-3xl font-bold text-foreground" data-testid="text-my-recordings-count">
                {myRecordings.length}
              </p>
              <p className="text-xs text-muted-foreground mt-1">My Recordings</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <p className="text-3xl font-bold text-foreground" data-testid="text-shared-count">
                {sharedRecordings.length}
              </p>
              <p className="text-xs text-muted-foreground mt-1">Shared with Me</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <div className="text-3xl font-bold text-foreground" data-testid="text-status">
                {isPremium ? (
                  <Crown className="w-8 h-8 mx-auto text-primary" aria-label="Premium" />
                ) : (
                  <span>Free</span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Plan</p>
            </CardContent>
          </Card>
        </div>

        {recentRecordings.length > 0 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Recent Memories</h2>
              <Link href="/timeline">
                <Button variant="ghost" size="sm" aria-label="View all memories on timeline" data-testid="link-view-all">
                  View All
                  <ArrowRight className="w-4 h-4 ml-1" aria-hidden="true" />
                </Button>
              </Link>
            </div>
            <div className="space-y-3" role="list" aria-label="Recent recordings">
              {recentRecordings.map((recording) => (
                <Link key={recording.id} href={`/timeline?id=${recording.id}`}>
                  <Card className="hover-elevate cursor-pointer" role="listitem">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="font-medium truncate" data-testid={`text-title-${recording.id}`}>
                              {recording.title || "Untitled"}
                            </h3>
                            {recording.processingStatus === "complete" ? (
                              <Badge variant="secondary" className="text-xs">Ready</Badge>
                            ) : recording.processingStatus === "failed" ? (
                              <Badge variant="destructive" className="text-xs">Failed</Badge>
                            ) : (
                              <Badge variant="secondary" className="text-xs">Processing</Badge>
                            )}
                          </div>
                          {recording.transcription && (
                            <p className="text-sm text-muted-foreground line-clamp-2 mt-2" data-testid={`text-preview-${recording.id}`}>
                              {recording.transcription}
                            </p>
                          )}
                          <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                              {recording.storyDate
                                ? format(new Date(recording.storyDate), "MMM d, yyyy")
                                : format(new Date(recording.recordedAt), "MMM d, yyyy")
                              }
                            </span>
                            {recording.visibility === "shared" && (
                              <span className="flex items-center gap-1.5">
                                <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Shared
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          </div>
        )}

        {sharedRecordings.length > 0 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold">Shared with You</h2>
            <div className="space-y-3" role="list" aria-label="Recordings shared with you">
              {sharedRecordings.slice(0, 2).map((recording) => (
                <Link key={recording.id} href={`/timeline?id=${recording.id}&shared=true`}>
                  <Card className="hover-elevate cursor-pointer" role="listitem">
                    <CardContent className="p-4">
                      <div className="flex-1 min-w-0">
                        <h3 className="font-medium truncate" data-testid={`text-shared-title-${recording.id}`}>
                          {recording.title || "Untitled"}
                        </h3>
                        {recording.transcription && (
                          <p className="text-sm text-muted-foreground line-clamp-2 mt-2">
                            {recording.transcription}
                          </p>
                        )}
                        <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            {recording.storyDate
                              ? format(new Date(recording.storyDate), "MMM d, yyyy")
                              : format(new Date(recording.recordedAt), "MMM d, yyyy")
                            }
                          </span>
                          <span className="flex items-center gap-1.5">
                            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            Leave a comment
                          </span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          </div>
        )}

        {myRecordings.length === 0 && sharedRecordings.length === 0 && !recordingsLoading && (
          <Card className="border-dashed">
            <CardContent className="p-8 text-center">
              <div className="w-16 h-16 mx-auto rounded-full bg-muted flex items-center justify-center mb-4">
                <Mic className="w-8 h-8 text-muted-foreground" aria-hidden="true" />
              </div>
              <h3 className="font-semibold text-lg mb-2">Ready to capture your first memory?</h3>
              <p className="text-sm text-muted-foreground mb-6 max-w-xs mx-auto">
                Tap record, speak naturally, and we'll transcribe and organize your story automatically.
              </p>
              <Link href="/record">
                <Button size="lg" data-testid="button-first-recording">
                  <Mic className="w-5 h-5 mr-2" aria-hidden="true" />
                  Record Your First Memory
                </Button>
              </Link>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
