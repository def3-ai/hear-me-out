import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useAuth } from "@/hooks/use-auth";
import { useInfiniteRecordings, useComments, useCreateComment, useShares, useCreateShare, useDeleteShare, useSearchUsers, useUpdateRecording, useDeleteRecording, useUpdateWaveform, useReanalyzeRecording } from "@/hooks/use-recordings";
import { useTags, useRecordingTags, useSetRecordingTags, useCollections, useAddRecordingToCollection, useRemoveRecordingFromCollection, useBulkTagRecordings, useBulkAddRecordingsToCollection } from "@/hooks/use-tags-collections";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import { Clock, Share2, MessageCircle, Play, Pause, Edit2, Trash2, Send, X, Calendar, History, Search, Filter, Tag, FolderOpen, ChevronDown, Sparkles, Users, MapPin, User, Hash, RotateCcw, Save, CheckCircle, Download, Loader2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSearch, useLocation } from "wouter";
import { PendingUploadsEntryPoint } from "@/components/PendingUploads";
import type { Recording, Tag as TagType, TranscriptSegment } from "@shared/schema";

// Extend the Window interface to include vendor-prefixed AudioContext
interface AudioContextWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

export async function generateWaveformData(audioBase64: string, bars = 60): Promise<number[]> {
  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return generateWaveformDataFromArrayBuffer(bytes.buffer, bars);
}

export async function generateWaveformDataFromUrl(mediaUrl: string, bars = 60): Promise<number[]> {
  const response = await fetch(mediaUrl, { credentials: "same-origin" });
  if (!response.ok) throw new Error("Unable to load audio for waveform");
  return generateWaveformDataFromArrayBuffer(await response.arrayBuffer(), bars);
}

async function generateWaveformDataFromArrayBuffer(bytes: ArrayBuffer, bars: number): Promise<number[]> {
  const AudioContextClass = window.AudioContext ?? (window as AudioContextWindow).webkitAudioContext;
  if (!AudioContextClass) return [];
  const ctx = new AudioContextClass();
  try {
    const buffer = await ctx.decodeAudioData(bytes.slice(0));
    const data = buffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(data.length / bars));
    const result: number[] = [];
    for (let i = 0; i < bars; i++) {
      let sum = 0;
      for (let j = 0; j < blockSize; j++) sum += Math.abs(data[i * blockSize + j]);
      result.push(sum / blockSize);
    }
    const max = Math.max(...result, 0.001);
    return result.map(v => v / max);
  } finally {
    await ctx.close();
  }
}

function WaveformBars({
  recording,
  audioElement,
  isPlaying,
}: {
  recording: Recording;
  audioElement: HTMLAudioElement | null;
  isPlaying: boolean;
}) {
  const updateWaveform = useUpdateWaveform();
  const [bars, setBars] = useState<number[]>([]);
  const [progress, setProgress] = useState(0);
  const BARS = 60;

  useEffect(() => {
    const cached = recording.waveformData as number[] | null;
    if (cached && cached.length > 0) {
      setBars(cached);
      return;
    }
    const audioUrl = recording.audioUrl;
    if (!audioUrl) return;
    generateWaveformDataFromUrl(audioUrl, BARS)
      .then((data) => {
        setBars(data);
        updateWaveform.mutate({ id: recording.id, waveformData: data });
      })
      .catch(() => {});
  }, [recording.id, recording.waveformData, recording.audioUrl]);

  useEffect(() => {
    if (!audioElement) return;
    const onTime = () => {
      const dur = audioElement.duration;
      if (dur && dur > 0) setProgress(audioElement.currentTime / dur);
    };
    audioElement.addEventListener("timeupdate", onTime);
    return () => audioElement.removeEventListener("timeupdate", onTime);
  }, [audioElement]);

  if (bars.length === 0) return null;

  return (
    <div
      className="flex items-end gap-[2px] h-10 w-full overflow-hidden"
      aria-label="Audio waveform"
      role="img"
    >
      {bars.map((amp, i) => {
        const filled = i / BARS <= progress;
        return (
          <div
            key={i}
            className={`flex-1 rounded-sm transition-colors ${filled ? "bg-primary" : "bg-muted-foreground/30"}`}
            style={{ height: `${Math.max(8, amp * 100)}%` }}
          />
        );
      })}
    </div>
  );
}

function CaptionsPanel({
  segments,
  audioElement,
  isPlaying,
}: {
  segments: TranscriptSegment[];
  audioElement: HTMLAudioElement;
  isPlaying: boolean;
}) {
  const [activeIdx, setActiveIdx] = useState(-1);
  const [showCaptions, setShowCaptions] = useState(true);

  useEffect(() => {
    if (!audioElement) return;
    const onTime = () => {
      const t = audioElement.currentTime;
      let found = -1;
      for (let i = 0; i < segments.length; i++) {
        const end = i < segments.length - 1 ? segments[i + 1].start : Infinity;
        if (t >= segments[i].start && t < end) { found = i; break; }
      }
      setActiveIdx(found);
    };
    audioElement.addEventListener("timeupdate", onTime);
    return () => audioElement.removeEventListener("timeupdate", onTime);
  }, [audioElement, segments]);

  if (!showCaptions) {
    return (
      <button
        onClick={() => setShowCaptions(true)}
        className="text-xs text-muted-foreground underline-offset-2 underline hover:text-foreground"
        aria-label="Show captions"
        data-testid="button-show-captions"
      >
        Show captions
      </button>
    );
  }

  const activeText = activeIdx >= 0 ? segments[activeIdx].text : "";

  return (
    <div
      className="relative rounded-md bg-muted/60 border px-4 py-3 min-h-[3rem] flex items-center gap-3"
      role="region"
      aria-live="polite"
      aria-label="Live captions"
      data-testid="captions-panel"
    >
      <p className="text-sm flex-1 leading-relaxed text-foreground">
        {isPlaying && activeText
          ? activeText
          : <span className="text-muted-foreground italic">{isPlaying ? "…" : "Captions will appear while playing"}</span>
        }
      </p>
      <button
        onClick={() => setShowCaptions(false)}
        className="shrink-0 text-muted-foreground hover:text-foreground"
        aria-label="Hide captions"
        data-testid="button-hide-captions"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

/**
 * Parse a transcript that may contain "Speaker N: ..." lines into labelled segments.
 * Returns a React node — either segmented blocks (multi-speaker) or plain text (single speaker).
 */
function parseSpeakerSegments(
  transcript: string,
  speakerMap: Record<string, string> | null,
  speakerNames: Record<string, string>
) {
  if (!speakerMap || Object.keys(speakerMap).length === 0) {
    return <p className="text-sm leading-relaxed whitespace-pre-wrap">{transcript}</p>;
  }
  const lines = transcript.split("\n");
  const speakerRegex = /^(Speaker \d+):\s*(.*)/;
  const segments: { speaker: string; text: string[] }[] = [];

  for (const line of lines) {
    const match = line.match(speakerRegex);
    if (match) {
      segments.push({ speaker: match[1], text: match[2] ? [match[2]] : [] });
    } else if (segments.length > 0 && line.trim()) {
      segments[segments.length - 1].text.push(line.trim());
    }
  }

  if (segments.length === 0) {
    return <p className="text-sm leading-relaxed whitespace-pre-wrap">{transcript}</p>;
  }

  const speakerColors: Record<string, string> = {
    "Speaker 1": "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
    "Speaker 2": "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300",
    "Speaker 3": "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
    "Speaker 4": "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  };

  return (
    <>
      {segments.map((seg, i) => {
        const displayName = speakerNames[seg.speaker] ?? speakerMap[seg.speaker] ?? seg.speaker;
        const colorClass = speakerColors[seg.speaker] || "bg-muted text-muted-foreground";
        return (
          <div key={i} className="flex gap-2.5 items-start" data-testid={`transcript-segment-${i}`}>
            <span className={`shrink-0 mt-0.5 px-2 py-0.5 rounded-full text-xs font-semibold ${colorClass}`}>
              {displayName}
            </span>
            <p className="text-sm leading-relaxed">{seg.text.join(" ")}</p>
          </div>
        );
      })}
    </>
  );
}

type VRow =
  | { kind: "header"; date: string; count: number }
  | { kind: "item"; recording: Recording; isOwner: boolean };

function VirtualizedRecordingList({
  rows,
  onSelect,
  searchQuery,
  selectMode = false,
  selectedIds,
  onToggleChecked,
}: {
  rows: VRow[];
  onSelect: (r: Recording) => void;
  searchQuery: string;
  selectMode?: boolean;
  selectedIds?: Set<number>;
  onToggleChecked?: (id: number) => void;
}) {
  const parentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => {
      const el = parentRef.current?.closest("[data-timeline-scroll]") as HTMLElement | null;
      return el ?? document.scrollingElement as HTMLElement | null;
    },
    estimateSize: (i) => {
      const row = rows[i];
      return row.kind === "header" ? 44 : 156;
    },
    overscan: 5,
  });

  return (
    <div ref={parentRef}>
      <div
        style={{ height: virtualizer.getTotalSize(), position: "relative" }}
      >
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index];
          return (
            <div
              key={item.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${item.start}px)`,
              }}
            >
              {row.kind === "header" ? (
                <div className="flex items-center gap-3 pt-6 pb-2">
                  <div className="w-3 h-3 rounded-full bg-primary" />
                  <h2 className="text-lg font-semibold" data-testid={`text-date-group-${row.date}`}>{row.date}</h2>
                  <Badge variant="secondary" className="text-xs">{row.count}</Badge>
                </div>
              ) : (
                <div className="border-l-2 border-muted ml-1.5 pl-6 pb-4">
                  <RecordingCard
                    recording={row.recording}
                    isOwner={row.isOwner}
                    onSelect={() => onSelect(row.recording)}
                    searchQuery={searchQuery}
                    selectMode={row.isOwner ? selectMode : false}
                    isChecked={selectedIds?.has(row.recording.id) ?? false}
                    onToggleChecked={() => onToggleChecked?.(row.recording.id)}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

interface FilterState {
  q: string;
  from: string;
  to: string;
  mediaType: "" | "audio" | "video";
  tagIds: number[];
  collectionId: number | null;
}

const defaultFilters: FilterState = {
  q: "",
  from: "",
  to: "",
  mediaType: "",
  tagIds: [],
  collectionId: null,
};

function isFiltered(f: FilterState) {
  return f.q !== "" || f.from !== "" || f.to !== "" || f.mediaType !== "" || f.tagIds.length > 0 || f.collectionId !== null;
}

export default function Timeline() {
  const { user, isAuthenticated, login } = useAuth();
  const { toast } = useToast();
  const search = useSearch();
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(search);
  const selectedId = params.get("id");
  const isSharedView = params.get("shared") === "true";
  const urlCollectionId = params.get("collectionId") ? parseInt(params.get("collectionId")!) : null;

  const { data: allTags } = useTags();
  const { data: collections } = useCollections();

  const [filters, setFilters] = useState<FilterState>({
    ...defaultFilters,
    collectionId: urlCollectionId,
  });
  const urlQ = params.get("q") || "";
  const [searchInput, setSearchInput] = useState(urlQ);
  const debouncedSearch = useDebounce(searchInput, 400);
  const [filterOpen, setFilterOpen] = useState(false);

  // Sync URL ?q param into search box (e.g. when navigating via entity chip clicks)
  useEffect(() => {
    if (urlQ !== searchInput) {
      setSearchInput(urlQ);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlQ]);

  useEffect(() => {
    setFilters(f => ({ ...f, q: debouncedSearch }));
  }, [debouncedSearch]);

  useEffect(() => {
    if (urlCollectionId !== null) {
      setFilters(f => ({ ...f, collectionId: urlCollectionId }));
    }
  }, [urlCollectionId]);

  const activeFilters = { ...filters, q: debouncedSearch };
  const hasFilters = isFiltered(activeFilters);

  const urlParams = new URLSearchParams();
  if (activeFilters.q) urlParams.set("q", activeFilters.q);
  if (activeFilters.from) urlParams.set("from", activeFilters.from);
  if (activeFilters.to) urlParams.set("to", activeFilters.to);
  if (activeFilters.mediaType) urlParams.set("mediaType", activeFilters.mediaType);
  activeFilters.tagIds.forEach(id => urlParams.append("tagIds", String(id)));
  if (activeFilters.collectionId) urlParams.set("collectionId", String(activeFilters.collectionId));
  const queryString = urlParams.toString();
  const queryUrl = `/api/recordings${queryString ? `?${queryString}` : ""}`;

  const { data: infiniteData, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteRecordings(queryUrl);

  const recordings = {
    my: infiniteData?.pages.flatMap(p => p.my) ?? [],
    shared: infiniteData?.pages[0]?.shared ?? [],
  };

  const [selectedRecording, setSelectedRecording] = useState<Recording | null>(null);
  const [activeTab, setActiveTab] = useState("my");

  // Bulk-select state for assigning tags / collections to many recordings at once.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const toggleSelected = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const exitSelectMode = () => { setSelectMode(false); setSelectedIds(new Set()); };
  const bulkTag = useBulkTagRecordings();
  const bulkAddToCollection = useBulkAddRecordingsToCollection();

  // Infinite scroll sentinel
  const loadMoreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!loadMoreRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage) {
          fetchNextPage();
        }
      },
      { threshold: 0.1 }
    );
    observer.observe(loadMoreRef.current);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  // Search input ref for "/" shortcut
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Keyboard navigation for recordings list
  const visibleRecordings = activeTab === "my" ? recordings.my : recordings.shared;
  const selectedIndex = selectedRecording
    ? visibleRecordings.findIndex(r => r.id === selectedRecording.id)
    : -1;

  useKeyboardShortcuts([
    {
      key: "/",
      description: "Focus search",
      handler: () => searchInputRef.current?.focus(),
    },
    {
      key: "j",
      description: "Next recording",
      handler: () => {
        const next = visibleRecordings[selectedIndex + 1];
        if (next) setSelectedRecording(next);
        else if (selectedIndex === -1 && visibleRecordings.length > 0) setSelectedRecording(visibleRecordings[0]);
      },
    },
    {
      key: "k",
      description: "Previous recording",
      handler: () => {
        const prev = visibleRecordings[selectedIndex - 1];
        if (prev) setSelectedRecording(prev);
      },
    },
    {
      key: "Escape",
      description: "Close recording",
      handler: () => setSelectedRecording(null),
      ignoreInInput: false,
    },
  ]);

  useEffect(() => {
    const allRecordings = [...(recordings.my || []), ...(recordings.shared || [])];
    if (selectedId && allRecordings.length > 0) {
      const found = allRecordings.find(r => r.id === parseInt(selectedId));
      if (found) {
        setSelectedRecording(found);
        if (isSharedView) setActiveTab("shared");
      }
    }
  }, [selectedId, isSharedView, infiniteData]);

  // Keep the open dialog in sync with the latest recordings cache so that
  // mutations (re-analyze, edit, tags) refresh the visible content without
  // needing the user to close and reopen the dialog.
  useEffect(() => {
    if (!selectedRecording || !recordings) return;
    const allRecordings = [...(recordings.my || []), ...(recordings.shared || [])];
    const fresh = allRecordings.find(r => r.id === selectedRecording.id);
    if (fresh && fresh !== selectedRecording) {
      setSelectedRecording(fresh);
    }
  }, [recordings, selectedRecording]);

  const activeCollectionName = activeFilters.collectionId
    ? collections?.find(c => c.id === activeFilters.collectionId)?.name
    : null;

  const clearFilter = (key: keyof FilterState) => {
    setFilters(f => ({ ...f, [key]: key === "tagIds" ? [] : key === "collectionId" ? null : "" }));
    if (key === "q") setSearchInput("");
    if (key === "collectionId" && urlCollectionId) {
      setLocation("/timeline");
    }
  };

  const clearAllFilters = () => {
    setFilters(defaultFilters);
    setSearchInput("");
    if (urlCollectionId) setLocation("/timeline");
  };

  const myRecordings = recordings?.my || [];
  const sharedRecordings = recordings?.shared || [];

  const groupByDate = (recs: Recording[]) => {
    const groups: { [key: string]: Recording[] } = {};
    recs.forEach(r => {
      const date = r.storyDate ? format(new Date(r.storyDate), "MMMM yyyy") : "No Date";
      if (!groups[date]) groups[date] = [];
      groups[date].push(r);
    });
    return groups;
  };

  const myGroups = groupByDate(myRecordings);
  const sharedGroups = groupByDate(sharedRecordings);

  // Build flat virtual rows: interleaved date-headers + recording items
  type VRow =
    | { kind: "header"; date: string; count: number }
    | { kind: "item"; recording: Recording; isOwner: boolean };

  const myVRows = useMemo<VRow[]>(() => {
    const rows: VRow[] = [];
    for (const [date, recs] of Object.entries(myGroups)) {
      rows.push({ kind: "header", date, count: recs.length });
      for (const r of recs) rows.push({ kind: "item", recording: r, isOwner: true });
    }
    return rows;
  }, [myGroups]);

  const sharedVRows = useMemo<VRow[]>(() => {
    const rows: VRow[] = [];
    for (const [date, recs] of Object.entries(sharedGroups)) {
      rows.push({ kind: "header", date, count: recs.length });
      for (const r of recs) rows.push({ kind: "item", recording: r, isOwner: false });
    }
    return rows;
  }, [sharedGroups]);

  // Auth initially loads as unauthenticated. All hooks must run before this
  // return so resolving the session cannot change the hook order.
  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <History className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Your Memory Timeline</h2>
        <p className="text-muted-foreground mb-6">Sign in to view your memories</p>
        <Button size="lg" onClick={() => login()} data-testid="button-login-timeline">Sign In</Button>
      </div>
    );
  }

  const activeTagChips = activeFilters.tagIds.map(id => allTags?.find(t => t.id === id)).filter(Boolean) as TagType[];

  return (
    <div className="flex-1 overflow-auto" data-timeline-scroll>
      <div className="p-6 space-y-5">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
            <History className="w-5 h-5 text-muted-foreground" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">
            {activeCollectionName ? activeCollectionName : "Timeline"}
          </h1>
          <div className="sm:ml-auto">
            <PendingUploadsEntryPoint />
          </div>
        </div>

        {/* Search + Filter bar */}
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              ref={searchInputRef}
              className="pl-9"
              placeholder="Search title, transcript... (Press / to focus)"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              aria-label="Search recordings"
              data-testid="input-search"
            />
            {searchInput && (
              <button
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => { setSearchInput(""); setFilters(f => ({ ...f, q: "" })); }}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <Button
            variant={selectMode ? "default" : "outline"}
            className="gap-2 shrink-0"
            onClick={() => { if (selectMode) exitSelectMode(); else setSelectMode(true); }}
            data-testid="button-toggle-select-mode"
          >
            <CheckCircle className="w-4 h-4" />
            {selectMode ? "Done" : "Select"}
          </Button>
          <Popover open={filterOpen} onOpenChange={setFilterOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" className="gap-2 shrink-0" data-testid="button-filter">
                <Filter className="w-4 h-4" />
                Filter
                {hasFilters && !activeFilters.q && <Badge className="ml-1 px-1.5 py-0 text-xs">Active</Badge>}
                <ChevronDown className="w-3 h-3" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 space-y-4" align="end">
              <p className="font-medium text-sm">Filters</p>

              <div className="space-y-2">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Date Range</p>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <label className="text-xs text-muted-foreground">From</label>
                    <Input
                      type="date"
                      value={filters.from}
                      onChange={e => setFilters(f => ({ ...f, from: e.target.value }))}
                      data-testid="input-filter-from"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="text-xs text-muted-foreground">To</label>
                    <Input
                      type="date"
                      value={filters.to}
                      onChange={e => setFilters(f => ({ ...f, to: e.target.value }))}
                      data-testid="input-filter-to"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Media Type</p>
                <div className="flex gap-2">
                  {(["", "audio", "video"] as const).map(mt => (
                    <Button
                      key={mt}
                      size="sm"
                      variant={filters.mediaType === mt ? "default" : "outline"}
                      onClick={() => setFilters(f => ({ ...f, mediaType: mt }))}
                      data-testid={`button-mediatype-${mt || "all"}`}
                    >
                      {mt === "" ? "All" : mt.charAt(0).toUpperCase() + mt.slice(1)}
                    </Button>
                  ))}
                </div>
              </div>

              {allTags && allTags.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Tags</p>
                  <div className="flex flex-wrap gap-1.5">
                    {allTags.map(tag => {
                      const active = filters.tagIds.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          onClick={() => setFilters(f => ({
                            ...f,
                            tagIds: active ? f.tagIds.filter(id => id !== tag.id) : [...f.tagIds, tag.id]
                          }))}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${active ? "bg-primary text-primary-foreground border-primary" : "border-border hover:border-primary/50"}`}
                          data-testid={`button-tag-filter-${tag.id}`}
                        >
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: tag.color }} />
                          {tag.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {collections && collections.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Collection</p>
                  <div className="flex flex-wrap gap-1.5">
                    {collections.map(col => {
                      const active = filters.collectionId === col.id;
                      return (
                        <button
                          key={col.id}
                          onClick={() => {
                            setFilters(f => ({ ...f, collectionId: active ? null : col.id }));
                            if (urlCollectionId && active) setLocation("/timeline");
                          }}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${active ? "bg-primary text-primary-foreground border-primary" : "border-border hover:border-primary/50"}`}
                          data-testid={`button-collection-filter-${col.id}`}
                        >
                          <FolderOpen className="w-3 h-3" />
                          {col.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {hasFilters && (
                <Button variant="ghost" size="sm" className="w-full" onClick={() => { clearAllFilters(); setFilterOpen(false); }} data-testid="button-clear-filters">
                  Clear all filters
                </Button>
              )}
            </PopoverContent>
          </Popover>
        </div>

        {/* Active filter chips */}
        {hasFilters && (
          <div className="flex flex-wrap gap-2 items-center" data-testid="active-filters">
            {activeFilters.q && (
              <Badge variant="secondary" className="gap-1 pr-1">
                Search: "{activeFilters.q}"
                <button onClick={() => clearFilter("q")} data-testid="chip-clear-q"><X className="w-3 h-3" /></button>
              </Badge>
            )}
            {activeFilters.from && (
              <Badge variant="secondary" className="gap-1 pr-1">
                From: {activeFilters.from}
                <button onClick={() => clearFilter("from")} data-testid="chip-clear-from"><X className="w-3 h-3" /></button>
              </Badge>
            )}
            {activeFilters.to && (
              <Badge variant="secondary" className="gap-1 pr-1">
                To: {activeFilters.to}
                <button onClick={() => clearFilter("to")} data-testid="chip-clear-to"><X className="w-3 h-3" /></button>
              </Badge>
            )}
            {activeFilters.mediaType && (
              <Badge variant="secondary" className="gap-1 pr-1">
                {activeFilters.mediaType}
                <button onClick={() => clearFilter("mediaType")} data-testid="chip-clear-mediatype"><X className="w-3 h-3" /></button>
              </Badge>
            )}
            {activeTagChips.map(tag => (
              <Badge key={tag.id} variant="secondary" className="gap-1 pr-1">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: tag.color }} />
                {tag.name}
                <button onClick={() => setFilters(f => ({ ...f, tagIds: f.tagIds.filter(id => id !== tag.id) }))} data-testid={`chip-clear-tag-${tag.id}`}><X className="w-3 h-3" /></button>
              </Badge>
            ))}
            {activeCollectionName && (
              <Badge variant="secondary" className="gap-1 pr-1">
                <FolderOpen className="w-3 h-3" />
                {activeCollectionName}
                <button onClick={() => clearFilter("collectionId")} data-testid="chip-clear-collection"><X className="w-3 h-3" /></button>
              </Badge>
            )}
            <button className="text-xs text-muted-foreground hover:text-foreground underline" onClick={clearAllFilters} data-testid="button-clear-all-chips">
              Clear all
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="space-y-4">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-36 w-full" />)}
          </div>
        ) : hasFilters ? (
          // Filtered view — tags/collection filters are user-owned concepts so only owned recordings match;
          // for q/date/mediaType filters, include shared recordings that also match.
          (() => {
            const ownershipFiltersActive = activeFilters.tagIds.length > 0 || activeFilters.collectionId !== null;
            const allFiltered = ownershipFiltersActive
              ? myRecordings
              : [
                  ...myRecordings,
                  ...sharedRecordings.filter(s => !myRecordings.find(m => m.id === s.id)),
                ];
            return allFiltered.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="p-8 text-center">
                  <Search className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
                  <p className="font-medium mb-1">No recordings found</p>
                  <p className="text-sm text-muted-foreground">Try adjusting your search or filters</p>
                  <Button variant="outline" size="sm" className="mt-4" onClick={clearAllFilters} data-testid="button-clear-empty-state">
                    Clear filters
                  </Button>
                </CardContent>
              </Card>
            ) : (() => {
              const filteredVRows: VRow[] = allFiltered.map(r => ({
                kind: "item",
                recording: r,
                isOwner: r.ownerId === user?.id,
              }));
              return (
                <div>
                  <p className="text-sm text-muted-foreground mb-3">
                    {allFiltered.length} result{allFiltered.length !== 1 ? "s" : ""}
                  </p>
                  <VirtualizedRecordingList
                    rows={filteredVRows}
                    onSelect={setSelectedRecording}
                    searchQuery={activeFilters.q}
                    selectMode={selectMode}
                    selectedIds={selectedIds}
                    onToggleChecked={toggleSelected}
                  />
                </div>
              );
            })();
          })()
        ) : (
          // Normal tabs view
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="my" data-testid="tab-my-recordings">
                My Recordings ({myRecordings.length})
              </TabsTrigger>
              <TabsTrigger value="shared" data-testid="tab-shared">
                Shared ({sharedRecordings.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="my" className="mt-6">
              {myRecordings.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="p-8 text-center">
                    <Clock className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
                    <p className="text-muted-foreground">No recordings yet. Start by recording a memory!</p>
                  </CardContent>
                </Card>
              ) : (
                <VirtualizedRecordingList
                  rows={myVRows}
                  onSelect={setSelectedRecording}
                  searchQuery=""
                  selectMode={selectMode}
                  selectedIds={selectedIds}
                  onToggleChecked={toggleSelected}
                />
              )}
            </TabsContent>

            <TabsContent value="shared" className="mt-6">
              {sharedRecordings.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="p-8 text-center">
                    <Share2 className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
                    <p className="text-muted-foreground">No recordings shared with you yet.</p>
                  </CardContent>
                </Card>
              ) : (
                <VirtualizedRecordingList
                  rows={sharedVRows}
                  onSelect={setSelectedRecording}
                  searchQuery=""
                />
              )}
            </TabsContent>
          </Tabs>
        )}
      </div>

      {/* Infinite scroll sentinel — always active */}
      <div ref={loadMoreRef} className="flex justify-center py-4">
        {isFetchingNextPage && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite" aria-label="Loading more recordings">
            <span className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" aria-hidden="true" />
            Loading more…
          </div>
        )}
        {!hasNextPage && recordings.my.length > 0 && !isFetchingNextPage && (
          <p className="text-xs text-muted-foreground py-2">All recordings loaded</p>
        )}
      </div>

      {selectedRecording && (
        <RecordingDetailDialog
          recording={selectedRecording}
          isOwner={selectedRecording.ownerId === user?.id}
          onClose={() => setSelectedRecording(null)}
        />
      )}

      {selectMode && selectedIds.size > 0 && (
        <BulkActionBar
          count={selectedIds.size}
          tags={allTags || []}
          collections={collections || []}
          onApplyTags={async (tagIds) => {
            const ids = Array.from(selectedIds);
            try {
              await bulkTag.mutateAsync({ recordingIds: ids, tagIds });
              toast({ title: "Tags applied", description: `Updated ${ids.length} recording${ids.length !== 1 ? "s" : ""}.` });
              exitSelectMode();
            } catch {
              toast({ title: "Couldn't apply tags", variant: "destructive" });
            }
          }}
          onApplyCollection={async (collectionId) => {
            const ids = Array.from(selectedIds);
            try {
              await bulkAddToCollection.mutateAsync({ collectionId, recordingIds: ids });
              toast({ title: "Added to collection", description: `Added ${ids.length} recording${ids.length !== 1 ? "s" : ""}.` });
              exitSelectMode();
            } catch {
              toast({ title: "Couldn't update collection", variant: "destructive" });
            }
          }}
          onCancel={exitSelectMode}
          isPending={bulkTag.isPending || bulkAddToCollection.isPending}
        />
      )}
    </div>
  );
}

function BulkActionBar({
  count,
  tags,
  collections,
  onApplyTags,
  onApplyCollection,
  onCancel,
  isPending,
}: {
  count: number;
  tags: TagType[];
  collections: { id: number; name: string }[];
  onApplyTags: (tagIds: number[]) => void | Promise<void>;
  onApplyCollection: (collectionId: number) => void | Promise<void>;
  onCancel: () => void;
  isPending: boolean;
}) {
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [collectionPickerOpen, setCollectionPickerOpen] = useState(false);
  const [pickedTagIds, setPickedTagIds] = useState<Set<number>>(new Set());

  const togglePicked = (id: number) => {
    setPickedTagIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40" data-testid="bar-bulk-actions">
      <div className="flex items-center gap-2 bg-background border rounded-full shadow-lg px-3 py-2">
        <span className="text-sm font-medium px-2" data-testid="text-bulk-count">
          {count} selected
        </span>

        <Popover open={tagPickerOpen} onOpenChange={(open) => { setTagPickerOpen(open); if (open) setPickedTagIds(new Set()); }}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" className="gap-1.5" disabled={isPending || tags.length === 0} data-testid="button-bulk-add-tag">
              <Tag className="w-3.5 h-3.5" />
              Add tag
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-3" align="center" side="top">
            <p className="text-xs text-muted-foreground">Tags will be added to all selected recordings.</p>
            <div className="flex flex-wrap gap-1.5 max-h-48 overflow-auto">
              {tags.map(tag => {
                const active = pickedTagIds.has(tag.id);
                return (
                  <button
                    key={tag.id}
                    onClick={() => togglePicked(tag.id)}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${active ? "bg-primary text-primary-foreground border-primary" : "border-border hover:border-primary/50"}`}
                    data-testid={`button-bulk-pick-tag-${tag.id}`}
                  >
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: tag.color }} />
                    {tag.name}
                  </button>
                );
              })}
            </div>
            <Button
              size="sm"
              className="w-full"
              disabled={pickedTagIds.size === 0 || isPending}
              onClick={async () => {
                await onApplyTags(Array.from(pickedTagIds));
                setTagPickerOpen(false);
              }}
              data-testid="button-bulk-apply-tags"
            >
              Apply to {count}
            </Button>
          </PopoverContent>
        </Popover>

        <Popover open={collectionPickerOpen} onOpenChange={setCollectionPickerOpen}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" className="gap-1.5" disabled={isPending || collections.length === 0} data-testid="button-bulk-add-collection">
              <FolderOpen className="w-3.5 h-3.5" />
              Add to collection
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-1" align="center" side="top">
            <p className="text-xs text-muted-foreground px-1 pb-1">Pick a collection</p>
            <div className="max-h-56 overflow-auto space-y-1">
              {collections.map(col => (
                <button
                  key={col.id}
                  onClick={async () => {
                    await onApplyCollection(col.id);
                    setCollectionPickerOpen(false);
                  }}
                  disabled={isPending}
                  className="w-full text-left flex items-center gap-2 px-2 py-1.5 text-sm rounded hover-elevate"
                  data-testid={`button-bulk-pick-collection-${col.id}`}
                >
                  <FolderOpen className="w-3.5 h-3.5 text-muted-foreground" />
                  {col.name}
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>

        <Button size="sm" variant="ghost" onClick={onCancel} disabled={isPending} data-testid="button-bulk-cancel">
          <X className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

function highlightMatch(text: string, query: string) {
  if (!query.trim()) return <span>{text}</span>;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="bg-yellow-200 dark:bg-yellow-800 rounded-sm px-0.5">{part}</mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

function formatSegmentTime(secs: number) {
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function vttTime(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = (secs % 60).toFixed(3).padStart(6, "0");
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${s}`;
}

function generateVTT(segments: TranscriptSegment[]): string {
  const lines: string[] = ["WEBVTT", ""];
  segments.forEach((seg, i) => {
    const start = vttTime(seg.start);
    const endSecs = i < segments.length - 1 ? segments[i + 1].start : seg.start + 30;
    const end = vttTime(endSecs);
    lines.push(`${start} --> ${end}`);
    lines.push(Array.isArray(seg.text) ? seg.text.join(" ") : String(seg.text));
    lines.push("");
  });
  return lines.join("\n");
}

/**
 * Parse transcriptEdited: if it's a JSON array of strings matching segmentCount,
 * treat it as per-segment edits; otherwise treat as plain text.
 */
function parseEditedTranscript(
  edited: string | null | undefined,
  segmentCount: number
): { isSegmented: boolean; segmentTexts: string[] | null; plainText: string | null } {
  if (edited == null) return { isSegmented: false, segmentTexts: null, plainText: null };
  try {
    const arr: unknown = JSON.parse(edited);
    if (
      Array.isArray(arr) &&
      arr.length === segmentCount &&
      arr.every((s): s is string => typeof s === "string")
    ) {
      return { isSegmented: true, segmentTexts: arr, plainText: arr.join(" ") };
    }
  } catch {
    // not JSON — treat as plain text
  }
  return { isSegmented: false, segmentTexts: null, plainText: edited };
}

function TranscriptEditor({
  recording,
  audioElement,
  isOwner,
}: {
  recording: Recording;
  audioElement: HTMLAudioElement | null;
  isOwner: boolean;
}) {
  const { toast } = useToast();
  const updateRecording = useUpdateRecording();

  const segments = recording.transcriptSegments as TranscriptSegment[] | null;
  const hasSegments = segments != null && segments.length > 0;

  const [localTranscriptEdited, setLocalTranscriptEdited] = useState<string | null>(
    recording.transcriptEdited ?? null
  );
  const [localEditedAt, setLocalEditedAt] = useState<Date | null>(
    recording.transcriptEditedAt ? new Date(recording.transcriptEditedAt) : null
  );

  const hasEdits = localTranscriptEdited != null;

  const editedInfo = parseEditedTranscript(
    localTranscriptEdited,
    segments?.length ?? 0
  );

  const baseTranscript = recording.transcriptOriginal ?? recording.transcription ?? "";
  const displayText = editedInfo.plainText ?? baseTranscript;

  const [isEditMode, setIsEditMode] = useState(false);
  const [segmentEdits, setSegmentEdits] = useState<string[]>([]);
  const [plainEdit, setPlainEdit] = useState(displayText);
  const [activeSegmentIdx, setActiveSegmentIdx] = useState(-1);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    const edited = recording.transcriptEdited ?? null;
    setLocalTranscriptEdited(edited);
    setLocalEditedAt(recording.transcriptEditedAt ? new Date(recording.transcriptEditedAt) : null);
    const info = parseEditedTranscript(edited, segments?.length ?? 0);
    setPlainEdit(info.plainText ?? (recording.transcriptOriginal ?? recording.transcription ?? ""));
    setIsEditMode(false);
    setIsDirty(false);
    setActiveSegmentIdx(-1);
  }, [recording.id, recording.transcription, recording.transcriptOriginal, recording.transcriptEdited]);

  useEffect(() => {
    if (!audioElement || !hasSegments || !segments) return;
    const handleTimeUpdate = () => {
      const t = audioElement.currentTime;
      let found = -1;
      for (let i = 0; i < segments.length; i++) {
        if (t >= segments[i].start && (i === segments.length - 1 || t < segments[i + 1].start)) {
          found = i;
          break;
        }
      }
      setActiveSegmentIdx(found);
    };
    audioElement.addEventListener("timeupdate", handleTimeUpdate);
    return () => audioElement.removeEventListener("timeupdate", handleTimeUpdate);
  }, [audioElement, hasSegments, segments]);

  const handleEnterEditMode = () => {
    if (hasSegments && segments) {
      setSegmentEdits(editedInfo.segmentTexts ?? segments.map(s => s.text));
    }
    setPlainEdit(editedInfo.plainText ?? baseTranscript);
    setIsEditMode(true);
    setIsDirty(false);
  };

  const handleSegmentTextChange = (idx: number, value: string) => {
    setSegmentEdits(prev => {
      const next = [...prev];
      next[idx] = value;
      return next;
    });
    setIsDirty(true);
  };

  const handleSave = async () => {
    const serialized = hasSegments ? JSON.stringify(segmentEdits) : plainEdit;
    await updateRecording.mutateAsync({ id: recording.id, transcriptEdited: serialized });
    setLocalTranscriptEdited(serialized);
    setLocalEditedAt(new Date());
    setIsDirty(false);
    setIsEditMode(false);
    toast({ title: "Transcript saved" });
  };

  const handleRevert = async () => {
    if (!confirm("Revert to the original Whisper transcript? Your edits will be lost.")) return;
    await updateRecording.mutateAsync({ id: recording.id, transcriptEdited: null });
    setLocalTranscriptEdited(null);
    setLocalEditedAt(null);
    setIsEditMode(false);
    setIsDirty(false);
    toast({ title: "Transcript reverted to original" });
  };

  const handleCancelEdit = () => {
    setIsEditMode(false);
    setIsDirty(false);
  };

  useKeyboardShortcuts([
    {
      key: "s",
      ctrl: true,
      description: "Save transcript",
      handler: () => { if (isEditMode && isDirty) handleSave(); },
      ignoreInInput: false,
    },
  ]);

  const handleSegmentClick = (seg: TranscriptSegment) => {
    if (!audioElement || isEditMode) return;
    audioElement.currentTime = seg.start;
    audioElement.play().catch(() => {});
  };

  const hasTranscript = !!(recording.transcriptOriginal ?? recording.transcription);

  if (!hasTranscript && recording.processingStatus === "processing") {
    return <p className="text-sm text-muted-foreground italic">Transcribing your recording...</p>;
  }

  if (!hasTranscript) {
    return <p className="text-sm text-muted-foreground italic">No transcription available</p>;
  }

  return (
    <div className="space-y-2" data-testid="transcript-editor">
      <div className="flex items-center justify-between">
        <h4 className="font-medium text-sm">Transcription</h4>
        <div className="flex items-center gap-1">
          {hasEdits && !isEditMode && (
            <Badge variant="secondary" className="text-xs gap-1">
              <CheckCircle className="w-3 h-3" />
              Edited {localEditedAt ? format(localEditedAt, "MMM d") : ""}
            </Badge>
          )}
          {isOwner && !isEditMode && (
            <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={handleEnterEditMode} data-testid="button-edit-transcript">
              <Edit2 className="w-3 h-3" />
              Edit
            </Button>
          )}
          {isOwner && hasEdits && !isEditMode && (
            <Button size="sm" variant="ghost" className="h-7 text-xs gap-1 text-muted-foreground" onClick={handleRevert} disabled={updateRecording.isPending} data-testid="button-revert-transcript">
              <RotateCcw className="w-3 h-3" />
              Revert
            </Button>
          )}
        </div>
      </div>

      {isEditMode ? (
        <div className="space-y-3">
          {hasSegments && segments ? (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {segments.map((seg, i) => (
                <div key={i} className="flex gap-2 items-start" data-testid={`edit-segment-${i}`}>
                  <span className="shrink-0 mt-2 text-[10px] text-muted-foreground font-mono bg-muted px-1 rounded">
                    {formatSegmentTime(seg.start)}
                  </span>
                  <Textarea
                    value={segmentEdits[i] ?? seg.text}
                    onChange={e => handleSegmentTextChange(i, e.target.value)}
                    rows={2}
                    className="flex-1 text-sm resize-none"
                    data-testid={`textarea-segment-${i}`}
                  />
                </div>
              ))}
            </div>
          ) : (
            <Textarea
              value={plainEdit}
              onChange={e => { setPlainEdit(e.target.value); setIsDirty(true); }}
              rows={6}
              className="text-sm"
              data-testid="textarea-edit-transcript"
            />
          )}
          <div className="flex gap-2 flex-wrap">
            <Button size="sm" onClick={handleSave} disabled={updateRecording.isPending || !isDirty} data-testid="button-save-transcript">
              <Save className="w-3 h-3 mr-1" />
              Save
            </Button>
            <Button size="sm" variant="outline" onClick={handleCancelEdit} data-testid="button-cancel-transcript-edit">
              Cancel
            </Button>
            {hasEdits && (
              <Button size="sm" variant="ghost" className="text-muted-foreground ml-auto" onClick={handleRevert} disabled={updateRecording.isPending} data-testid="button-revert-transcript-edit">
                <RotateCcw className="w-3 h-3 mr-1" />
                Revert to original
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="p-3 bg-muted/50 rounded-lg space-y-1.5" data-testid="text-transcription">
          {hasSegments && segments ? (
            <>
              {segments.map((seg, i) => {
                const text = editedInfo.segmentTexts?.[i] ?? seg.text;
                return (
                  <button
                    key={i}
                    onClick={() => handleSegmentClick(seg)}
                    className={`w-full text-left flex gap-2 items-start rounded-md px-2 py-1.5 transition-colors group ${
                      activeSegmentIdx === i
                        ? "bg-primary/10 border border-primary/20"
                        : audioElement ? "hover:bg-muted cursor-pointer" : "cursor-default"
                    }`}
                    data-testid={`segment-${i}`}
                    title={audioElement ? `Jump to ${formatSegmentTime(seg.start)}` : undefined}
                  >
                    <span className={`shrink-0 mt-0.5 text-[10px] font-mono px-1 rounded ${
                      activeSegmentIdx === i ? "bg-primary text-primary-foreground" : "bg-muted-foreground/20 text-muted-foreground group-hover:bg-muted-foreground/30"
                    }`}>
                      {formatSegmentTime(seg.start)}
                    </span>
                    <span className="text-sm leading-relaxed">{text}</span>
                  </button>
                );
              })}
              {audioElement && (
                <p className="text-[10px] text-muted-foreground pt-1 pl-1">Click any segment to jump to that point in the audio</p>
              )}
            </>
          ) : (
            <p className="text-sm leading-relaxed whitespace-pre-wrap">{displayText}</p>
          )}
        </div>
      )}
    </div>
  );
}

function RecordingCard({ recording, isOwner, onSelect, searchQuery, selectMode, isChecked, onToggleChecked }: { 
  recording: Recording; 
  isOwner: boolean;
  onSelect: () => void;
  searchQuery: string;
  selectMode: boolean;
  isChecked: boolean;
  onToggleChecked: () => void;
}) {
  const { data: tags } = useRecordingTags(recording.id);
  const isBackdated = recording.storyDate && 
    new Date(recording.storyDate).toDateString() !== new Date(recording.recordedAt).toDateString();

  const displayTitle = recording.title && recording.title !== "Untitled Recording" && recording.title !== "Untitled Video"
    ? recording.title
    : (recording.aiTitle || recording.title || "Untitled");

  const snippet = recording.aiSummary || recording.summary || (recording.transcription ? recording.transcription.slice(0, 200) : null);

  // In select mode, owned cards toggle their checkbox on click instead of
  // opening the detail dialog. Shared (non-owned) recordings can't be
  // bulk-tagged/collected (see backend ownership check), so they fall back
  // to the normal click-to-open behavior even while select mode is on.
  const cardClick = () => {
    if (selectMode && isOwner) {
      onToggleChecked();
    } else {
      onSelect();
    }
  };

  return (
    <Card className="hover-elevate cursor-pointer" onClick={cardClick} data-testid={`card-recording-${recording.id}`}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-4">
          {selectMode && isOwner && (
            <div className="pt-1" onClick={e => e.stopPropagation()}>
              <Checkbox
                checked={isChecked}
                onCheckedChange={() => onToggleChecked()}
                data-testid={`checkbox-select-${recording.id}`}
              />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-medium" data-testid={`text-recording-title-${recording.id}`}>
                {searchQuery ? highlightMatch(displayTitle, searchQuery) : displayTitle}
              </h3>
              {recording.aiTitle && !recording.title || (recording.title === "Untitled Recording" || recording.title === "Untitled Video") ? (
                <Sparkles className="w-3 h-3 text-primary/60" />
              ) : null}
              {isBackdated && (
                <Badge variant="outline" className="text-xs">Backdated</Badge>
              )}
              {recording.processingStatus === "complete" ? (
                <Badge variant="secondary" className="text-xs">Ready</Badge>
              ) : recording.processingStatus === "failed" ? (
                <Badge variant="destructive" className="text-xs">Failed</Badge>
              ) : (
                <Badge variant="secondary" className="text-xs">Processing</Badge>
              )}
              {recording.mediaType === "video" && (
                <Badge variant="outline" className="text-xs">Video</Badge>
              )}
            </div>
            {snippet && (
              <p className="text-sm text-muted-foreground line-clamp-2 mt-2" data-testid={`text-snippet-${recording.id}`}>
                {searchQuery ? highlightMatch(snippet, searchQuery) : snippet}
              </p>
            )}
            {tags && tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {tags.map(tag => (
                  <span
                    key={tag.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"
                    style={{ backgroundColor: tag.color + "22", color: tag.color }}
                    data-testid={`tag-chip-${tag.id}`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tag.color }} />
                    {tag.name}
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                {recording.storyDate 
                  ? format(new Date(recording.storyDate), "MMM d, yyyy")
                  : format(new Date(recording.recordedAt), "MMM d, yyyy")
                }
              </span>
              {recording.visibility === "shared" && (
                <span className="flex items-center gap-1.5">
                  <Share2 className="w-3.5 h-3.5" />
                  Shared
                </span>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function RecordingDetailDialog({ recording, isOwner, onClose }: {
  recording: Recording;
  isOwner: boolean;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const { data: comments } = useComments(recording.id);
  const { data: shares } = useShares(recording.id);
  const { data: recordingTags } = useRecordingTags(recording.id);
  const { data: allTags } = useTags();
  const { data: collections } = useCollections();
  const createComment = useCreateComment();
  const updateRecording = useUpdateRecording();
  const deleteRecording = useDeleteRecording();
  const reanalyzeRecording = useReanalyzeRecording();
  const setRecordingTags = useSetRecordingTags();
  const addToCollection = useAddRecordingToCollection();
  const removeFromCollection = useRemoveRecordingFromCollection();
  
  const [newComment, setNewComment] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(recording.title || "");
  const [editDate, setEditDate] = useState(recording.storyDate ? format(new Date(recording.storyDate), "yyyy-MM-dd") : "");
  const [editAiSummary, setEditAiSummary] = useState(recording.aiSummary || "");
  const [showShareDialog, setShowShareDialog] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [vttUrl, setVttUrl] = useState<string | null>(null);
  const [showTagPanel, setShowTagPanel] = useState(false);
  const [showCollectionPanel, setShowCollectionPanel] = useState(false);

  // Speaker map state — keyed by original label, value is the user-editable display name
  // speakerMap is a jsonb column so it is already a parsed object (or null)
  const parsedSpeakerMap: Record<string, string> | null = recording.speakerMap ?? null;
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>(parsedSpeakerMap || {});
  const [editingSpeakers, setEditingSpeakers] = useState(false);

  // entities is a jsonb column so it is already a parsed object (or null)
  const parsedEntities = recording.entities ?? null;

  const handleEntityClick = (entity: string, type: "people" | "places" | "dates") => {
    onClose();
    setLocation(`/timeline?q=${encodeURIComponent(entity)}`);
  };

  const handleSaveSpeakers = async () => {
    await updateRecording.mutateAsync({ id: recording.id, speakerMap: JSON.stringify(speakerNames) });
    setEditingSpeakers(false);
    toast({ title: "Speaker names saved" });
  };

  useEffect(() => {
    if (recording.mediaType === "video") {
      // Video: use videoRef element — no Audio() object needed
      const segs = recording.transcriptSegments as TranscriptSegment[] | null;
      if (segs && segs.length > 0) {
        const blob = new Blob([generateVTT(segs)], { type: "text/vtt" });
        const url = URL.createObjectURL(blob);
        setVttUrl(url);
        return () => URL.revokeObjectURL(url);
      }
      return;
    }
    const mediaUrl = recording.audioUrl;
    if (mediaUrl) {
      const audio = new Audio(mediaUrl);
      audio.onended = () => setIsPlaying(false);
      setAudioElement(audio);
      return () => audio.pause();
    }
  }, [recording.audioUrl, recording.videoUrl, recording.mediaType, recording.transcriptSegments]);

  const togglePlay = () => {
    if (recording.mediaType === "video") {
      const vid = videoRef.current;
      if (!vid) return;
      if (isPlaying) { vid.pause(); } else { vid.play(); }
      setIsPlaying(!isPlaying);
      return;
    }
    if (!audioElement) return;
    if (isPlaying) {
      audioElement.pause();
    } else {
      audioElement.play();
    }
    setIsPlaying(!isPlaying);
  };

  // Space bar plays/pauses while the dialog is open (but not when focused in a text field)
  useKeyboardShortcuts([
    {
      key: " ",
      description: "Play / pause",
      handler: () => togglePlay(),
    },
  ]);

  const handleSaveEdit = async () => {
    await updateRecording.mutateAsync({
      id: recording.id,
      title: editTitle,
      storyDate: editDate || undefined,
      aiSummary: editAiSummary || undefined,
    });
    setIsEditing(false);
    toast({ title: "Recording updated" });
  };

  const handleDelete = async () => {
    if (confirm("Are you sure you want to delete this recording?")) {
      await deleteRecording.mutateAsync(recording.id);
      onClose();
      toast({ title: "Recording deleted" });
    }
  };

  const handleReanalyze = async () => {
    try {
      await reanalyzeRecording.mutateAsync(recording.id);
      toast({ title: "AI analysis refreshed" });
    } catch (err: any) {
      toast({
        title: "Re-analysis failed",
        description: err?.message || "Please try again in a moment.",
        variant: "destructive",
      });
    }
  };

  const handleSubmitComment = async () => {
    if (!newComment.trim()) return;
    await createComment.mutateAsync({ recordingId: recording.id, content: newComment });
    setNewComment("");
  };

  const handleToggleTag = async (tagId: number) => {
    const currentIds = (recordingTags || []).map(t => t.id);
    const newIds = currentIds.includes(tagId)
      ? currentIds.filter(id => id !== tagId)
      : [...currentIds, tagId];
    await setRecordingTags.mutateAsync({ recordingId: recording.id, tagIds: newIds });
  };

  const recordingTagIds = new Set((recordingTags || []).map(t => t.id));

  const displayTitle = recording.title && recording.title !== "Untitled Recording" && recording.title !== "Untitled Video"
    ? recording.title
    : (recording.aiTitle || recording.title || "Untitled");

  return (
    <Dialog open={true} onOpenChange={() => onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between gap-2">
            {isEditing ? (
              <Input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="flex-1"
                data-testid="input-edit-title"
              />
            ) : (
              <span data-testid="text-detail-title">{displayTitle}</span>
            )}
            {!isEditing && (
              <div className="flex items-center gap-1">
                <ExportMenu recordingId={recording.id} recording={recording} isOwner={isOwner} />
                {isOwner && (
                  <>
                    <Button size="icon" variant="ghost" onClick={() => setIsEditing(true)} data-testid="button-edit">
                      <Edit2 className="w-4 h-4" />
                    </Button>
                    <Button size="icon" variant="ghost" onClick={handleDelete} data-testid="button-delete">
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </>
                )}
              </div>
            )}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          {(recording.audioUrl || recording.videoUrl) && (
            <Card>
              <CardContent className="p-4 space-y-3">
                {recording.mediaType === "video" && recording.videoUrl ? (
                  /* Video player with native captions via <track> */
                  <div className="space-y-2">
                    <video
                      ref={videoRef}
                      src={recording.videoUrl}
                      className="w-full rounded-md max-h-64 bg-black"
                      controls
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onEnded={() => setIsPlaying(false)}
                      aria-label="Video recording"
                      data-testid="video-player"
                    >
                      {vttUrl && (
                        <track
                          kind="captions"
                          src={vttUrl}
                          srcLang="en"
                          label="English captions"
                          default
                        />
                      )}
                    </video>
                    <p className="text-xs text-muted-foreground">
                      Recorded {format(new Date(recording.recordedAt), "MMM d, yyyy 'at' h:mm a")}
                    </p>
                  </div>
                ) : (
                  /* Audio player */
                  <div className="flex items-center gap-4">
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={togglePlay}
                      aria-label={isPlaying ? "Pause recording" : "Play recording"}
                      data-testid="button-play"
                    >
                      {isPlaying ? <Pause className="w-4 h-4" aria-hidden="true" /> : <Play className="w-4 h-4" aria-hidden="true" />}
                    </Button>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium">Audio Recording</p>
                      <p className="text-sm text-muted-foreground">
                        Recorded {format(new Date(recording.recordedAt), "MMM d, yyyy 'at' h:mm a")}
                      </p>
                      <div className="mt-2">
                        <WaveformBars
                          recording={recording}
                          audioElement={audioElement}
                          isPlaying={isPlaying}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Live captions — shown while playing if transcript segments exist */}
          {audioElement && (() => {
            const segs = recording.transcriptSegments as TranscriptSegment[] | null;
            if (!segs || segs.length === 0) return null;
            return (
              <CaptionsPanel
                segments={segs}
                audioElement={audioElement}
                isPlaying={isPlaying}
              />
            );
          })()}

          {/* AI Summary */}
          {recording.aiSummary && !isEditing && (
            <div className="p-3 bg-primary/5 border border-primary/10 rounded-lg">
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-primary" />
                  <span className="text-xs font-medium text-primary">AI Summary</span>
                </div>
                {isOwner && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    onClick={handleReanalyze}
                    disabled={reanalyzeRecording.isPending || !recording.transcription}
                    data-testid="button-reanalyze"
                  >
                    {reanalyzeRecording.isPending ? (
                      <><Loader2 className="w-3 h-3 mr-1 animate-spin" />Re-analyzing</>
                    ) : (
                      <><RotateCcw className="w-3 h-3 mr-1" />Re-analyze</>
                    )}
                  </Button>
                )}
              </div>
              <p className="text-sm text-muted-foreground" data-testid="text-ai-summary">{recording.aiSummary}</p>
            </div>
          )}

          {/* Re-analyze prompt when AI metadata is missing */}
          {isOwner && !recording.aiSummary && !recording.aiTitle && !isEditing && (
            <div className="p-3 bg-muted/40 border border-dashed rounded-lg flex items-center justify-between gap-3" data-testid="section-no-ai">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-muted-foreground shrink-0" />
                <p className="text-xs text-muted-foreground">
                  {recording.transcription
                    ? "No AI summary yet. Generate a title, summary, speakers, and entities from the transcript."
                    : "AI analysis will be available once a transcript exists."}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={handleReanalyze}
                disabled={reanalyzeRecording.isPending || !recording.transcription}
                data-testid="button-reanalyze-empty"
              >
                {reanalyzeRecording.isPending ? (
                  <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />Analyzing</>
                ) : (
                  <><Sparkles className="w-3.5 h-3.5 mr-1.5" />Analyze</>
                )}
              </Button>
            </div>
          )}

          <div className="flex items-center gap-3 text-sm">
            <Calendar className="w-4 h-4 text-muted-foreground" />
            <span className="text-muted-foreground">Story Date:</span>
            {isEditing ? (
              <Input
                type="date"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="w-auto"
                data-testid="input-edit-date"
              />
            ) : (
              <span className="font-medium" data-testid="text-story-date">
                {recording.storyDate 
                  ? format(new Date(recording.storyDate), "MMMM d, yyyy")
                  : "Not set"
                }
              </span>
            )}
          </div>

          {/* Entity chips */}
          {parsedEntities && (parsedEntities.people?.length || parsedEntities.places?.length || parsedEntities.dates?.length) ? (
            <div className="space-y-2" data-testid="entity-chips-section">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Mentioned</p>
              <div className="flex flex-wrap gap-1.5">
                {parsedEntities.people?.map((person, i) => (
                  <button
                    key={`person-${i}`}
                    onClick={() => handleEntityClick(person, "people")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors border border-blue-200 dark:border-blue-800"
                    data-testid={`entity-person-${i}`}
                  >
                    <User className="w-3 h-3" />
                    {person}
                  </button>
                ))}
                {parsedEntities.places?.map((place, i) => (
                  <button
                    key={`place-${i}`}
                    onClick={() => handleEntityClick(place, "places")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-300 hover:bg-green-100 dark:hover:bg-green-900/40 transition-colors border border-green-200 dark:border-green-800"
                    data-testid={`entity-place-${i}`}
                  >
                    <MapPin className="w-3 h-3" />
                    {place}
                  </button>
                ))}
                {parsedEntities.dates?.map((date, i) => (
                  <button
                    key={`date-${i}`}
                    onClick={() => handleEntityClick(date, "dates")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors border border-amber-200 dark:border-amber-800"
                    data-testid={`entity-date-${i}`}
                  >
                    <Hash className="w-3 h-3" />
                    {date}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Tags panel */}
          {isOwner && allTags && allTags.length > 0 && (
            <div className="space-y-2">
              <button
                className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
                onClick={() => setShowTagPanel(!showTagPanel)}
                data-testid="button-toggle-tags"
              >
                <Tag className="w-4 h-4" />
                Tags
                {recordingTags && recordingTags.length > 0 && (
                  <span className="text-xs bg-primary/10 text-primary px-1.5 py-0.5 rounded-full">{recordingTags.length}</span>
                )}
              </button>
              {showTagPanel && (
                <div className="flex flex-wrap gap-1.5 pl-6">
                  {allTags.map(tag => {
                    const active = recordingTagIds.has(tag.id);
                    return (
                      <button
                        key={tag.id}
                        onClick={() => handleToggleTag(tag.id)}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${
                          active ? "border-transparent text-white" : "border-border hover:border-primary/50 text-foreground"
                        }`}
                        style={active ? { backgroundColor: tag.color } : {}}
                        data-testid={`button-toggle-tag-${tag.id}`}
                      >
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: active ? "rgba(255,255,255,0.7)" : tag.color }} />
                        {tag.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {recordingTags && recordingTags.length > 0 && !showTagPanel && (
                <div className="flex flex-wrap gap-1.5">
                  {recordingTags.map(tag => (
                    <span
                      key={tag.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"
                      style={{ backgroundColor: tag.color + "22", color: tag.color }}
                    >
                      {tag.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Collections panel */}
          {isOwner && collections && collections.length > 0 && (
            <div className="space-y-2">
              <button
                className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
                onClick={() => setShowCollectionPanel(!showCollectionPanel)}
                data-testid="button-toggle-collections"
              >
                <FolderOpen className="w-4 h-4" />
                Add to Collection
              </button>
              {showCollectionPanel && (
                <div className="flex flex-wrap gap-1.5 pl-6">
                  {collections.map(col => {
                    return (
                      <CollectionToggle
                        key={col.id}
                        col={col}
                        recordingId={recording.id}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Speaker labels section */}
          {parsedSpeakerMap && Object.keys(parsedSpeakerMap).length > 0 && !isEditing && (
            <div className="space-y-2" data-testid="speaker-labels-section">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-medium">Speakers</span>
                </div>
                {isOwner && (
                  <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => setEditingSpeakers(!editingSpeakers)} data-testid="button-edit-speakers">
                    {editingSpeakers ? "Cancel" : "Rename"}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(parsedSpeakerMap).map(([key, defaultName]) => (
                  <div key={key} className="flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs bg-muted/50" data-testid={`speaker-chip-${key}`}>
                    <User className="w-3 h-3 text-muted-foreground" />
                    {editingSpeakers ? (
                      <Input
                        value={speakerNames[key] ?? defaultName}
                        onChange={e => setSpeakerNames(prev => ({ ...prev, [key]: e.target.value }))}
                        className="h-5 w-24 text-xs border-0 bg-transparent p-0 focus-visible:ring-0"
                        data-testid={`input-speaker-${key}`}
                      />
                    ) : (
                      <span>{speakerNames[key] ?? defaultName}</span>
                    )}
                  </div>
                ))}
              </div>
              {editingSpeakers && (
                <Button size="sm" onClick={handleSaveSpeakers} disabled={updateRecording.isPending} className="mt-1" data-testid="button-save-speakers">
                  Save Names
                </Button>
              )}
            </div>
          )}

          {/* AI Summary edit field */}
          {isEditing && (
            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                AI Summary
              </label>
              <Textarea
                value={editAiSummary}
                onChange={(e) => setEditAiSummary(e.target.value)}
                rows={3}
                placeholder="Edit the AI-generated summary..."
                data-testid="textarea-edit-ai-summary"
              />
            </div>
          )}

          {isEditing && (
            <div className="flex gap-2">
              <Button onClick={handleSaveEdit} disabled={updateRecording.isPending} data-testid="button-save-edit">
                Save Changes
              </Button>
              <Button variant="outline" onClick={() => setIsEditing(false)}>
                Cancel
              </Button>
            </div>
          )}

          {!isEditing && (
            <TranscriptEditor
              recording={recording}
              audioElement={audioElement}
              isOwner={isOwner}
            />
          )}

          {isOwner && !isEditing && (
            <Button variant="outline" onClick={() => setShowShareDialog(true)} className="w-full" data-testid="button-share">
              <Share2 className="w-4 h-4 mr-2" />
              Share with Others
            </Button>
          )}

          <div className="pt-4 border-t space-y-4">
            <h4 className="font-medium text-sm flex items-center gap-2">
              <MessageCircle className="w-4 h-4" />
              Comments ({comments?.length || 0})
            </h4>
            
            <div className="space-y-4 max-h-48 overflow-auto">
              {comments?.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-4">No comments yet. Be the first!</p>
              )}
              {comments?.map((comment) => (
                <div key={comment.id} className="flex gap-3">
                  <Avatar className="w-8 h-8">
                    <AvatarImage src={comment.author?.profileImageUrl || undefined} />
                    <AvatarFallback className="text-xs">
                      {comment.author?.firstName?.[0] || "?"}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="text-sm font-medium">
                        {comment.author?.firstName} {comment.author?.lastName}
                      </p>
                      <span className="text-xs text-muted-foreground">
                        {format(new Date(comment.createdAt), "MMM d, h:mm a")}
                      </span>
                    </div>
                    <p className="text-sm">{comment.content}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex gap-2">
              <Input
                placeholder="Add a comment..."
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSubmitComment()}
                className="flex-1"
                data-testid="input-comment"
              />
              <Button 
                size="icon" 
                onClick={handleSubmitComment}
                disabled={!newComment.trim() || createComment.isPending}
                data-testid="button-submit-comment"
              >
                <Send className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </div>

        {showShareDialog && (
          <ShareDialog
            recordingId={recording.id}
            onClose={() => setShowShareDialog(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CollectionToggle({ col, recordingId }: { col: { id: number; name: string; recordingCount: number }; recordingId: number }) {
  const addToCollection = useAddRecordingToCollection();
  const removeFromCollection = useRemoveRecordingFromCollection();

  const [inCollection, setInCollection] = useState<boolean | null>(null);

  useEffect(() => {
    fetch(`/api/recordings?collectionId=${col.id}`, { credentials: "include" })
      .then(r => r.json())
      .then(data => {
        const ids = (data.my || []).map((r: Recording) => r.id);
        setInCollection(ids.includes(recordingId));
      })
      .catch(() => setInCollection(false));
  }, [col.id, recordingId]);

  const handleToggle = async () => {
    if (inCollection) {
      await removeFromCollection.mutateAsync({ collectionId: col.id, recordingId });
      setInCollection(false);
    } else {
      await addToCollection.mutateAsync({ collectionId: col.id, recordingId });
      setInCollection(true);
    }
  };

  return (
    <button
      onClick={handleToggle}
      disabled={inCollection === null || addToCollection.isPending || removeFromCollection.isPending}
      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
        inCollection ? "bg-primary text-primary-foreground border-primary" : "border-border hover:border-primary/50"
      }`}
      data-testid={`button-toggle-collection-${col.id}`}
    >
      <FolderOpen className="w-3 h-3" />
      {col.name}
    </button>
  );
}

function ExportMenu({ recordingId, recording, isOwner }: { recordingId: number; recording: Recording; isOwner: boolean }) {
  const { toast } = useToast();

  const handleDownload = async (endpoint: string, fallbackExt: string) => {
    try {
      const res = await fetch(`/api/recordings/${recordingId}/export/${endpoint}`, {
        credentials: "include",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Download failed" }));
        throw new Error(err.message || "Download failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const cd = res.headers.get("content-disposition") || "";
      const match = cd.match(/filename="?([^"]+)"?/);
      a.download = match ? match[1] : `recording.${fallbackExt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    }
  };

  const hasMedia = isOwner && !!(recording.audioUrl || recording.videoUrl);
  const isVideo = recording.mediaType === "video";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" data-testid="button-export-menu">
          <Download className="w-4 h-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Export</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => handleDownload("txt", "txt")} data-testid="export-txt">
          Transcript (.txt)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => handleDownload("pdf", "pdf")} data-testid="export-pdf">
          Transcript (.pdf)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => handleDownload("docx", "docx")} data-testid="export-docx">
          Transcript (.docx)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => handleDownload("srt", "srt")} data-testid="export-srt">
          Subtitles (.srt)
        </DropdownMenuItem>
        {hasMedia && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => handleDownload("media", "webm")} data-testid="export-media">
              Original {isVideo ? "video" : "audio"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ShareDialog({ recordingId, onClose }: { recordingId: number; onClose: () => void }) {
  const [searchQuery, setSearchQuery] = useState("");
  const { data: users } = useSearchUsers(searchQuery);
  const { data: shares } = useShares(recordingId);
  const createShare = useCreateShare();
  const deleteShare = useDeleteShare();
  const { toast } = useToast();

  const handleShare = async (userId: string) => {
    await createShare.mutateAsync({ recordingId, sharedWithUserId: userId });
    toast({ title: "Recording shared" });
  };

  const handleRemoveShare = async (shareId: number) => {
    await deleteShare.mutateAsync({ shareId, recordingId });
    toast({ title: "Share removed" });
  };

  return (
    <Dialog open={true} onOpenChange={() => onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Share Recording</DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          <Input
            placeholder="Enter the recipient's email address..."
            type="email"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            data-testid="input-search-users"
          />
          <p className="text-xs text-muted-foreground -mt-3">
            For privacy, you can only share with someone whose email you already know.
          </p>

          {users && users.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm font-medium text-muted-foreground">Search Results</p>
              {users.map((u) => (
                <div key={u.id} className="flex items-center justify-between p-3 border rounded-lg">
                  <div className="flex items-center gap-3">
                    <Avatar className="w-10 h-10">
                      <AvatarImage src={u.profileImageUrl || undefined} />
                      <AvatarFallback>{u.firstName?.[0] || "?"}</AvatarFallback>
                    </Avatar>
                    <div>
                      <p className="font-medium">{u.firstName} {u.lastName}</p>
                      <p className="text-xs text-muted-foreground">{u.email}</p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => handleShare(u.id)}
                    disabled={shares?.some(s => s.sharedWithUserId === u.id)}
                    data-testid={`button-share-user-${u.id}`}
                  >
                    {shares?.some(s => s.sharedWithUserId === u.id) ? "Shared" : "Share"}
                  </Button>
                </div>
              ))}
            </div>
          )}

          {shares && shares.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm font-medium text-muted-foreground">Currently Shared With</p>
              {shares.map((share) => (
                <div key={share.id} className="flex items-center justify-between p-3 border rounded-lg">
                  <div className="flex items-center gap-3">
                    <Avatar className="w-10 h-10">
                      <AvatarImage src={share.sharedWith?.profileImageUrl || undefined} />
                      <AvatarFallback>{share.sharedWith?.firstName?.[0] || "?"}</AvatarFallback>
                    </Avatar>
                    <p className="font-medium">
                      {share.sharedWith?.firstName} {share.sharedWith?.lastName}
                    </p>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => handleRemoveShare(share.id)}
                    data-testid={`button-remove-share-${share.id}`}
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
