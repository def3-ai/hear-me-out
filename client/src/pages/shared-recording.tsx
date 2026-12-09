import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Mic, Video, History, AlertCircle } from "lucide-react";
import { format } from "date-fns";
import { useBrand } from "@/lib/brand-context";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";

interface SharedRecording {
  title: string;
  summary: string | null;
  transcription: string | null;
  storyDate: string | null;
  recordedAt: string;
  duration: number | null;
  mediaType: "audio" | "video";
  hasMedia: boolean;
}

export default function SharedRecordingPage() {
  const [, params] = useRoute("/shared/recording/:token");
  const token = params?.token;
  const brand = useBrand();
  const [data, setData] = useState<SharedRecording | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/shared/recording/${encodeURIComponent(token)}`);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          if (!cancelled) {
            setError(body.message || (res.status === 410 ? "This link has expired." : "This memory could not be found."));
            setLoading(false);
          }
          return;
        }
        const json = (await res.json()) as SharedRecording;
        if (!cancelled) {
          setData(json);
          setLoading(false);
          if (json.title) document.title = `${json.title} — ${brand.appName}`;
        }
      } catch {
        if (!cancelled) {
          setError("Couldn't load this memory. Please try again later.");
          setLoading(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [token, brand.appName]);

  const date = data?.storyDate ? new Date(data.storyDate) : data ? new Date(data.recordedAt) : null;
  const mediaSrc = token ? `/api/shared/recording/${encodeURIComponent(token)}/media` : "";

  return (
    <div className="public-site min-h-screen">
      <PublicHeader />
      <main className="public-centered-page">
        <div className="max-w-3xl mx-auto">
          <div className="flex items-center justify-center gap-2 mb-7 text-sm text-[var(--public-soft-ink)]">
            <History className="w-4 h-4 text-[var(--public-green)]" aria-hidden="true" />
            <span data-testid="text-shared-brand">{brand.appName}</span>
            <span aria-hidden="true">·</span>
            <span>A memory shared with you</span>
          </div>
        {loading && (
          <Card>
            <CardHeader><Skeleton className="h-7 w-2/3" /></CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-32 w-full" />
            </CardContent>
          </Card>
        )}

        {!loading && error && (
          <Card data-testid="card-shared-error">
            <CardContent className="p-8 text-center space-y-3">
              <AlertCircle className="w-10 h-10 mx-auto text-muted-foreground" aria-hidden="true" />
              <p className="text-base font-medium" data-testid="text-shared-error">{error}</p>
              <p className="text-sm text-muted-foreground">
                Share links remain valid for 30 days. Ask the sender for a fresh link if needed.
              </p>
            </CardContent>
          </Card>
        )}

        {!loading && data && (
          <Card className="public-card" data-testid="card-shared-recording">
            <CardHeader>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                {data.mediaType === "video" ? (
                  <Video className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Mic className="w-4 h-4" aria-hidden="true" />
                )}
                {date && <span data-testid="text-shared-date">{format(date, "MMMM d, yyyy")}</span>}
              </div>
              <CardTitle className="text-2xl" data-testid="text-shared-title">{data.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              {data.hasMedia && data.mediaType === "video" && (
                <video
                  src={mediaSrc}
                  controls
                  className="w-full rounded-md bg-black"
                  data-testid="video-shared-recording"
                />
              )}
              {data.hasMedia && data.mediaType === "audio" && (
                <audio
                  src={mediaSrc}
                  controls
                  className="w-full"
                  data-testid="audio-shared-recording"
                />
              )}

              {data.summary && (
                <div>
                  <h2 className="text-sm font-semibold text-muted-foreground mb-1">Summary</h2>
                  <p className="text-base leading-relaxed" data-testid="text-shared-summary">{data.summary}</p>
                </div>
              )}

              {data.transcription && (
                <div>
                  <h2 className="text-sm font-semibold text-muted-foreground mb-1">Transcript</h2>
                  <p className="text-base leading-relaxed whitespace-pre-wrap" data-testid="text-shared-transcript">
                    {data.transcription}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        )}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
