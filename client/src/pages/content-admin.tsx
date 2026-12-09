import { useState, useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, Save, Plus, Trash2, Layers, LayoutGrid, ListChecks, BookOpen } from "lucide-react";
import { Link } from "wouter";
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
  {
    badge: "POWERFUL FEATURES",
    title: "Smart Tools.",
    titleHighlight: "Effortless Experience.",
    description: "AI-powered transcription, automatic date extraction, and intelligent organization make preserving your stories as easy as pressing record.",
    features: [
      { icon: "Sparkles", text: "AI transcription" },
      { icon: "Calendar", text: "Auto date detection" },
      { icon: "Upload", text: "File upload support" },
    ],
  },
  {
    badge: "SIMPLE INTERFACE",
    title: "One Tap to Record.",
    titleHighlight: "Zero Learning Curve.",
    description: "A clean, intuitive design that anyone can use. No complicated setup, no confusing menus. Just open the app and start recording your story.",
    features: [
      { icon: "Zap", text: "Instant recording" },
      { icon: "Globe", text: "Works on any device" },
      { icon: "Download", text: "Offline backup" },
    ],
  },
];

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
              <Button
                variant="ghost"
                size="icon"
                onClick={() => removeSlide(si)}
                data-testid={`button-remove-slide-${si}`}
              >
                <Trash2 className="w-4 h-4 text-destructive" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Badge Text</Label>
                <Input
                  value={slide.badge}
                  onChange={(e) => updateSlide(si, "badge", e.target.value)}
                  placeholder="e.g. TELL YOUR STORY"
                  data-testid={`input-slide-badge-${si}`}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Title</Label>
                <Input
                  value={slide.title}
                  onChange={(e) => updateSlide(si, "title", e.target.value)}
                  placeholder="e.g. Capture Memories."
                  data-testid={`input-slide-title-${si}`}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Title Highlight (accent color)</Label>
              <Input
                value={slide.titleHighlight}
                onChange={(e) => updateSlide(si, "titleHighlight", e.target.value)}
                placeholder="e.g. Share Your Legacy."
                data-testid={`input-slide-highlight-${si}`}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description</Label>
              <Textarea
                value={slide.description}
                onChange={(e) => updateSlide(si, "description", e.target.value)}
                rows={2}
                data-testid={`textarea-slide-desc-${si}`}
              />
            </div>
            <div className="space-y-2">
              <Label className="text-xs">Feature Chips</Label>
              {slide.features.map((f, fi) => (
                <div key={fi} className="flex items-center gap-2">
                  <Input
                    value={f.text}
                    onChange={(e) => updateFeatureText(si, fi, e.target.value)}
                    placeholder="Feature label"
                    className="flex-1"
                    data-testid={`input-slide-feature-${si}-${fi}`}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => removeFeature(si, fi)}
                    data-testid={`button-remove-feature-${si}-${fi}`}
                  >
                    <Trash2 className="w-3 h-3 text-destructive" />
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() => addFeature(si)}
                data-testid={`button-add-feature-${si}`}
              >
                <Plus className="w-3 h-3 mr-1" />
                Add Feature
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
      <Button variant="outline" onClick={addSlide} data-testid="button-add-slide">
        <Plus className="w-4 h-4 mr-2" />
        Add Slide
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
              <Input
                value={f.title}
                onChange={(e) => update(i, "title", e.target.value)}
                placeholder="Feature title"
                data-testid={`input-feature-title-${i}`}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description</Label>
              <Textarea
                value={f.desc}
                onChange={(e) => update(i, "desc", e.target.value)}
                rows={2}
                placeholder="Feature description"
                data-testid={`textarea-feature-desc-${i}`}
              />
            </div>
          </CardContent>
        </Card>
      ))}
      <Button variant="outline" onClick={add} data-testid="button-add-feature-card">
        <Plus className="w-4 h-4 mr-2" />
        Add Feature Card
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
        <Input
          value={benefits.heading}
          onChange={(e) => onChange({ ...benefits, heading: e.target.value })}
          placeholder="Record with Ease & Have Fun!"
          data-testid="input-benefits-heading"
        />
      </div>
      <div className="space-y-1">
        <Label>Section Subheading</Label>
        <Textarea
          value={benefits.subheading}
          onChange={(e) => onChange({ ...benefits, subheading: e.target.value })}
          rows={2}
          placeholder="Introductory paragraph..."
          data-testid="textarea-benefits-subheading"
        />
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
                <Input
                  value={item.title}
                  onChange={(e) => updateItem(i, "title", e.target.value)}
                  placeholder="Benefit title"
                  data-testid={`input-benefit-title-${i}`}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Description</Label>
                <Textarea
                  value={item.description}
                  onChange={(e) => updateItem(i, "description", e.target.value)}
                  rows={2}
                  placeholder="Benefit description"
                  data-testid={`textarea-benefit-desc-${i}`}
                />
              </div>
            </CardContent>
          </Card>
        ))}
        <Button variant="outline" onClick={addItem} data-testid="button-add-benefit">
          <Plus className="w-4 h-4 mr-2" />
          Add Benefit Item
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
        <Input
          value={caseStudy.heading}
          onChange={(e) => onChange({ ...caseStudy, heading: e.target.value })}
          placeholder="A Story Worth Preserving"
          data-testid="input-casestudy-heading"
        />
      </div>
      <div className="space-y-1">
        <Label>Quote / Blockquote</Label>
        <Textarea
          value={caseStudy.quote}
          onChange={(e) => onChange({ ...caseStudy, quote: e.target.value })}
          rows={4}
          placeholder="The main testimonial or story quote..."
          data-testid="textarea-casestudy-quote"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label>Attribution Name</Label>
          <Input
            value={caseStudy.attribution}
            onChange={(e) => onChange({ ...caseStudy, attribution: e.target.value })}
            placeholder="The Matriarch's Legacy"
            data-testid="input-casestudy-attribution"
          />
        </div>
        <div className="space-y-1">
          <Label>Attribution Subtitle</Label>
          <Input
            value={caseStudy.attributionSub}
            onChange={(e) => onChange({ ...caseStudy, attributionSub: e.target.value })}
            placeholder="A multi-generational family memoir"
            data-testid="input-casestudy-attribution-sub"
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label>Stats</Label>
        {caseStudy.stats.map((stat, i) => (
          <div key={i} className="flex items-center gap-2" data-testid={`stat-row-${i}`}>
            <Input
              value={stat.value}
              onChange={(e) => updateStat(i, "value", e.target.value)}
              placeholder="47"
              className="w-24"
              data-testid={`input-stat-value-${i}`}
            />
            <Input
              value={stat.label}
              onChange={(e) => updateStat(i, "label", e.target.value)}
              placeholder="Stories Recorded"
              className="flex-1"
              data-testid={`input-stat-label-${i}`}
            />
            <Button variant="ghost" size="icon" onClick={() => removeStat(i)} data-testid={`button-remove-stat-${i}`}>
              <Trash2 className="w-4 h-4 text-destructive" />
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={addStat} data-testid="button-add-stat">
          <Plus className="w-3 h-3 mr-1" />
          Add Stat
        </Button>
      </div>
    </div>
  );
}

export default function ContentAdmin() {
  const { isAuthenticated, isSuperAdmin, login } = useAuth();
  const { toast } = useToast();

  const { data: config } = useQuery<BrandConfig>({
    queryKey: ["/api/branding"],
  });

  const [heroSlides, setHeroSlides] = useState<HeroSlide[]>(DEFAULT_HERO_SLIDES);
  const [features, setFeatures] = useState<FeatureCard[]>(DEFAULT_FEATURES);
  const [benefits, setBenefits] = useState<BenefitsContent>(DEFAULT_BENEFITS);
  const [caseStudy, setCaseStudy] = useState<CaseStudyContent>(DEFAULT_CASE_STUDY);

  useEffect(() => {
    if (config) {
      if (config.heroSlides && config.heroSlides.length > 0) setHeroSlides(config.heroSlides);
      if (config.featuresContent && config.featuresContent.length > 0) setFeatures(config.featuresContent);
      if (config.benefitsContent) setBenefits(config.benefitsContent);
      if (config.caseStudyContent) setCaseStudy(config.caseStudyContent);
    }
  }, [config]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/branding", {
        heroSlides,
        featuresContent: features,
        benefitsContent: benefits,
        caseStudyContent: caseStudy,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/branding"] });
      toast({ title: "Content saved", description: "Landing page content has been updated." });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to save content.", variant: "destructive" });
    },
  });

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-screen p-4">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6 text-center space-y-4">
            <p className="text-muted-foreground">Please log in to access content settings.</p>
            <Button onClick={() => login()} data-testid="button-login-content">Log In</Button>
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
            <Link href="/profile">
              <Button variant="outline" data-testid="button-go-profile">Go to Profile</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background p-4 pb-24">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/admin/branding">
            <Button variant="ghost" size="icon" data-testid="button-back-to-branding">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold" data-testid="text-content-admin-title">Landing Page Content</h1>
            <p className="text-sm text-muted-foreground">Edit text and copy for all landing page sections</p>
          </div>
        </div>

        <Tabs defaultValue="hero" data-testid="content-tabs">
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="hero" data-testid="tab-hero">
              <Layers className="w-3 h-3 mr-1" />
              Hero
            </TabsTrigger>
            <TabsTrigger value="features" data-testid="tab-features">
              <LayoutGrid className="w-3 h-3 mr-1" />
              Features
            </TabsTrigger>
            <TabsTrigger value="benefits" data-testid="tab-benefits">
              <ListChecks className="w-3 h-3 mr-1" />
              Benefits
            </TabsTrigger>
            <TabsTrigger value="case-study" data-testid="tab-case-study">
              <BookOpen className="w-3 h-3 mr-1" />
              Case Study
            </TabsTrigger>
          </TabsList>

          <TabsContent value="hero" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Hero Carousel Slides</CardTitle>
                <p className="text-sm text-muted-foreground">Each slide rotates automatically on the landing page hero section.</p>
              </CardHeader>
              <CardContent>
                <HeroSlidesEditor slides={heroSlides} onChange={setHeroSlides} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="features" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Features Grid</CardTitle>
                <p className="text-sm text-muted-foreground">Cards shown in the "Everything You Need" section below the hero.</p>
              </CardHeader>
              <CardContent>
                <FeaturesEditor features={features} onChange={setFeatures} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="benefits" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Benefits Section</CardTitle>
                <p className="text-sm text-muted-foreground">The heading, intro paragraph, and bullet list in the Benefits section.</p>
              </CardHeader>
              <CardContent>
                <BenefitsEditor benefits={benefits} onChange={setBenefits} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="case-study" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Case Study Section</CardTitle>
                <p className="text-sm text-muted-foreground">The testimonial quote, attribution, and stats at the bottom of the landing page.</p>
              </CardHeader>
              <CardContent>
                <CaseStudyEditor caseStudy={caseStudy} onChange={setCaseStudy} />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <Button
          size="lg"
          className="w-full"
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
          data-testid="button-save-content"
        >
          <Save className="w-4 h-4 mr-2" />
          {saveMutation.isPending ? "Saving..." : "Save Content"}
        </Button>
      </div>
    </div>
  );
}
