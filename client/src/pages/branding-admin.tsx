import { useState, useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useBrand } from "@/lib/brand-context";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, Palette, Type, Image, Eye, Save, FileText } from "lucide-react";
import { Link } from "wouter";
import type { BrandConfig } from "@shared/brand-config";

export default function BrandingAdmin() {
  const { isAuthenticated, isSuperAdmin, login } = useAuth();
  const brand = useBrand();
  const { toast } = useToast();

  const { data: config } = useQuery<BrandConfig>({
    queryKey: ["/api/branding"],
  });

  const [form, setForm] = useState({
    appName: "",
    tagline: "",
    subtitle: "",
    primaryColor: "#2196F3",
    secondaryColor: "#3CB371",
    logoUrl: "",
    faviconUrl: "",
    trialDays: 3,
    poweredByVisible: true,
  });

  useEffect(() => {
    if (config) {
      setForm({
        appName: config.appName || "",
        tagline: config.tagline || "",
        subtitle: config.subtitle || "",
        primaryColor: config.primaryColor || "#2196F3",
        secondaryColor: config.secondaryColor || "#3CB371",
        logoUrl: config.logoUrl || "",
        faviconUrl: config.faviconUrl || "",
        trialDays: config.trialDays ?? 3,
        poweredByVisible: config.poweredByVisible ?? true,
      });
    }
  }, [config]);

  const saveMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      const res = await apiRequest("PUT", "/api/branding", {
        ...data,
        logoUrl: data.logoUrl || null,
        faviconUrl: data.faviconUrl || null,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/branding"] });
      toast({ title: "Branding saved", description: "Your brand settings have been updated." });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to save branding settings.", variant: "destructive" });
    },
  });

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-screen p-4">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6 text-center space-y-4">
            <p className="text-muted-foreground">Please log in to access branding settings.</p>
            <Button onClick={() => login()} data-testid="button-login-branding">Log In</Button>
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
    <div className="min-h-screen bg-background p-4 pb-20">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/profile">
            <Button variant="ghost" size="icon" data-testid="button-back">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold" data-testid="text-page-title">White Label Settings</h1>
            <p className="text-sm text-muted-foreground">Customize the branding for your licensed instance</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Type className="w-5 h-5" />
              Identity
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="appName">App Name</Label>
              <Input
                id="appName"
                value={form.appName}
                onChange={(e) => setForm({ ...form, appName: e.target.value })}
                placeholder="hear me out!"
                data-testid="input-app-name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tagline">Tagline</Label>
              <Input
                id="tagline"
                value={form.tagline}
                onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                placeholder="Tell Your Story. Share Your Legacy."
                data-testid="input-tagline"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="subtitle">Subtitle</Label>
              <Input
                id="subtitle"
                value={form.subtitle}
                onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                placeholder="For families, storytellers, writers & professionals"
                data-testid="input-subtitle"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="trialDays">Free Trial Days</Label>
              <Input
                id="trialDays"
                type="number"
                min={0}
                max={90}
                value={form.trialDays}
                onChange={(e) => setForm({ ...form, trialDays: parseInt(e.target.value) || 0 })}
                data-testid="input-trial-days"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Palette className="w-5 h-5" />
              Colors
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="primaryColor">Primary Color</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    id="primaryColor"
                    value={form.primaryColor}
                    onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                    className="w-10 h-10 rounded border cursor-pointer"
                    data-testid="input-primary-color"
                  />
                  <Input
                    value={form.primaryColor}
                    onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                    className="font-mono text-sm"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="secondaryColor">Secondary Color</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    id="secondaryColor"
                    value={form.secondaryColor}
                    onChange={(e) => setForm({ ...form, secondaryColor: e.target.value })}
                    className="w-10 h-10 rounded border cursor-pointer"
                    data-testid="input-secondary-color"
                  />
                  <Input
                    value={form.secondaryColor}
                    onChange={(e) => setForm({ ...form, secondaryColor: e.target.value })}
                    className="font-mono text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="p-4 rounded-lg border space-y-2" data-testid="color-preview">
              <p className="text-xs text-muted-foreground">Preview</p>
              <div className="flex gap-2">
                <div className="h-8 flex-1 rounded" style={{ background: form.primaryColor }} />
                <div className="h-8 flex-1 rounded" style={{ background: form.secondaryColor }} />
                <div className="h-8 flex-1 rounded" style={{ background: `linear-gradient(135deg, ${form.secondaryColor}, ${form.primaryColor})` }} />
              </div>
              <p className="text-lg font-bold">
                <span style={{ color: form.secondaryColor }}>Your Brand.</span>{" "}
                <span style={{ color: form.primaryColor }}>Your Colors.</span>
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Image className="w-5 h-5" />
              Logo & Icons
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="logoUrl">Logo URL</Label>
              <Input
                id="logoUrl"
                value={form.logoUrl}
                onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
                placeholder="https://example.com/logo.png"
                data-testid="input-logo-url"
              />
              <p className="text-xs text-muted-foreground">Leave blank to use default logo. Use a transparent PNG for best results.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="faviconUrl">Favicon URL</Label>
              <Input
                id="faviconUrl"
                value={form.faviconUrl}
                onChange={(e) => setForm({ ...form, faviconUrl: e.target.value })}
                placeholder="https://example.com/favicon.png"
                data-testid="input-favicon-url"
              />
            </div>
            {form.logoUrl && (
              <div className="p-4 rounded-lg border text-center" data-testid="logo-preview">
                <p className="text-xs text-muted-foreground mb-2">Logo Preview</p>
                <img src={form.logoUrl} alt="Logo preview" className="h-16 w-auto mx-auto" />
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Eye className="w-5 h-5" />
              Display Options
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <Label>Show "Powered by hear me out!"</Label>
                <p className="text-xs text-muted-foreground">Display attribution in the footer</p>
              </div>
              <Switch
                checked={form.poweredByVisible}
                onCheckedChange={(val) => setForm({ ...form, poweredByVisible: val })}
                data-testid="switch-powered-by"
              />
            </div>
          </CardContent>
        </Card>

        <Button
          size="lg"
          className="w-full"
          onClick={() => saveMutation.mutate(form)}
          disabled={saveMutation.isPending}
          data-testid="button-save-branding"
        >
          <Save className="w-4 h-4 mr-2" />
          {saveMutation.isPending ? "Saving..." : "Save Branding Settings"}
        </Button>

        <Link href="/admin/content">
          <Button
            variant="outline"
            size="lg"
            className="w-full"
            data-testid="button-go-to-content"
          >
            <FileText className="w-4 h-4 mr-2" />
            Edit Landing Page Content
          </Button>
        </Link>
      </div>
    </div>
  );
}
