import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useRecordings } from "@/hooks/use-recordings";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import { BookText, Plus, Trash2, Edit2, Loader2, CheckSquare, Square, Wand2, Download, X } from "lucide-react";
import type { Recording } from "@shared/schema";

interface Narrative {
  id: number;
  ownerId: string;
  title: string;
  content: string | null;
  recordingIds: string | null;
  createdAt: string;
  updatedAt: string;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return res.json();
}

function useNarratives() {
  return useQuery<Narrative[]>({
    queryKey: ["/api/narratives"],
    queryFn: () => fetchJson("/api/narratives"),
    // While any narrative is still being generated (no content yet), poll
    // every 8 seconds so the "Generating..." state flips to the finished
    // narrative without the user having to refresh. Once everything has
    // content, return false to stop polling and idle the page.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return false;
      const hasPending = data.some(n => !n.content || n.content.trim().length === 0);
      return hasPending ? 8000 : false;
    },
    refetchIntervalInBackground: false,
  });
}

function useCreateNarrative() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { title: string; recordingIds: number[] }) => {
      const res = await apiRequest("POST", "/api/narratives", data);
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/narratives"] }),
  });
}

function useUpdateNarrative() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id: number; title?: string; content?: string }) => {
      const res = await apiRequest("PATCH", `/api/narratives/${id}`, data);
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/narratives"] }),
  });
}

function useDeleteNarrative() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/narratives/${id}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/narratives"] }),
  });
}

export default function NarrativesPage() {
  const { isAuthenticated, login } = useAuth();
  const { data: narratives, isLoading } = useNarratives();
  const [showCreate, setShowCreate] = useState(false);
  const [editingNarrative, setEditingNarrative] = useState<Narrative | null>(null);

  // Keep the open edit dialog in sync with the latest narratives cache so
  // that when polling fetches the just-finished AI content, the dialog
  // shows the new content immediately instead of "Generating...".
  useEffect(() => {
    if (!editingNarrative || !narratives) return;
    const fresh = narratives.find(n => n.id === editingNarrative.id);
    if (fresh && fresh !== editingNarrative) {
      setEditingNarrative(fresh);
    }
  }, [narratives, editingNarrative]);

  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <BookText className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Story Stitching</h2>
        <p className="text-muted-foreground mb-6">Sign in to create unified narratives from your recordings</p>
        <Button size="lg" onClick={() => login()} data-testid="button-login-narratives">Sign In</Button>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-6 space-y-5 max-w-3xl mx-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
              <BookText className="w-5 h-5 text-muted-foreground" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Narratives</h1>
              <p className="text-sm text-muted-foreground">Weave recordings into unified story documents</p>
            </div>
          </div>
          <Button onClick={() => setShowCreate(true)} data-testid="button-new-narrative">
            <Plus className="w-4 h-4 mr-2" />
            New Narrative
          </Button>
        </div>

        {isLoading ? (
          <div className="space-y-4">
            {[1, 2].map(i => <Skeleton key={i} className="h-32 w-full" />)}
          </div>
        ) : narratives?.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="p-10 text-center">
              <BookText className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <p className="font-medium mb-1">No narratives yet</p>
              <p className="text-sm text-muted-foreground mb-4">Select 2+ recordings and let AI weave them into a unified story</p>
              <Button onClick={() => setShowCreate(true)} data-testid="button-create-first">
                <Plus className="w-4 h-4 mr-2" />
                Create Your First Narrative
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {narratives?.map(n => (
              <NarrativeCard
                key={n.id}
                narrative={n}
                onEdit={() => setEditingNarrative(n)}
              />
            ))}
          </div>
        )}
      </div>

      {showCreate && <CreateNarrativeDialog onClose={() => setShowCreate(false)} />}
      {editingNarrative && (
        <EditNarrativeDialog
          narrative={editingNarrative}
          onClose={() => setEditingNarrative(null)}
        />
      )}
    </div>
  );
}

function NarrativeCard({ narrative, onEdit }: { narrative: Narrative; onEdit: () => void }) {
  const deleteNarrative = useDeleteNarrative();
  const { toast } = useToast();
  const recordingIds = narrative.recordingIds ? JSON.parse(narrative.recordingIds) : [];

  const handleDelete = async () => {
    if (!confirm("Delete this narrative?")) return;
    await deleteNarrative.mutateAsync(narrative.id);
    toast({ title: "Narrative deleted" });
  };

  const hasContent = narrative.content && narrative.content.trim().length > 0;

  return (
    <Card className="hover-elevate" data-testid={`card-narrative-${narrative.id}`}>
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <h3 className="font-semibold" data-testid={`text-narrative-title-${narrative.id}`}>{narrative.title}</h3>
              {!hasContent && (
                <Badge variant="secondary" className="text-xs flex items-center gap-1">
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  Generating...
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mb-2">
              {recordingIds.length} recording{recordingIds.length !== 1 ? "s" : ""} · Created {format(new Date(narrative.createdAt), "MMM d, yyyy")}
            </p>
            {hasContent && (
              <p className="text-sm text-muted-foreground line-clamp-3">{narrative.content}</p>
            )}
          </div>
          <div className="flex gap-1 shrink-0">
            <Button size="icon" variant="ghost" onClick={onEdit} data-testid={`button-edit-narrative-${narrative.id}`}>
              <Edit2 className="w-4 h-4" />
            </Button>
            <Button size="icon" variant="ghost" onClick={handleDelete} disabled={deleteNarrative.isPending} data-testid={`button-delete-narrative-${narrative.id}`}>
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function CreateNarrativeDialog({ onClose }: { onClose: () => void }) {
  const { data: recordingsData, isLoading } = useRecordings();
  const createNarrative = useCreateNarrative();
  const { toast } = useToast();

  const [title, setTitle] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const availableRecordings = (recordingsData?.my || []).filter(r => r.processingStatus === "complete" && r.transcription);

  const toggleRecording = (id: number) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleCreate = async () => {
    if (!title.trim()) {
      toast({ title: "Please enter a title", variant: "destructive" });
      return;
    }
    if (selectedIds.length < 2) {
      toast({ title: "Select at least 2 recordings", variant: "destructive" });
      return;
    }
    await createNarrative.mutateAsync({ title: title.trim(), recordingIds: selectedIds });
    toast({ title: "Narrative created! AI is generating your story..." });
    onClose();
  };

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wand2 className="w-4 h-4" />
            Create Narrative
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <label className="text-sm font-medium">Title</label>
            <Input
              placeholder="My story title..."
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="mt-1"
              data-testid="input-narrative-title"
            />
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block">
              Select Recordings ({selectedIds.length} selected)
            </label>
            {isLoading ? (
              <div className="space-y-2">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-16 w-full" />)}
              </div>
            ) : availableRecordings.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                No transcribed recordings available. Record and process some memories first.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-auto border rounded-lg p-2">
                {availableRecordings.map(r => {
                  const selected = selectedIds.includes(r.id);
                  const displayTitle = r.aiTitle || r.title || "Untitled";
                  return (
                    <button
                      key={r.id}
                      onClick={() => toggleRecording(r.id)}
                      className={`w-full flex items-start gap-3 p-2.5 rounded-md text-left transition-colors ${selected ? "bg-primary/10 border border-primary/20" : "hover:bg-muted/50 border border-transparent"}`}
                      data-testid={`button-select-recording-${r.id}`}
                    >
                      {selected ? (
                        <CheckSquare className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-muted-foreground mt-0.5 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-sm truncate">{displayTitle}</p>
                        {r.aiSummary && <p className="text-xs text-muted-foreground line-clamp-1">{r.aiSummary}</p>}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex gap-2">
            <Button
              onClick={handleCreate}
              disabled={createNarrative.isPending || selectedIds.length < 2 || !title.trim()}
              className="flex-1"
              data-testid="button-create-narrative-submit"
            >
              {createNarrative.isPending ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating...</>
              ) : (
                <><Wand2 className="w-4 h-4 mr-2" />Generate Narrative</>
              )}
            </Button>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditNarrativeDialog({ narrative, onClose }: { narrative: Narrative; onClose: () => void }) {
  const updateNarrative = useUpdateNarrative();
  const { toast } = useToast();
  const [title, setTitle] = useState(narrative.title);
  const [content, setContent] = useState(narrative.content || "");
  const [contentDirty, setContentDirty] = useState(false);
  const [titleDirty, setTitleDirty] = useState(false);

  // When polling delivers freshly generated content while the dialog is
  // open, populate the textarea so the user sees the new narrative
  // without reopening. Don't clobber edits the user has already typed.
  useEffect(() => {
    if (!contentDirty && narrative.content && narrative.content !== content) {
      setContent(narrative.content);
    }
    if (!titleDirty && narrative.title && narrative.title !== title) {
      setTitle(narrative.title);
    }
  }, [narrative.content, narrative.title, contentDirty, titleDirty, content, title]);

  const handleSave = async () => {
    await updateNarrative.mutateAsync({ id: narrative.id, title, content });
    toast({ title: "Narrative saved" });
    onClose();
  };

  const handleExport = () => {
    const text = `# ${title}\n\n${content}`;
    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^a-z0-9]/gi, "-").toLowerCase()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Edit Narrative</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <Input
            value={title}
            onChange={e => { setTitle(e.target.value); setTitleDirty(true); }}
            placeholder="Narrative title..."
            data-testid="input-edit-narrative-title"
          />
          {!narrative.content ? (
            <div className="flex items-center justify-center h-40 bg-muted/50 rounded-lg">
              <div className="text-center">
                <Loader2 className="w-8 h-8 animate-spin mx-auto mb-2 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">AI is generating your narrative...</p>
                <p className="text-xs text-muted-foreground">This may take a moment — the page will refresh automatically when it's ready.</p>
              </div>
            </div>
          ) : (
            <Textarea
              value={content}
              onChange={e => { setContent(e.target.value); setContentDirty(true); }}
              rows={16}
              placeholder="Your narrative..."
              className="font-serif text-sm leading-relaxed"
              data-testid="textarea-narrative-content"
            />
          )}
          <div className="flex gap-2">
            <Button onClick={handleSave} disabled={updateNarrative.isPending} data-testid="button-save-narrative">
              {updateNarrative.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Save Changes
            </Button>
            {narrative.content && (
              <Button variant="outline" onClick={handleExport} data-testid="button-export-narrative">
                <Download className="w-4 h-4 mr-2" />
                Export
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
