import { useState, useEffect, useRef, useCallback } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  ArrowLeft, Save, Plus, Trash2, Palette, Type, Image,
  Layers, LayoutGrid, ListChecks, BookOpen, Users, RefreshCw,
  Shield, Monitor, FileText, Download, Loader2, Lightbulb, ToggleLeft, ToggleRight
} from "lucide-react";
import { Link, useLocation } from "wouter";
import type { BrandConfig, HeroSlide, FeatureCard, BenefitsContent, CaseStudyContent } from "@shared/brand-config";

const DEFAULT_FEATURES: FeatureCard[] = [
  { title: "Voice Recording", desc: "Start free with 5 recordings per month; Premium includes unlimited recordings." },
  { title: "File Upload", desc: "Upload existing recordings in MP3, WAV, M4A, and more" },
  { title: "AI Transcription", desc: "Every recording is fully transcribed using advanced AI" },
  { title: "Export Capability", desc: "Download your recordings and transcriptions anytime" },
  { title: "Account Sharing", desc: "Share specific stories with family and friends" },
  { title: "Guest Comments", desc: "Invite guests to comment on your storylines" },
  { title: "Automated Timeline", desc: "Stories are automatically organized by the dates you mention" },
  { title: "Smart Organization", desc: "Keep your memories organized with tags and categories" },
];

const DEFAULT_BENEFITS: BenefitsContent = {
  heading: "Record with Ease & Have Fun!",
  subheading: "Sharing your memoir, history, and stories of any kind has never been easier.",
  items: [
    { title: "Preserve Family History", description: "Capture stories from grandparents, parents, and loved ones before they're lost to time" },
    { title: "Share Across Generations", description: "Create a lasting legacy that can be shared with children and grandchildren" },
    { title: "Effortless Experience", description: "Just speak naturally - we handle the transcription and organization" },
  ],
};

const DEFAULT_CASE_STUDY: CaseStudyContent = {
  heading: "A Story Worth Preserving",
  quote: "A matriarch from roots of Russian royalty shares her story of hardship and joy, happiness and tragedy, and a life of luxury and nobility — to be held for future generations and historical reference.",
  attribution: "The Matriarch's Legacy",
  attributionSub: "A multi-generational family memoir",
  stats: [
    { value: "47", label: "Stories Recorded" },
    { value: "12", label: "Family Members" },
    { value: "90+", label: "Years of History" },
  ],
};

const DEFAULT_HERO_SLIDES: HeroSlide[] = [
  {
    badge: "TELL YOUR STORY",
    title: "Capture Memories.",
    titleHighlight: "Share Your Legacy.",
    description: "Record voice and video memories that are automatically transcribed and beautifully organized on your personal timeline. Start free — 5 recordings a month, no credit card.",
    features: [
      { icon: "Mic", text: "Voice recording" },
      { icon: "Video", text: "Video capture" },
      { icon: "FileText", text: "AI transcription" },
    ],
  },
];

interface AdminUser {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string;
  createdAt: string | null;
}

function HeroSlidesEditor({ slides, onChange }: { slides: HeroSlide[]; onChange: (slides: HeroSlide[]) => void }) {
  const updateSlide = (index: number, field: keyof HeroSlide, value: string) => {
    const updated = slides.map((s, i) => i === index ? { ...s, [field]: value } : s);
    onChange(updated);
  };

  const updateFeatureText = (slideIndex: number, featureIndex: number, text: string) => {
    const updated = slides.map((s, i) => {
      if (i !== slideIndex) return s;
      const features = s.features.map((f, fi) => fi === featureIndex ? { ...f, text } : f);
      return { ...s, features };
    });
    onChange(updated);
  };

  const addSlide = () => {
    onChange([...slides, { badge: "", title: "", titleHighlight: "", description: "", features: [{ icon: "Mic", text: "" }] }]);
  };

  const removeSlide = (index: number) => {
    onChange(slides.filter((_, i) => i !== index));
  };

  const addFeature = (slideIndex: number) => {
    const updated = slides.map((s, i) => {
      if (i !== slideIndex) return s;
      return { ...s, features: [...s.features, { icon: "Sparkles", text: "" }] };
    });
    onChange(updated);
  };

  const removeFeature = (slideIndex: number, featureIndex: number) => {
    const updated = slides.map((s, i) => {
      if (i !== slideIndex) return s;
      return { ...s, features: s.features.filter((_, fi) => fi !== featureIndex) };
    });
    onChange(updated);
  };

  return (
    <div className="space-y-4">
      {slides.map((slide, si) => (
        <Card key={si} data-testid={`hero-slide-card-${si}`}>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-medium">Slide {si + 1}</CardTitle>
              <Button variant="ghost" size="icon" onClick={() => removeSlide(si)} data-testid={`button-remove-slide-${si}`}>
                <Trash2 className="w-4 h-4 text-destructive" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Badge Text</Label>
                <Input value={slide.badge} onChange={(e) => updateSlide(si, "badge", e.target.value)} placeholder="e.g. TELL YOUR STORY" data-testid={`input-slide-badge-${si}`} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Title</Label>
                <Input value={slide.title} onChange={(e) => updateSlide(si, "title", e.target.value)} placeholder="e.g. Capture Memories." data-testid={`input-slide-title-${si}`} />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Title Highlight (accent color)</Label>
              <Input value={slide.titleHighlight} onChange={(e) => updateSlide(si, "titleHighlight", e.target.value)} placeholder="e.g. Share Your Legacy." data-testid={`input-slide-highlight-${si}`} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description</Label>
              <Textarea value={slide.description} onChange={(e) => updateSlide(si, "description", e.target.value)} rows={2} data-testid={`textarea-slide-desc-${si}`} />
            </div>
            <div className="space-y-2">
              <Label className="text-xs">Feature Chips</Label>
              {slide.features.map((f, fi) => (
                <div key={fi} className="flex items-center gap-2">
                  <Input value={f.text} onChange={(e) => updateFeatureText(si, fi, e.target.value)} placeholder="Feature label" className="flex-1" data-testid={`input-slide-feature-${si}-${fi}`} />
                  <Button variant="ghost" size="icon" onClick={() => removeFeature(si, fi)} data-testid={`button-remove-feature-${si}-${fi}`}>
                    <Trash2 className="w-3 h-3 text-destructive" />
                  </Button>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={() => addFeature(si)} data-testid={`button-add-feature-${si}`}>
                <Plus className="w-3 h-3 mr-1" />Add Feature
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
      <Button variant="outline" onClick={addSlide} data-testid="button-add-slide">
        <Plus className="w-4 h-4 mr-2" />Add Slide
      </Button>
    </div>
  );
}

function FeaturesEditor({ features, onChange }: { features: FeatureCard[]; onChange: (f: FeatureCard[]) => void }) {
  const update = (index: number, field: keyof FeatureCard, value: string) => {
    onChange(features.map((f, i) => i === index ? { ...f, [field]: value } : f));
  };
  const add = () => onChange([...features, { title: "", desc: "" }]);
  const remove = (index: number) => onChange(features.filter((_, i) => i !== index));

  return (
    <div className="space-y-3">
      {features.map((f, i) => (
        <Card key={i} data-testid={`feature-card-${i}`}>
          <CardContent className="pt-4 space-y-2">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-muted-foreground font-medium">Card {i + 1}</span>
              <Button variant="ghost" size="icon" onClick={() => remove(i)} data-testid={`button-remove-feature-card-${i}`}>
                <Trash2 className="w-4 h-4 text-destructive" />
              </Button>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Title</Label>
              <Input value={f.title} onChange={(e) => update(i, "title", e.target.value)} placeholder="Feature title" data-testid={`input-feature-title-${i}`} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description</Label>
              <Textarea value={f.desc} onChange={(e) => update(i, "desc", e.target.value)} rows={2} placeholder="Feature description" data-testid={`textarea-feature-desc-${i}`} />
            </div>
          </CardContent>
        </Card>
      ))}
      <Button variant="outline" onClick={add} data-testid="button-add-feature-card">
        <Plus className="w-4 h-4 mr-2" />Add Feature Card
      </Button>
    </div>
  );
}

function BenefitsEditor({ benefits, onChange }: { benefits: BenefitsContent; onChange: (b: BenefitsContent) => void }) {
  const updateItem = (index: number, field: "title" | "description", value: string) => {
    const items = benefits.items.map((it, i) => i === index ? { ...it, [field]: value } : it);
    onChange({ ...benefits, items });
  };
  const addItem = () => onChange({ ...benefits, items: [...benefits.items, { title: "", description: "" }] });
  const removeItem = (index: number) => onChange({ ...benefits, items: benefits.items.filter((_, i) => i !== index) });

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Label>Section Heading</Label>
        <Input value={benefits.heading} onChange={(e) => onChange({ ...benefits, heading: e.target.value })} placeholder="Record with Ease & Have Fun!" data-testid="input-benefits-heading" />
      </div>
      <div className="space-y-1">
        <Label>Section Subheading</Label>
        <Textarea value={benefits.subheading} onChange={(e) => onChange({ ...benefits, subheading: e.target.value })} rows={2} placeholder="Introductory paragraph..." data-testid="textarea-benefits-subheading" />
      </div>
      <div className="space-y-3">
        <Label>Benefit Items</Label>
        {benefits.items.map((item, i) => (
          <Card key={i} data-testid={`benefit-item-card-${i}`}>
            <CardContent className="pt-4 space-y-2">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs text-muted-foreground font-medium">Item {i + 1}</span>
                <Button variant="ghost" size="icon" onClick={() => removeItem(i)} data-testid={`button-remove-benefit-${i}`}>
                  <Trash2 className="w-4 h-4 text-destructive" />
                </Button>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Title</Label>
                <Input value={item.title} onChange={(e) => updateItem(i, "title", e.target.value)} placeholder="Benefit title" data-testid={`input-benefit-title-${i}`} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Description</Label>
                <Textarea value={item.description} onChange={(e) => updateItem(i, "description", e.target.value)} rows={2} placeholder="Benefit description" data-testid={`textarea-benefit-desc-${i}`} />
              </div>
            </CardContent>
          </Card>
        ))}
        <Button variant="outline" onClick={addItem} data-testid="button-add-benefit">
          <Plus className="w-4 h-4 mr-2" />Add Benefit Item
        </Button>
      </div>
    </div>
  );
}

function CaseStudyEditor({ caseStudy, onChange }: { caseStudy: CaseStudyContent; onChange: (cs: CaseStudyContent) => void }) {
  const updateStat = (index: number, field: "value" | "label", value: string) => {
    const stats = caseStudy.stats.map((s, i) => i === index ? { ...s, [field]: value } : s);
    onChange({ ...caseStudy, stats });
  };
  const addStat = () => onChange({ ...caseStudy, stats: [...caseStudy.stats, { value: "", label: "" }] });
  const removeStat = (index: number) => onChange({ ...caseStudy, stats: caseStudy.stats.filter((_, i) => i !== index) });

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Label>Section Heading</Label>
        <Input value={caseStudy.heading} onChange={(e) => onChange({ ...caseStudy, heading: e.target.value })} placeholder="A Story Worth Preserving" data-testid="input-casestudy-heading" />
      </div>
      <div className="space-y-1">
        <Label>Quote / Blockquote</Label>
        <Textarea value={caseStudy.quote} onChange={(e) => onChange({ ...caseStudy, quote: e.target.value })} rows={4} placeholder="The main testimonial or story quote..." data-testid="textarea-casestudy-quote" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label>Attribution Name</Label>
          <Input value={caseStudy.attribution} onChange={(e) => onChange({ ...caseStudy, attribution: e.target.value })} placeholder="The Matriarch's Legacy" data-testid="input-casestudy-attribution" />
        </div>
        <div className="space-y-1">
          <Label>Attribution Subtitle</Label>
          <Input value={caseStudy.attributionSub} onChange={(e) => onChange({ ...caseStudy, attributionSub: e.target.value })} placeholder="A multi-generational family memoir" data-testid="input-casestudy-attribution-sub" />
        </div>
      </div>
      <div className="space-y-2">
        <Label>Stats</Label>
        {caseStudy.stats.map((stat, i) => (
          <div key={i} className="flex items-center gap-2" data-testid={`stat-row-${i}`}>
            <Input value={stat.value} onChange={(e) => updateStat(i, "value", e.target.value)} placeholder="47" className="w-24" data-testid={`input-stat-value-${i}`} />
            <Input value={stat.label} onChange={(e) => updateStat(i, "label", e.target.value)} placeholder="Stories Recorded" className="flex-1" data-testid={`input-stat-label-${i}`} />
            <Button variant="ghost" size="icon" onClick={() => removeStat(i)} data-testid={`button-remove-stat-${i}`}>
              <Trash2 className="w-4 h-4 text-destructive" />
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={addStat} data-testid="button-add-stat">
          <Plus className="w-3 h-3 mr-1" />Add Stat
        </Button>
      </div>
    </div>
  );
}

function PromptsTab() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [newText, setNewText] = useState("");
  const [newCategory, setNewCategory] = useState("general");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [editCategory, setEditCategory] = useState("general");

  const { data: prompts, isLoading } = useQuery<any[]>({
    queryKey: ["/api/prompts"],
    queryFn: async () => {
      const res = await fetch("/api/prompts", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch prompts");
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async (data: { text: string; category: string }) => {
      const res = await apiRequest("POST", "/api/prompts", data);
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/prompts"] });
      qc.invalidateQueries({ queryKey: ["/api/prompts/daily"] });
      setNewText("");
      toast({ title: "Prompt added" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, text, category }: { id: number; text: string; category: string }) => {
      const res = await apiRequest("PATCH", `/api/prompts/${id}`, { text, category });
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/prompts"] });
      qc.invalidateQueries({ queryKey: ["/api/prompts/daily"] });
      setEditingId(null);
      toast({ title: "Prompt updated" });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: number; isActive: boolean }) => {
      const res = await apiRequest("PATCH", `/api/prompts/${id}`, { isActive });
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/prompts"] });
      qc.invalidateQueries({ queryKey: ["/api/prompts/daily"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("DELETE", `/api/prompts/${id}`);
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/prompts"] });
      qc.invalidateQueries({ queryKey: ["/api/prompts/daily"] });
      toast({ title: "Prompt deleted" });
    },
  });

  const categories = ["childhood", "family", "career", "travel", "relationships", "challenges", "achievements", "values", "general"];

  const startEdit = (prompt: any) => {
    setEditingId(prompt.id);
    setEditText(prompt.text);
    setEditCategory(prompt.category);
  };

  const cancelEdit = () => setEditingId(null);

  return (
    <div className="space-y-4">
      <div className="space-y-3 p-3 border rounded-lg">
        <p className="text-sm font-medium">Add New Prompt</p>
        <textarea
          className="w-full text-sm border rounded p-2 min-h-[70px] resize-none bg-background"
          placeholder="Enter a story prompt question..."
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          data-testid="input-new-prompt-text"
        />
        <div className="flex items-center gap-2">
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            className="text-sm border rounded px-2 h-8 bg-background flex-1"
            data-testid="select-new-prompt-category"
          >
            {categories.map((c) => (
              <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
            ))}
          </select>
          <Button
            size="sm"
            onClick={() => createMutation.mutate({ text: newText.trim(), category: newCategory })}
            disabled={!newText.trim() || createMutation.isPending}
            data-testid="button-add-prompt"
          >
            <Plus className="w-3 h-3 mr-1" />
            Add
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[...Array(5)].map((_, i) => <div key={i} className="h-12 rounded bg-muted animate-pulse" />)}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{prompts?.length ?? 0} prompts total</p>
          {prompts?.map((prompt) => (
            <div
              key={prompt.id}
              className={`border rounded-lg text-sm ${
                prompt.isActive ? "bg-background" : "bg-muted/40 opacity-60"
              }`}
              data-testid={`prompt-row-${prompt.id}`}
            >
              {editingId === prompt.id ? (
                <div className="p-3 space-y-2">
                  <textarea
                    className="w-full text-sm border rounded p-2 min-h-[60px] resize-none bg-background"
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    data-testid={`input-edit-prompt-${prompt.id}`}
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value)}
                      className="text-sm border rounded px-2 h-8 bg-background flex-1"
                      data-testid={`select-edit-category-${prompt.id}`}
                    >
                      {categories.map((c) => (
                        <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      onClick={() => updateMutation.mutate({ id: prompt.id, text: editText.trim(), category: editCategory })}
                      disabled={!editText.trim() || updateMutation.isPending}
                      data-testid={`button-save-prompt-${prompt.id}`}
                    >
                      Save
                    </Button>
                    <Button variant="outline" size="sm" onClick={cancelEdit} data-testid={`button-cancel-edit-${prompt.id}`}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2 p-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium leading-snug">{prompt.text}</p>
                    <p className="text-xs text-muted-foreground capitalize mt-0.5">{prompt.category}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => startEdit(prompt)}
                      className="text-muted-foreground hover:text-foreground"
                      data-testid={`button-edit-prompt-${prompt.id}`}
                      title="Edit"
                    >
                      <FileText className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => toggleMutation.mutate({ id: prompt.id, isActive: !prompt.isActive })}
                      className={`${prompt.isActive ? "text-primary" : "text-muted-foreground"}`}
                      data-testid={`button-toggle-prompt-${prompt.id}`}
                      title={prompt.isActive ? "Disable" : "Enable"}
                    >
                      {prompt.isActive ? <ToggleRight className="w-4 h-4" /> : <ToggleLeft className="w-4 h-4" />}
                    </button>
                    <button
                      onClick={() => deleteMutation.mutate(prompt.id)}
                      className="text-destructive hover:text-destructive/80"
                      data-testid={`button-delete-prompt-${prompt.id}`}
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function UserManagementTab() {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data: allUsers, isLoading } = useQuery<AdminUser[]>({
    queryKey: ["/api/admin/users"],
    queryFn: async () => {
      const res = await fetch("/api/admin/users", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch users");
      return res.json();
    },
  });

  const roleMutation = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: "user" | "superAdmin" }) => {
      const res = await apiRequest("PATCH", `/api/admin/users/${userId}/role`, { role });
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: "Role updated", description: "User role has been updated successfully." });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to update user role.", variant: "destructive" });
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full" />)}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Manage user roles. Toggle the super admin status for any user.</p>
      {(allUsers || []).map((u) => (
        <Card key={u.id} data-testid={`user-card-${u.id}`}>
          <CardContent className="pt-4 pb-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm truncate" data-testid={`text-user-email-${u.id}`}>
                  {u.email || "No email"}
                  {u.id === user?.id && (
                    <span className="ml-2 text-xs text-muted-foreground">(you)</span>
                  )}
                </p>
                <div className="flex items-center gap-2 mt-1">
                  {u.firstName && (
                    <span className="text-xs text-muted-foreground">
                      {u.firstName} {u.lastName}
                    </span>
                  )}
                  <Badge
                    variant={u.role === "superAdmin" ? "default" : "outline"}
                    className="text-xs"
                    data-testid={`badge-role-${u.id}`}
                  >
                    {u.role === "superAdmin" ? "Super Admin" : "User"}
                  </Badge>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="text-xs text-muted-foreground hidden sm:inline">
                  {u.role === "superAdmin" ? "Demote" : "Promote"}
                </span>
                <Switch
                  checked={u.role === "superAdmin"}
                  onCheckedChange={(val) => {
                    roleMutation.mutate({ userId: u.id, role: val ? "superAdmin" : "user" });
                  }}
                  disabled={roleMutation.isPending}
                  data-testid={`switch-role-${u.id}`}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
      {(!allUsers || allUsers.length === 0) && (
        <p className="text-sm text-muted-foreground text-center py-4">No users found.</p>
      )}
    </div>
  );
}

type DocumentDownloadEntry = {
  id: number;
  documentType: "wireframe" | "brand_standards" | "sow";
  generatedAt: string;
  generatedBy: string;
  user?: { firstName: string | null; lastName: string | null; email: string | null };
};

type DocumentDownloadsResponse = {
  history: DocumentDownloadEntry[];
  lastByType: Record<"wireframe" | "brand_standards" | "sow", DocumentDownloadEntry | null>;
};

const DOC_KEY_TO_TYPE: Record<string, "wireframe" | "brand_standards" | "sow"> = {
  wireframe: "wireframe",
  brandStandards: "brand_standards",
  sow: "sow",
};

const DOC_TYPE_LABELS: Record<"wireframe" | "brand_standards" | "sow", string> = {
  wireframe: "App Wireframe",
  brand_standards: "Brand Standards",
  sow: "Statement of Work",
};

function formatUserName(user?: { firstName: string | null; lastName: string | null; email: string | null }): string {
  if (!user) return "Unknown user";
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return name || user.email || "Unknown user";
}

function ProjectDocumentsTab() {
  const { toast } = useToast();
  const { data: config } = useQuery<BrandConfig>({ queryKey: ["/api/branding"] });
  const { data: downloadsData } = useQuery<DocumentDownloadsResponse>({
    queryKey: ["/api/admin/document-downloads"],
  });
  const [downloading, setDownloading] = useState<Record<string, boolean>>({
    wireframe: false,
    brandStandards: false,
    sow: false,
  });

  const [docSettings, setDocSettings] = useState({
    documentClientName: "",
    documentAuthor: "",
  });

  useEffect(() => {
    if (config) {
      setDocSettings({
        documentClientName: config.documentClientName || "",
        documentAuthor: config.documentAuthor || "",
      });
    }
  }, [config]);

  const saveSettingsMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const res = await apiRequest("PUT", "/api/branding", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/branding"] });
      toast({ title: "Saved", description: "Document settings updated. Next download will use these values." });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to save document settings.", variant: "destructive" });
    },
  });

  const saveDocSettings = () =>
    saveSettingsMutation.mutate({
      documentClientName: docSettings.documentClientName.trim() || null,
      documentAuthor: docSettings.documentAuthor.trim() || null,
    });

  const downloadDoc = async (key: string, url: string, label: string) => {
    setDownloading((d) => ({ ...d, [key]: true }));
    try {
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to generate document");
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = disposition.match(/filename="([^"]+)"/);
      a.download = match ? match[1] : `${key}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objectUrl);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/document-downloads"] });
      toast({ title: `${label} downloaded`, description: "Fresh PDF generated from current CMS config." });
    } catch {
      toast({ title: "Download failed", description: `Could not generate ${label}. Try again.`, variant: "destructive" });
    } finally {
      setDownloading((d) => ({ ...d, [key]: false }));
    }
  };

  const formatDateTime = (iso: string | null | undefined) => {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const lastByType = downloadsData?.lastByType;
  const history = downloadsData?.history ?? [];

  const docs = [
    {
      key: "wireframe",
      url: "/wireframe.pdf",
      label: "App Wireframe",
      description: "All pages and routes with annotated UI layouts, navigation, component sketches, and the full backend API reference.",
      icon: <Monitor className="w-5 h-5" />,
    },
    {
      key: "brandStandards",
      url: "/api/brand-standards.pdf",
      label: "Brand Standards",
      description: "Color palette (primary & secondary swatches with hex/HSL/RGB), typography scale, logo & favicon reference, voice & tone guide, and component style reference.",
      icon: <Palette className="w-5 h-5" />,
    },
    {
      key: "sow",
      url: "/api/sow.pdf",
      label: "Statement of Work",
      description: "Executive summary, full scope of work (all routes), feature inventory, technical integrations (OpenAI, Stripe, Replit Auth), and subscription model.",
      icon: <FileText className="w-5 h-5" />,
    },
    {
      key: "marketingPlan",
      url: "/api/marketing-plan.pdf",
      label: "Marketing Plan",
      description: "Value proposition, target personas, marketing channels, content strategy, pricing model, growth & retention mechanics, and KPI framework.",
      icon: <Layers className="w-5 h-5" />,
    },
    {
      key: "businessPlan",
      url: "/api/business-plan.pdf",
      label: "Business Plan",
      description: "Executive summary, problem & solution, market opportunity, product & tech, revenue streams, 3-year financial projections, competitive landscape, and risk assessment.",
      icon: <BookOpen className="w-5 h-5" />,
    },
  ];

  return (
    <div className="space-y-4" data-testid="project-documents-panel">
      <div className="p-3 bg-muted/40 rounded-lg border">
        <p className="text-sm font-medium mb-1">Project Documents</p>
        <p className="text-xs text-muted-foreground">
          Each PDF is generated fresh on every download using the current CMS configuration. Changes you save in other tabs are immediately reflected in the next download.
        </p>
      </div>

      <Card data-testid="card-document-settings">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Statement of Work — Document Settings</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground -mt-1">
            These values appear on the SOW cover page meta table and signature area. Leave blank to omit.
          </p>
          <div className="space-y-1">
            <Label htmlFor="documentClientName">Client / Licensee Name</Label>
            <Input
              id="documentClientName"
              value={docSettings.documentClientName}
              onChange={(e) => setDocSettings({ ...docSettings, documentClientName: e.target.value })}
              placeholder="e.g. Acme Media Group"
              data-testid="input-document-client-name"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="documentAuthor">Document Author</Label>
            <Input
              id="documentAuthor"
              value={docSettings.documentAuthor}
              onChange={(e) => setDocSettings({ ...docSettings, documentAuthor: e.target.value })}
              placeholder="e.g. Jane Doe, Studio Lead"
              data-testid="input-document-author"
            />
          </div>
          <Button
            className="w-full"
            onClick={saveDocSettings}
            disabled={saveSettingsMutation.isPending}
            data-testid="button-save-document-settings"
          >
            <Save className="w-4 h-4 mr-2" />
            {saveSettingsMutation.isPending ? "Saving..." : "Save Document Settings"}
          </Button>
        </CardContent>
      </Card>

      {docs.map((doc) => {
        const docType = DOC_KEY_TO_TYPE[doc.key];
        const last = docType ? lastByType?.[docType] : null;
        return (
          <Card key={doc.key} data-testid={`document-card-${doc.key}`}>
            <CardContent className="pt-4 pb-4">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-primary/10 text-primary flex-shrink-0 mt-0.5">
                  {doc.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <p className="font-medium text-sm" data-testid={`text-doc-label-${doc.key}`}>{doc.label}</p>
                    {last && (
                      <span className="text-xs text-muted-foreground" data-testid={`text-last-generated-${doc.key}`}>
                        Last generated: {formatDateTime(last.generatedAt)} by {formatUserName(last.user)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 mb-3">{doc.description}</p>
                  <Button
                    size="sm"
                    onClick={() => downloadDoc(doc.key, doc.url, doc.label)}
                    disabled={downloading[doc.key]}
                    data-testid={`button-download-${doc.key}`}
                  >
                    {downloading[doc.key] ? (
                      <><Loader2 className="w-3 h-3 mr-2 animate-spin" />Generating…</>
                    ) : (
                      <><Download className="w-3 h-3 mr-2" />Download PDF</>
                    )}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}

      <Card data-testid="card-document-history">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Document History</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground mb-3">
            A server-side audit log of every PDF generated. Persists across browser sessions for all super admins.
          </p>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4" data-testid="text-history-empty">
              No documents have been generated yet.
            </p>
          ) : (
            <div className="space-y-2" data-testid="list-document-history">
              {history.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 p-2 rounded-md border bg-muted/20"
                  data-testid={`history-entry-${entry.id}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate" data-testid={`text-history-doc-${entry.id}`}>
                      {DOC_TYPE_LABELS[entry.documentType]}
                    </p>
                    <p className="text-xs text-muted-foreground truncate" data-testid={`text-history-user-${entry.id}`}>
                      by {formatUserName(entry.user)}
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground whitespace-nowrap" data-testid={`text-history-time-${entry.id}`}>
                    {formatDateTime(entry.generatedAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function AdminCMS() {
  const { isAuthenticated, isSuperAdmin, login } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const { data: config } = useQuery<BrandConfig>({
    queryKey: ["/api/branding"],
  });

  useEffect(() => {
    if (isAuthenticated && !isSuperAdmin) {
      const timer = setTimeout(() => setLocation("/profile"), 3000);
      return () => clearTimeout(timer);
    }
  }, [isAuthenticated, isSuperAdmin]);

  const [identityForm, setIdentityForm] = useState({
    appName: "",
    tagline: "",
    subtitle: "",
    trialDays: 3,
    poweredByVisible: true,
  });

  const [colorsForm, setColorsForm] = useState({
    primaryColor: "#2196F3",
    secondaryColor: "#3CB371",
  });

  const [logoForm, setLogoForm] = useState({
    logoUrl: "",
    faviconUrl: "",
  });

  const [heroSlides, setHeroSlides] = useState<HeroSlide[]>(DEFAULT_HERO_SLIDES);
  const [features, setFeatures] = useState<FeatureCard[]>(DEFAULT_FEATURES);
  const [benefits, setBenefits] = useState<BenefitsContent>(DEFAULT_BENEFITS);
  const [caseStudy, setCaseStudy] = useState<CaseStudyContent>(DEFAULT_CASE_STUDY);

  useEffect(() => {
    if (config) {
      setIdentityForm({
        appName: config.appName || "",
        tagline: config.tagline || "",
        subtitle: config.subtitle || "",
        trialDays: config.trialDays ?? 3,
        poweredByVisible: config.poweredByVisible ?? true,
      });
      setColorsForm({
        primaryColor: config.primaryColor || "#2196F3",
        secondaryColor: config.secondaryColor || "#3CB371",
      });
      setLogoForm({
        logoUrl: config.logoUrl || "",
        faviconUrl: config.faviconUrl || "",
      });
      if (config.heroSlides && config.heroSlides.length > 0) setHeroSlides(config.heroSlides);
      if (config.featuresContent && config.featuresContent.length > 0) setFeatures(config.featuresContent);
      if (config.benefitsContent) setBenefits(config.benefitsContent);
      if (config.caseStudyContent) setCaseStudy(config.caseStudyContent);
    }
  }, [config]);

  const refreshPreview = useCallback(() => {
    if (iframeRef.current) {
      iframeRef.current.src = iframeRef.current.src;
    }
  }, []);

  const saveMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const res = await apiRequest("PUT", "/api/branding", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/branding"] });
      toast({ title: "Saved", description: "Changes have been saved successfully." });
      setTimeout(refreshPreview, 500);
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to save changes.", variant: "destructive" });
    },
  });

  const saveIdentity = () => saveMutation.mutate(identityForm);
  const saveColors = () => saveMutation.mutate(colorsForm);
  const saveLogo = () => saveMutation.mutate({ logoUrl: logoForm.logoUrl || null, faviconUrl: logoForm.faviconUrl || null });
  const saveHero = () => saveMutation.mutate({ heroSlides });
  const saveFeatures = () => saveMutation.mutate({ featuresContent: features });
  const saveBenefits = () => saveMutation.mutate({ benefitsContent: benefits });
  const saveCaseStudy = () => saveMutation.mutate({ caseStudyContent: caseStudy });

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-screen p-4">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6 text-center space-y-4">
            <p className="text-muted-foreground">Please log in to access the admin panel.</p>
            <Button onClick={() => login()} data-testid="button-login-admin">Log In</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="flex items-center justify-center min-h-screen p-4">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6 text-center space-y-4">
            <h2 className="text-xl font-bold text-destructive" data-testid="text-access-denied">Access Denied</h2>
            <p className="text-muted-foreground">You do not have permission to access this area. Super admin privileges are required.</p>
            <p className="text-xs text-muted-foreground">Redirecting to profile in 3 seconds...</p>
            <Link href="/profile">
              <Button variant="outline" data-testid="button-go-profile">Go to Profile</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <div className="border-b bg-background/95 backdrop-blur-sm sticky top-0 z-40 px-4 h-14 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/profile">
            <Button variant="ghost" size="icon" data-testid="button-back-admin">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-lg font-bold" data-testid="text-admin-title">Admin CMS</h1>
            <p className="text-xs text-muted-foreground hidden sm:block">Edit site content with live preview</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/admin/audit-log">
            <Button variant="outline" size="sm" className="text-xs h-8" data-testid="button-view-audit-log">
              <Shield className="w-3 h-3 mr-1" />
              Audit Log
            </Button>
          </Link>
          <Badge variant="secondary" className="text-xs">
            <Shield className="w-3 h-3 mr-1" />
            Super Admin
          </Badge>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden" style={{ height: "calc(100vh - 3.5rem)" }}>
        <div className="w-full lg:w-1/2 overflow-y-auto border-r">
          <div className="p-4">
            <Tabs defaultValue="identity" data-testid="cms-tabs">
              <TabsList className="flex flex-wrap gap-1 h-auto mb-4">
                <TabsTrigger value="identity" className="text-xs" data-testid="tab-identity">
                  <Type className="w-3 h-3 mr-1" />Identity
                </TabsTrigger>
                <TabsTrigger value="colors" className="text-xs" data-testid="tab-colors">
                  <Palette className="w-3 h-3 mr-1" />Colors
                </TabsTrigger>
                <TabsTrigger value="logo" className="text-xs" data-testid="tab-logo">
                  <Image className="w-3 h-3 mr-1" />Logo
                </TabsTrigger>
                <TabsTrigger value="hero" className="text-xs" data-testid="tab-hero">
                  <Layers className="w-3 h-3 mr-1" />Hero
                </TabsTrigger>
                <TabsTrigger value="features" className="text-xs" data-testid="tab-features">
                  <LayoutGrid className="w-3 h-3 mr-1" />Features
                </TabsTrigger>
                <TabsTrigger value="benefits" className="text-xs" data-testid="tab-benefits">
                  <ListChecks className="w-3 h-3 mr-1" />Benefits
                </TabsTrigger>
                <TabsTrigger value="case-study" className="text-xs" data-testid="tab-case-study">
                  <BookOpen className="w-3 h-3 mr-1" />Case Study
                </TabsTrigger>
                <TabsTrigger value="users" className="text-xs" data-testid="tab-users">
                  <Users className="w-3 h-3 mr-1" />Users
                </TabsTrigger>
                <TabsTrigger value="documents" className="text-xs" data-testid="tab-documents">
                  <FileText className="w-3 h-3 mr-1" />Documents
                </TabsTrigger>
                <TabsTrigger value="prompts" className="text-xs" data-testid="tab-prompts">
                  <Lightbulb className="w-3 h-3 mr-1" />Prompts
                </TabsTrigger>
              </TabsList>

              <TabsContent value="identity" className="space-y-4 mt-0">
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="appName">App Name</Label>
                    <Input id="appName" value={identityForm.appName} onChange={(e) => setIdentityForm({ ...identityForm, appName: e.target.value })} placeholder="hear me out!" data-testid="input-app-name" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="tagline">Tagline</Label>
                    <Input id="tagline" value={identityForm.tagline} onChange={(e) => setIdentityForm({ ...identityForm, tagline: e.target.value })} placeholder="Tell Your Story. Share Your Legacy." data-testid="input-tagline" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="subtitle">Subtitle</Label>
                    <Input id="subtitle" value={identityForm.subtitle} onChange={(e) => setIdentityForm({ ...identityForm, subtitle: e.target.value })} placeholder="For families, storytellers, writers & professionals" data-testid="input-subtitle" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="trialDays">Free Trial Days</Label>
                    <Input id="trialDays" type="number" min={0} max={90} value={identityForm.trialDays} onChange={(e) => setIdentityForm({ ...identityForm, trialDays: parseInt(e.target.value) || 0 })} data-testid="input-trial-days" />
                  </div>
                  <div className="flex items-center justify-between p-3 border rounded-lg">
                    <div>
                      <Label>Show "Powered by hear me out!"</Label>
                      <p className="text-xs text-muted-foreground">Display attribution in the footer</p>
                    </div>
                    <Switch checked={identityForm.poweredByVisible} onCheckedChange={(val) => setIdentityForm({ ...identityForm, poweredByVisible: val })} data-testid="switch-powered-by" />
                  </div>
                  <Button className="w-full" onClick={saveIdentity} disabled={saveMutation.isPending} data-testid="button-save-identity">
                    <Save className="w-4 h-4 mr-2" />
                    {saveMutation.isPending ? "Saving..." : "Save Identity"}
                  </Button>
                </div>
              </TabsContent>

              <TabsContent value="colors" className="space-y-4 mt-0">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Primary Color</Label>
                    <div className="flex items-center gap-2">
                      <input type="color" value={colorsForm.primaryColor} onChange={(e) => setColorsForm({ ...colorsForm, primaryColor: e.target.value })} className="w-10 h-10 rounded border cursor-pointer" data-testid="input-primary-color" />
                      <Input value={colorsForm.primaryColor} onChange={(e) => setColorsForm({ ...colorsForm, primaryColor: e.target.value })} className="font-mono text-sm" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Secondary Color</Label>
                    <div className="flex items-center gap-2">
                      <input type="color" value={colorsForm.secondaryColor} onChange={(e) => setColorsForm({ ...colorsForm, secondaryColor: e.target.value })} className="w-10 h-10 rounded border cursor-pointer" data-testid="input-secondary-color" />
                      <Input value={colorsForm.secondaryColor} onChange={(e) => setColorsForm({ ...colorsForm, secondaryColor: e.target.value })} className="font-mono text-sm" />
                    </div>
                  </div>
                </div>
                <div className="p-4 rounded-lg border space-y-2" data-testid="color-preview">
                  <p className="text-xs text-muted-foreground">Preview</p>
                  <div className="flex gap-2">
                    <div className="h-8 flex-1 rounded" style={{ background: colorsForm.primaryColor }} />
                    <div className="h-8 flex-1 rounded" style={{ background: colorsForm.secondaryColor }} />
                    <div className="h-8 flex-1 rounded" style={{ background: `linear-gradient(135deg, ${colorsForm.secondaryColor}, ${colorsForm.primaryColor})` }} />
                  </div>
                  <p className="text-lg font-bold">
                    <span style={{ color: colorsForm.secondaryColor }}>Your Brand.</span>{" "}
                    <span style={{ color: colorsForm.primaryColor }}>Your Colors.</span>
                  </p>
                </div>
                <Button className="w-full" onClick={saveColors} disabled={saveMutation.isPending} data-testid="button-save-colors">
                  <Save className="w-4 h-4 mr-2" />
                  {saveMutation.isPending ? "Saving..." : "Save Colors"}
                </Button>
              </TabsContent>

              <TabsContent value="logo" className="space-y-4 mt-0">
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="logoUrl">Logo URL</Label>
                    <Input id="logoUrl" value={logoForm.logoUrl} onChange={(e) => setLogoForm({ ...logoForm, logoUrl: e.target.value })} placeholder="https://example.com/logo.png" data-testid="input-logo-url" />
                    <p className="text-xs text-muted-foreground">Leave blank to use default logo. Use a transparent PNG for best results.</p>
                  </div>
                  {logoForm.logoUrl && (
                    <div className="p-4 rounded-lg border text-center" data-testid="logo-preview">
                      <p className="text-xs text-muted-foreground mb-2">Logo Preview</p>
                      <img src={logoForm.logoUrl} alt="Logo preview" className="h-16 w-auto mx-auto" />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="faviconUrl">Favicon URL</Label>
                    <Input id="faviconUrl" value={logoForm.faviconUrl} onChange={(e) => setLogoForm({ ...logoForm, faviconUrl: e.target.value })} placeholder="https://example.com/favicon.png" data-testid="input-favicon-url" />
                  </div>
                  <Button className="w-full" onClick={saveLogo} disabled={saveMutation.isPending} data-testid="button-save-logo">
                    <Save className="w-4 h-4 mr-2" />
                    {saveMutation.isPending ? "Saving..." : "Save Logo & Favicon"}
                  </Button>
                </div>
              </TabsContent>

              <TabsContent value="hero" className="space-y-4 mt-0">
                <HeroSlidesEditor slides={heroSlides} onChange={setHeroSlides} />
                <Button className="w-full" onClick={saveHero} disabled={saveMutation.isPending} data-testid="button-save-hero">
                  <Save className="w-4 h-4 mr-2" />
                  {saveMutation.isPending ? "Saving..." : "Save Hero Slides"}
                </Button>
              </TabsContent>

              <TabsContent value="features" className="space-y-4 mt-0">
                <FeaturesEditor features={features} onChange={setFeatures} />
                <Button className="w-full" onClick={saveFeatures} disabled={saveMutation.isPending} data-testid="button-save-features">
                  <Save className="w-4 h-4 mr-2" />
                  {saveMutation.isPending ? "Saving..." : "Save Features"}
                </Button>
              </TabsContent>

              <TabsContent value="benefits" className="space-y-4 mt-0">
                <BenefitsEditor benefits={benefits} onChange={setBenefits} />
                <Button className="w-full" onClick={saveBenefits} disabled={saveMutation.isPending} data-testid="button-save-benefits">
                  <Save className="w-4 h-4 mr-2" />
                  {saveMutation.isPending ? "Saving..." : "Save Benefits"}
                </Button>
              </TabsContent>

              <TabsContent value="case-study" className="space-y-4 mt-0">
                <CaseStudyEditor caseStudy={caseStudy} onChange={setCaseStudy} />
                <Button className="w-full" onClick={saveCaseStudy} disabled={saveMutation.isPending} data-testid="button-save-case-study">
                  <Save className="w-4 h-4 mr-2" />
                  {saveMutation.isPending ? "Saving..." : "Save Case Study"}
                </Button>
              </TabsContent>

              <TabsContent value="users" className="mt-0">
                <UserManagementTab />
              </TabsContent>

              <TabsContent value="documents" className="mt-0">
                <ProjectDocumentsTab />
              </TabsContent>

              <TabsContent value="prompts" className="mt-0">
                <PromptsTab />
              </TabsContent>
            </Tabs>
          </div>
        </div>

        <div className="hidden lg:flex lg:w-1/2 flex-col bg-muted/30">
          <div className="flex items-center justify-between px-4 py-2 border-b bg-background">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Monitor className="w-4 h-4" />
              <span>Live Preview</span>
            </div>
            <Button variant="ghost" size="sm" onClick={refreshPreview} data-testid="button-refresh-preview">
              <RefreshCw className="w-4 h-4 mr-1" />
              Refresh
            </Button>
          </div>
          <div className="flex-1 relative">
            <iframe
              ref={iframeRef}
              src="/"
              className="w-full h-full border-0"
              title="Landing Page Preview"
              data-testid="iframe-preview"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
