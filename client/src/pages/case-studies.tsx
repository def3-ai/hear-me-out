import { useState, useRef, useEffect, useCallback } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { Briefcase, Plus, Sparkles, Loader2, ArrowLeft, Trash2, Eye, Edit3, Check, ChevronRight, MessageCircle, Send, X, Bot, User } from "lucide-react";
import type { Recording, CaseStudy } from "@shared/schema";

type CaseStudyWithRecordings = CaseStudy & { recordingIds: number[]; recordings?: Recording[] };

type ViewMode = "list" | "create" | "edit" | "view";

export default function CaseStudies() {
  const { user, isAuthenticated, login } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [selectedCaseStudy, setSelectedCaseStudy] = useState<CaseStudyWithRecordings | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [selectedRecordingIds, setSelectedRecordingIds] = useState<number[]>([]);

  useEffect(() => {
    document.title = "Case Studies — hear me out!";
  }, []);

  const { data: caseStudies = [], isLoading: loadingCaseStudies } = useQuery<CaseStudyWithRecordings[]>({
    queryKey: ["/api/case-studies"],
    enabled: isAuthenticated,
  });

  const { data: recordingsData } = useQuery<{ my: Recording[]; shared: Recording[] }>({
    queryKey: ["/api/recordings"],
    enabled: isAuthenticated,
  });

  const myRecordings = recordingsData?.my?.filter(r => r.transcription && r.processingStatus === "complete") || [];

  const createCaseStudy = useMutation({
    mutationFn: async (data: { title: string; recordingIds: number[] }) => {
      const res = await apiRequest("POST", "/api/case-studies", data);
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/case-studies"] });
      setSelectedCaseStudy(data);
      setViewMode("edit");
      setNewTitle("");
      setSelectedRecordingIds([]);
      toast({ title: "Case study created", description: "Now generate your case study with AI" });
    },
  });

  const generateCaseStudy = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", `/api/case-studies/${id}/generate`);
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/case-studies"] });
      setSelectedCaseStudy(data);
      toast({ title: "Case study generated!", description: "Your professional case study is ready" });
    },
    onError: () => {
      toast({ title: "Generation failed", description: "Please try again", variant: "destructive" });
    },
  });

  const updateCaseStudy = useMutation({
    mutationFn: async ({ id, ...data }: { id: number; [key: string]: any }) => {
      const res = await apiRequest("PATCH", `/api/case-studies/${id}`, data);
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/case-studies"] });
      setSelectedCaseStudy(data);
      toast({ title: "Case study updated" });
    },
  });

  const deleteCaseStudy = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/case-studies/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/case-studies"] });
      setViewMode("list");
      setSelectedCaseStudy(null);
      toast({ title: "Case study deleted" });
    },
  });

  const fetchCaseStudy = useCallback(async (id: number) => {
    const res = await apiRequest("GET", `/api/case-studies/${id}`);
    const data = await res.json();
    setSelectedCaseStudy(data);
    return data;
  }, []);

  const toggleRecording = useCallback((id: number) => {
    setSelectedRecordingIds(prev =>
      prev.includes(id) ? prev.filter(r => r !== id) : [...prev, id]
    );
  }, []);

  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <Briefcase className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Sign in to Create Case Studies</h2>
        <p className="text-muted-foreground mb-6 max-w-xs">
          Turn your recordings into professional case studies
        </p>
        <Button size="lg" onClick={() => login()} data-testid="button-login-casestudies">
          Sign In
        </Button>
      </div>
    );
  }

  if (viewMode === "create") {
    return (
      <div className="flex-1 flex flex-col overflow-auto">
        <div className="p-6 space-y-6">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => setViewMode("list")} aria-label="Back to list" data-testid="button-back-list">
              <ArrowLeft className="w-5 h-5" />
            </Button>
            <h1 className="text-2xl font-bold">New Case Study</h1>
          </div>

          <div className="space-y-4">
            <div>
              <Label htmlFor="cs-title">Case Study Title</Label>
              <Input
                id="cs-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g., How We Increased Revenue by 40%"
                className="mt-1.5"
                data-testid="input-cs-title"
              />
            </div>

            <div>
              <Label className="mb-3 block">Select Recordings to Include</Label>
              <p className="text-sm text-muted-foreground mb-3">
                Choose recordings with completed transcriptions to build your case study from
              </p>
              {myRecordings.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="p-6 text-center text-muted-foreground">
                    No transcribed recordings available. Record some memories first!
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2 max-h-80 overflow-auto">
                  {myRecordings.map((rec) => (
                    <Card
                      key={rec.id}
                      className={`cursor-pointer transition-colors ${selectedRecordingIds.includes(rec.id) ? "border-primary bg-primary/5" : ""}`}
                      onClick={() => toggleRecording(rec.id)}
                      data-testid={`card-recording-${rec.id}`}
                    >
                      <CardContent className="p-3 flex items-center gap-3">
                        <Checkbox
                          checked={selectedRecordingIds.includes(rec.id)}
                          onCheckedChange={() => toggleRecording(rec.id)}
                          data-testid={`checkbox-recording-${rec.id}`}
                        />
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-sm truncate">{rec.title || "Untitled"}</p>
                          <p className="text-xs text-muted-foreground truncate">
                            {rec.transcription?.slice(0, 80)}...
                          </p>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </div>

            <Button
              className="w-full"
              onClick={() => createCaseStudy.mutate({ title: newTitle, recordingIds: selectedRecordingIds })}
              disabled={!newTitle.trim() || selectedRecordingIds.length === 0 || createCaseStudy.isPending}
              data-testid="button-create-cs"
            >
              {createCaseStudy.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Plus className="w-4 h-4 mr-2" />
              )}
              Create Case Study
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (viewMode === "edit" && selectedCaseStudy) {
    return <CaseStudyEditor
      caseStudy={selectedCaseStudy}
      onBack={() => { setViewMode("list"); setSelectedCaseStudy(null); }}
      onGenerate={() => generateCaseStudy.mutate(selectedCaseStudy.id)}
      isGenerating={generateCaseStudy.isPending}
      onUpdate={(data) => updateCaseStudy.mutate({ id: selectedCaseStudy.id, ...data })}
      isUpdating={updateCaseStudy.isPending}
      onDelete={() => deleteCaseStudy.mutate(selectedCaseStudy.id)}
      onView={() => setViewMode("view")}
      onRefresh={() => fetchCaseStudy(selectedCaseStudy.id)}
    />;
  }

  if (viewMode === "view" && selectedCaseStudy) {
    return <CaseStudyView
      caseStudy={selectedCaseStudy}
      onBack={() => setViewMode("edit")}
    />;
  }

  return (
    <div className="flex-1 flex flex-col overflow-auto">
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Case Studies</h1>
            <p className="text-muted-foreground text-sm mt-1">
              Turn your recordings into professional case studies
            </p>
          </div>
          <Button onClick={() => setViewMode("create")} data-testid="button-new-cs">
            <Plus className="w-4 h-4 mr-2" />
            New
          </Button>
        </div>

        {loadingCaseStudies ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
          </div>
        ) : caseStudies.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="p-8 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-muted mx-auto flex items-center justify-center">
                <Briefcase className="w-8 h-8 text-muted-foreground" />
              </div>
              <div>
                <h3 className="font-semibold text-lg">No Case Studies Yet</h3>
                <p className="text-muted-foreground text-sm mt-1">
                  Create your first case study from your recorded memories
                </p>
              </div>
              <Button onClick={() => setViewMode("create")} data-testid="button-create-first-cs">
                <Sparkles className="w-4 h-4 mr-2" />
                Create Your First Case Study
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {caseStudies.map((cs) => (
              <Card
                key={cs.id}
                className="cursor-pointer hover:bg-muted/50 transition-colors hover-elevate"
                onClick={async () => {
                  await fetchCaseStudy(cs.id);
                  setViewMode("edit");
                }}
                data-testid={`card-cs-${cs.id}`}
              >
                <CardContent className="p-4 flex items-center gap-4">
                  <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <Briefcase className="w-5 h-5 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold truncate">{cs.title}</p>
                      <Badge variant={cs.status === "published" ? "default" : "secondary"} className="text-xs flex-shrink-0">
                        {cs.status}
                      </Badge>
                    </div>
                    {cs.summary && (
                      <p className="text-sm text-muted-foreground truncate mt-1">{cs.summary}</p>
                    )}
                    <p className="text-xs text-muted-foreground mt-1">
                      {cs.recordingIds.length} recording{cs.recordingIds.length !== 1 ? "s" : ""}
                    </p>
                  </div>
                  <ChevronRight className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CaseStudyEditor({
  caseStudy,
  onBack,
  onGenerate,
  isGenerating,
  onUpdate,
  isUpdating,
  onDelete,
  onView,
  onRefresh,
}: {
  caseStudy: CaseStudyWithRecordings;
  onBack: () => void;
  onGenerate: () => void;
  isGenerating: boolean;
  onUpdate: (data: any) => void;
  isUpdating: boolean;
  onDelete: () => void;
  onView: () => void;
  onRefresh: () => void;
}) {
  const content = caseStudy.content ? JSON.parse(caseStudy.content) : null;
  const [editingSection, setEditingSection] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [showChat, setShowChat] = useState(false);

  const sections = [
    { key: "challenge", label: "The Challenge", icon: "🎯" },
    { key: "approach", label: "Our Approach", icon: "🧭" },
    { key: "solution", label: "The Solution", icon: "💡" },
    { key: "results", label: "Results & Impact", icon: "📈" },
    { key: "keyTakeaways", label: "Key Takeaways", icon: "🔑" },
    { key: "testimonial", label: "Testimonial", icon: "💬" },
  ];

  const handleSaveSection = (key: string) => {
    const updated = { ...content, [key]: editValue };
    onUpdate({ content: JSON.stringify(updated), summary: updated.summary || caseStudy.summary });
    setEditingSection(null);
  };

  return (
    <div className="flex-1 flex flex-col overflow-auto relative">
      <div className="p-6 space-y-6 pb-24">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back to list" data-testid="button-back-edit">
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div className="flex-1">
            <h1 className="text-xl font-bold truncate">{caseStudy.title}</h1>
            <Badge variant={caseStudy.status === "published" ? "default" : "secondary"} className="text-xs mt-1">
              {caseStudy.status}
            </Badge>
          </div>
          <div className="flex gap-2">
            {content && (
              <Button variant="outline" size="sm" onClick={onView} aria-label="Preview case study" data-testid="button-preview-cs">
                <Eye className="w-4 h-4" />
              </Button>
            )}
            <Button variant="destructive" size="sm" onClick={onDelete} aria-label="Delete case study" data-testid="button-delete-cs">
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {!content ? (
          <Card className="border-dashed">
            <CardContent className="p-8 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-primary/10 mx-auto flex items-center justify-center">
                <Sparkles className="w-8 h-8 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold text-lg">Ready to Generate</h3>
                <p className="text-muted-foreground text-sm mt-1">
                  AI will analyze your {caseStudy.recordingIds.length} recording{caseStudy.recordingIds.length !== 1 ? "s" : ""} and create a professional case study
                </p>
              </div>
              <Button
                size="lg"
                onClick={onGenerate}
                disabled={isGenerating}
                data-testid="button-generate-cs"
              >
                {isGenerating ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4 mr-2" />
                )}
                {isGenerating ? "Generating..." : "Generate with AI"}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {caseStudy.summary && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Executive Summary</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">{caseStudy.summary}</p>
                </CardContent>
              </Card>
            )}

            {sections.map(({ key, label, icon }) => {
              const value = content[key];
              if (!value) return null;

              return (
                <Card key={key}>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-base flex items-center gap-2">
                        <span>{icon}</span> {label}
                      </CardTitle>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          if (editingSection === key) {
                            handleSaveSection(key);
                          } else {
                            setEditingSection(key);
                            setEditValue(value);
                          }
                        }}
                        data-testid={`button-edit-${key}`}
                      >
                        {editingSection === key ? <Check className="w-4 h-4" /> : <Edit3 className="w-4 h-4" />}
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {editingSection === key ? (
                      <Textarea
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        rows={4}
                        className="text-sm"
                        data-testid={`textarea-edit-${key}`}
                      />
                    ) : (
                      <p className="text-sm text-muted-foreground whitespace-pre-wrap">{value}</p>
                    )}
                  </CardContent>
                </Card>
              );
            })}

            <div className="flex gap-3 pt-2">
              <Button
                className="flex-1"
                onClick={onGenerate}
                variant="outline"
                disabled={isGenerating}
                data-testid="button-regenerate-cs"
              >
                {isGenerating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
                Regenerate
              </Button>
              <Button
                className="flex-1"
                onClick={() => onUpdate({
                  status: caseStudy.status === "published" ? "draft" : "published",
                  visibility: caseStudy.status === "published" ? "private" : "shared",
                })}
                disabled={isUpdating}
                data-testid="button-publish-cs"
              >
                {caseStudy.status === "published" ? "Unpublish" : "Publish"}
              </Button>
            </div>
          </div>
        )}
      </div>

      {!showChat && (
        <Button
          className="fixed bottom-20 right-4 h-14 w-14 rounded-full shadow-lg z-40"
          onClick={() => setShowChat(true)}
          aria-label="Open AI assistant chat"
          data-testid="button-open-chat"
        >
          <MessageCircle className="w-6 h-6" />
        </Button>
      )}

      {showChat && (
        <CaseStudyChatPanel
          caseStudyId={caseStudy.id}
          onClose={() => setShowChat(false)}
        />
      )}
    </div>
  );
}

function CaseStudyView({
  caseStudy,
  onBack,
}: {
  caseStudy: CaseStudyWithRecordings;
  onBack: () => void;
}) {
  const content = caseStudy.content ? JSON.parse(caseStudy.content) : null;

  if (!content) return null;

  const sections = [
    { key: "challenge", label: "The Challenge", color: "bg-red-500" },
    { key: "approach", label: "Our Approach", color: "bg-blue-500" },
    { key: "solution", label: "The Solution", color: "bg-green-500" },
    { key: "results", label: "Results & Impact", color: "bg-purple-500" },
    { key: "keyTakeaways", label: "Key Takeaways", color: "bg-amber-500" },
    { key: "testimonial", label: "Testimonial", color: "bg-teal-500" },
  ];

  return (
    <div className="flex-1 flex flex-col overflow-auto">
      <div className="p-6 space-y-6">
        <Button variant="ghost" size="sm" onClick={onBack} data-testid="button-back-view">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Editor
        </Button>

        <div className="text-center space-y-3 py-4">
          <Badge variant="outline" className="text-xs">Case Study</Badge>
          <h1 className="text-3xl font-bold tracking-tight">{caseStudy.title}</h1>
          {content.summary && (
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed">
              {content.summary}
            </p>
          )}
        </div>

        <div className="space-y-6">
          {sections.map(({ key, label, color }) => {
            const value = content[key];
            if (!value) return null;

            return (
              <div key={key} className="space-y-2">
                <div className="flex items-center gap-3">
                  <div className={`w-1.5 h-8 rounded-full ${color}`} />
                  <h2 className="text-xl font-semibold">{label}</h2>
                </div>
                {key === "testimonial" ? (
                  <blockquote className="border-l-4 border-primary pl-4 py-2 italic text-muted-foreground bg-muted/30 rounded-r-lg">
                    "{value}"
                  </blockquote>
                ) : (
                  <p className="text-muted-foreground leading-relaxed pl-5 whitespace-pre-wrap">{value}</p>
                )}
              </div>
            );
          })}
        </div>

        <div className="text-center pt-6 pb-4 border-t">
          <p className="text-xs text-muted-foreground">
            Generated with hear me out! &bull; Virtual Case Study
          </p>
        </div>
      </div>
    </div>
  );
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

function CaseStudyChatPanel({
  caseStudyId,
  onClose,
}: {
  caseStudyId: number;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, scrollToBottom]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const sendMessage = async () => {
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;

    const userMsg: ChatMessage = { role: "user", content: trimmed };
    setMessages(prev => [...prev, userMsg]);
    setInput("");
    setIsStreaming(true);

    const assistantMsg: ChatMessage = { role: "assistant", content: "" };
    setMessages(prev => [...prev, assistantMsg]);

    try {
      const res = await fetch(`/api/case-studies/${caseStudyId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ message: trimmed, conversationId }),
      });

      if (!res.ok) {
        throw new Error("Failed to send message");
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let fullContent = "";

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const text = decoder.decode(value, { stream: true });
          const lines = text.split("\n");

          for (const line of lines) {
            if (line.startsWith("data: ")) {
              try {
                const data = JSON.parse(line.slice(6));
                if (data.content) {
                  fullContent += data.content;
                  setMessages(prev => {
                    const updated = [...prev];
                    updated[updated.length - 1] = { role: "assistant", content: fullContent };
                    return updated;
                  });
                }
                if (data.conversationId && !conversationId) {
                  setConversationId(data.conversationId);
                }
              } catch {}
            }
          }
        }
      }
    } catch (error) {
      setMessages(prev => {
        const updated = [...prev];
        updated[updated.length - 1] = {
          role: "assistant",
          content: "Sorry, I had trouble responding. Please try again.",
        };
        return updated;
      });
    } finally {
      setIsStreaming(false);
    }
  };

  const suggestions = [
    "How can I make the challenge section more compelling?",
    "Suggest improvements for the results section",
    "Help me write a stronger executive summary",
    "What data points should I add?",
  ];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background" data-testid="chat-panel">
      <div className="flex items-center gap-3 p-4 border-b bg-background">
        <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
          <Bot className="w-4 h-4 text-primary" />
        </div>
        <div className="flex-1">
          <h3 className="font-semibold text-sm">Case Study Assistant</h3>
          <p className="text-xs text-muted-foreground">AI-powered formatting & recommendations</p>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} data-testid="button-close-chat">
          <X className="w-5 h-5" />
        </Button>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-4">
        {messages.length === 0 && (
          <div className="space-y-4 pt-4">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-primary/10 mx-auto flex items-center justify-center">
                <MessageCircle className="w-6 h-6 text-primary" />
              </div>
              <h4 className="font-semibold">How Can I Help with Your Case Study?</h4>
              <p className="text-sm text-muted-foreground max-w-xs mx-auto">
                Ask me about formatting, structure, tone, or how to make sections more impactful.
              </p>
            </div>
            <div className="space-y-2">
              {suggestions.map((s, i) => (
                <button
                  key={i}
                  className="w-full text-left p-3 rounded-lg border text-sm hover:bg-muted/50 transition-colors"
                  onClick={() => { setInput(s); inputRef.current?.focus(); }}
                  data-testid={`button-suggestion-${i}`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, i) => (
          <div
            key={i}
            className={`flex gap-2 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {msg.role === "assistant" && (
              <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-1">
                <Bot className="w-3.5 h-3.5 text-primary" />
              </div>
            )}
            <div
              className={`rounded-2xl px-4 py-2.5 max-w-[85%] text-sm ${
                msg.role === "user"
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted"
              }`}
              data-testid={`chat-message-${i}`}
            >
              <p className="whitespace-pre-wrap">{msg.content || (isStreaming && i === messages.length - 1 ? "..." : "")}</p>
            </div>
            {msg.role === "user" && (
              <div className="w-7 h-7 rounded-full bg-muted flex items-center justify-center flex-shrink-0 mt-1">
                <User className="w-3.5 h-3.5 text-muted-foreground" />
              </div>
            )}
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      <div className="p-4 border-t bg-background">
        <form
          className="flex gap-2"
          onSubmit={(e) => { e.preventDefault(); sendMessage(); }}
        >
          <Input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your case study..."
            disabled={isStreaming}
            className="flex-1"
            data-testid="input-chat-message"
          />
          <Button
            type="submit"
            size="icon"
            disabled={!input.trim() || isStreaming}
            data-testid="button-send-chat"
          >
            {isStreaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </Button>
        </form>
      </div>
    </div>
  );
}
