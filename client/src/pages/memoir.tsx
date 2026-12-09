import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useRecordings } from "@/hooks/use-recordings";
import { useCollections } from "@/hooks/use-tags-collections";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { format as formatDate } from "date-fns";
import { BookOpen, Calendar, Download, CheckSquare, Square, Loader2, FileText, BookMarked, Share2, Mail, Copy, Check, History, RotateCw } from "lucide-react";
import type { Recording, Collection, MemoirExport } from "@shared/schema";

function getTitle(recording: Recording): string {
  if (recording.title && recording.title !== "Untitled Recording" && recording.title !== "Untitled Video") {
    return recording.title;
  }
  return recording.aiTitle || recording.title || "Untitled";
}

export default function MemoirPage() {
  const { isAuthenticated, login } = useAuth();
  const { data: recordingsData, isLoading: recordingsLoading } = useRecordings();
  const { data: collections } = useCollections();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: exportHistory, isLoading: historyLoading } = useQuery<MemoirExport[]>({
    queryKey: ["/api/memoir/exports"],
    enabled: isAuthenticated,
  });

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [exportFormat, setExportFormat] = useState<"pdf" | "docx">("pdf");
  const [includeSummary, setIncludeSummary] = useState(true);
  const [includeCover, setIncludeCover] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isCreatingShare, setIsCreatingShare] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareInfo, setShareInfo] = useState<{ downloadUrl: string; expiresAt: string } | null>(null);
  const [collectionFilter, setCollectionFilter] = useState<string>("all");
  const [collectionRecordingIds, setCollectionRecordingIds] = useState<Set<number> | null>(null);

  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <BookOpen className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Memoir Export</h2>
        <p className="text-muted-foreground mb-6">Sign in to create a memoir</p>
        <Button size="lg" onClick={() => login()} data-testid="button-login-memoir">Sign In</Button>
      </div>
    );
  }

  const myRecordings = (recordingsData?.my || []).filter(
    (r: Recording) => r.processingStatus === "complete"
  );

  const filteredRecordings =
    collectionFilter === "all" || collectionRecordingIds === null
      ? myRecordings
      : myRecordings.filter((r: Recording) => collectionRecordingIds.has(r.id));

  const toggleId = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(filteredRecordings.map((r: Recording) => r.id)));
  };

  const clearAll = () => {
    setSelectedIds(new Set());
  };

  const handleSelectCollection = (colId: string) => {
    setCollectionFilter(colId);
    setSelectedIds(new Set());
    if (colId === "all") {
      setCollectionRecordingIds(null);
      return;
    }
    const numId = parseInt(colId);
    if (!isNaN(numId)) {
      fetch(`/api/recordings?collectionId=${numId}`, { credentials: "include" })
        .then(r => r.json())
        .then(data => {
          const ids = new Set<number>(
            (data.my || [])
              .filter((r: Recording) => r.processingStatus === "complete")
              .map((r: Recording) => r.id as number)
          );
          setCollectionRecordingIds(ids);
          setSelectedIds(new Set(ids));
        })
        .catch(() => setCollectionRecordingIds(null));
    }
  };

  const handleExport = async () => {
    if (selectedIds.size === 0) {
      toast({ title: "No recordings selected", description: "Please select at least one recording.", variant: "destructive" });
      return;
    }

    setIsGenerating(true);
    try {
      const res = await fetch("/api/memoir/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          recordingIds: Array.from(selectedIds),
          format: exportFormat,
          includeSummary,
          includeCover,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Export failed" }));
        throw new Error(err.message || "Export failed");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `memoir.${exportFormat}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      toast({ title: "Memoir downloaded", description: `Your memoir has been exported as ${exportFormat.toUpperCase()}.` });
      queryClient.invalidateQueries({ queryKey: ["/api/memoir/exports"] });
    } catch (err: any) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRedownload = async (entry: MemoirExport) => {
    setIsGenerating(true);
    try {
      const res = await fetch("/api/memoir/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          recordingIds: entry.recordingIds,
          format: entry.format,
          includeSummary: entry.includeSummary,
          includeCover: entry.includeCover,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Re-download failed" }));
        throw new Error(err.message || "Re-download failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `memoir.${entry.format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: "Memoir downloaded", description: `Re-exported ${entry.recordingCount} recording${entry.recordingCount !== 1 ? "s" : ""} as ${entry.format.toUpperCase()}.` });
      queryClient.invalidateQueries({ queryKey: ["/api/memoir/exports"] });
    } catch (err: any) {
      toast({ title: "Re-download failed", description: err.message, variant: "destructive" });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCreateShare = async () => {
    if (selectedIds.size === 0) {
      toast({ title: "No recordings selected", description: "Please select at least one recording.", variant: "destructive" });
      return;
    }
    setIsCreatingShare(true);
    try {
      const res = await fetch("/api/memoir/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          recordingIds: Array.from(selectedIds),
          format: exportFormat,
          includeSummary,
          includeCover,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Failed to create link" }));
        throw new Error(err.message || "Failed to create link");
      }
      const data = await res.json();
      setShareInfo({ downloadUrl: data.downloadUrl, expiresAt: data.expiresAt });
      setShareDialogOpen(true);
    } catch (err: any) {
      toast({ title: "Share failed", description: err.message, variant: "destructive" });
    } finally {
      setIsCreatingShare(false);
    }
  };

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-2xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
            <BookMarked className="w-5 h-5 text-muted-foreground" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Create Memoir</h1>
            <p className="text-sm text-muted-foreground">Compile recordings into a single document</p>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Export Options</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="select-format">Format</Label>
              <Select value={exportFormat} onValueChange={(v: "pdf" | "docx") => setExportFormat(v)}>
                <SelectTrigger id="select-format" data-testid="select-memoir-format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pdf">PDF Document</SelectItem>
                  <SelectItem value="docx">Word Document (.docx)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="include-cover"
                  checked={includeCover}
                  onCheckedChange={(c) => setIncludeCover(!!c)}
                  data-testid="checkbox-include-cover"
                />
                <Label htmlFor="include-cover" className="cursor-pointer">Include cover page</Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="include-summary"
                  checked={includeSummary}
                  onCheckedChange={(c) => setIncludeSummary(!!c)}
                  data-testid="checkbox-include-summary"
                />
                <Label htmlFor="include-summary" className="cursor-pointer">Include AI summaries</Label>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center justify-between">
              <span>Select Recordings</span>
              <Badge variant="secondary" data-testid="badge-selected-count">{selectedIds.size} selected</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              {collections && collections.length > 0 && (
                <Select value={collectionFilter} onValueChange={handleSelectCollection}>
                  <SelectTrigger className="w-44 h-8 text-xs" data-testid="select-collection-filter">
                    <SelectValue placeholder="Filter by collection" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All recordings</SelectItem>
                    {collections.map((col: Collection) => (
                      <SelectItem key={col.id} value={String(col.id)}>{col.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button variant="outline" size="sm" className="h-8 text-xs" onClick={selectAll} data-testid="button-select-all">
                Select all
              </Button>
              <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={clearAll} data-testid="button-clear-all">
                Clear
              </Button>
            </div>

            {recordingsLoading ? (
              <div className="space-y-2">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-14 w-full" />)}
              </div>
            ) : filteredRecordings.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <FileText className="w-10 h-10 mx-auto mb-2 opacity-40" />
                <p className="text-sm">
                  {myRecordings.length === 0
                    ? "No completed recordings yet."
                    : "No recordings match this collection."}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                {filteredRecordings.map((recording: Recording) => {
                  const checked = selectedIds.has(recording.id);
                  const displayTitle = getTitle(recording);
                  const date = recording.storyDate || recording.recordedAt;
                  return (
                    <button
                      key={recording.id}
                      className={`w-full flex items-start gap-3 p-3 rounded-lg border text-left transition-colors ${
                        checked ? "bg-primary/5 border-primary/30" : "hover:bg-muted/50 border-transparent"
                      }`}
                      onClick={() => toggleId(recording.id)}
                      data-testid={`button-recording-select-${recording.id}`}
                    >
                      <div className="mt-0.5 shrink-0">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-primary" />
                        ) : (
                          <Square className="w-4 h-4 text-muted-foreground" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate" data-testid={`text-memoir-title-${recording.id}`}>{displayTitle}</p>
                        <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                          <Calendar className="w-3 h-3" />
                          {formatDate(new Date(date), "MMM d, yyyy")}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col sm:flex-row gap-2">
          <Button
            className="flex-1"
            size="lg"
            onClick={handleExport}
            disabled={selectedIds.size === 0 || isGenerating || isCreatingShare}
            data-testid="button-generate-memoir"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Download className="w-4 h-4 mr-2" />
                Download ({selectedIds.size})
              </>
            )}
          </Button>
          <Button
            className="flex-1"
            size="lg"
            variant="outline"
            onClick={handleCreateShare}
            disabled={selectedIds.size === 0 || isGenerating || isCreatingShare}
            data-testid="button-share-memoir"
          >
            {isCreatingShare ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Building link...
              </>
            ) : (
              <>
                <Share2 className="w-4 h-4 mr-2" />
                Share via link or email
              </>
            )}
          </Button>
        </div>

        {(historyLoading || (exportHistory && exportHistory.length > 0)) && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <History className="w-4 h-4 text-muted-foreground" />
                Export history
              </CardTitle>
            </CardHeader>
            <CardContent>
              {historyLoading ? (
                <div className="space-y-2">
                  {[1, 2].map(i => <Skeleton key={i} className="h-12 w-full" />)}
                </div>
              ) : (
                <ul className="divide-y">
                  {exportHistory!.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex items-center gap-3 py-2.5"
                      data-testid={`row-memoir-export-${entry.id}`}
                    >
                      <div className="w-8 h-8 rounded-md bg-muted flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4 text-muted-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate" data-testid={`text-export-summary-${entry.id}`}>
                          {entry.recordingCount} recording{entry.recordingCount !== 1 ? "s" : ""} · {entry.format.toUpperCase()}
                        </p>
                        <p className="text-xs text-muted-foreground" data-testid={`text-export-date-${entry.id}`}>
                          {formatDate(new Date(entry.generatedAt), "MMM d, yyyy 'at' h:mm a")}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleRedownload(entry)}
                        disabled={isGenerating}
                        data-testid={`button-redownload-export-${entry.id}`}
                      >
                        <RotateCw className="w-3.5 h-3.5 mr-1.5" />
                        Re-download
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <ShareMemoirDialog
        open={shareDialogOpen}
        onOpenChange={setShareDialogOpen}
        info={shareInfo}
        recordingIds={Array.from(selectedIds)}
        format={exportFormat}
        includeSummary={includeSummary}
        includeCover={includeCover}
      />
    </div>
  );
}

function ShareMemoirDialog({
  open,
  onOpenChange,
  info,
  recordingIds,
  format,
  includeSummary,
  includeCover,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  info: { downloadUrl: string; expiresAt: string } | null;
  recordingIds: number[];
  format: "pdf" | "docx";
  includeSummary: boolean;
  includeCover: boolean;
}) {
  const { toast } = useToast();
  const [emailInput, setEmailInput] = useState("");
  const [message, setMessage] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.downloadUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: "Couldn't copy link", variant: "destructive" });
    }
  };

  const handleSendEmails = async () => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const emails = Array.from(new Set(
      emailInput.split(/[\s,;]+/).map(s => s.trim()).filter(s => emailRegex.test(s))
    ));
    if (emails.length === 0) {
      toast({ title: "No valid email addresses", description: "Enter one or more email addresses separated by commas.", variant: "destructive" });
      return;
    }
    setIsSending(true);
    try {
      const res = await fetch("/api/memoir/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          recordingIds,
          format,
          includeSummary,
          includeCover,
          emails,
          message: message.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Failed to send" }));
        throw new Error(err.message || "Failed to send");
      }
      const data = await res.json();
      const sentCount = (data.emailResults || []).filter((r: any) => r.sent).length;
      const failedCount = (data.emailResults || []).length - sentCount;
      if (sentCount > 0) {
        toast({
          title: `Sent to ${sentCount} recipient${sentCount !== 1 ? "s" : ""}`,
          description: failedCount > 0 ? `${failedCount} message${failedCount !== 1 ? "s" : ""} couldn't be delivered.` : "They'll receive an email with the download link.",
        });
        setEmailInput("");
        setMessage("");
      } else {
        toast({
          title: "Couldn't send emails",
          description: "Email isn't configured on this server, or all addresses were rejected. The link above still works.",
          variant: "destructive",
        });
      }
    } catch (err: any) {
      toast({ title: "Send failed", description: err.message, variant: "destructive" });
    } finally {
      setIsSending(false);
    }
  };

  const expiresLabel = info ? formatDate(new Date(info.expiresAt), "MMM d, yyyy") : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Share your memoir</DialogTitle>
          <DialogDescription>
            Anyone with the link below can download the memoir until {expiresLabel}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="memoir-share-link">Shareable link</Label>
            <div className="flex gap-2">
              <Input
                id="memoir-share-link"
                readOnly
                value={info?.downloadUrl || ""}
                onClick={(e) => (e.target as HTMLInputElement).select()}
                data-testid="input-memoir-share-link"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={handleCopy}
                disabled={!info}
                data-testid="button-copy-share-link"
                aria-label="Copy link"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              </Button>
            </div>
          </div>

          <div className="border-t pt-4 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="memoir-share-emails">Or send by email</Label>
              <Input
                id="memoir-share-emails"
                type="text"
                placeholder="grandma@example.com, dad@example.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                data-testid="input-memoir-share-emails"
              />
              <p className="text-xs text-muted-foreground">Separate addresses with commas. Up to 10 per send.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="memoir-share-message">Personal note (optional)</Label>
              <Textarea
                id="memoir-share-message"
                rows={3}
                maxLength={500}
                placeholder="Hi mom — I put together our family stories. Hope you enjoy reading these!"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                data-testid="textarea-memoir-share-message"
              />
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} data-testid="button-share-close">Done</Button>
          <Button
            onClick={handleSendEmails}
            disabled={!info || isSending || emailInput.trim() === ""}
            data-testid="button-send-share-email"
          >
            {isSending ? (
              <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Sending...</>
            ) : (
              <><Mail className="w-4 h-4 mr-2" /> Send email</>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
