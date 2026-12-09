import { Switch, Route, useLocation, Link } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Home as HomeIcon, Mic, Clock, Briefcase, User, LogOut, FolderOpen, Brain, BookText, BookMarked, Users, HeartHandshake } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { BrandProvider, useBrand } from "@/lib/brand-context";
import defaultLogo from "./assets/logo-transparent.png";
import { useState, useEffect } from "react";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import ShortcutHelpDialog from "@/components/ShortcutHelpDialog";

import Home from "@/pages/home";
import Record from "@/pages/record";
import Timeline from "@/pages/timeline";
import CaseStudies from "@/pages/case-studies";
import Collections from "@/pages/collections";
import Profile from "@/pages/profile";
import BrandingAdmin from "@/pages/branding-admin";
import ContentAdmin from "@/pages/content-admin";
import AgentDashboard from "@/pages/agent-dashboard";
import AdminCMS from "@/pages/admin-cms";
import AdminAuditLog from "@/pages/admin-audit-log";
import AuthPage from "@/pages/auth";
import NotFound from "@/pages/not-found";
import AskPage from "@/pages/ask";
import NarrativesPage from "@/pages/narratives";
import MemoirPage from "@/pages/memoir";
import SpacesPage from "@/pages/spaces";
import SpaceDetailPage from "@/pages/space-detail";
import SpaceJoinPage from "@/pages/space-join";
import SpaceGuestRecordPage from "@/pages/space-guest-record";
import PricingPage from "@/pages/pricing";
import RedeemPage from "@/pages/redeem";
import SharedRecordingPage from "@/pages/shared-recording";
import LegacyVoicePage from "@/pages/legacy-voice";
import { LegacyVoiceClaimPage, LegacyVoiceConversationPage } from "@/pages/legacy-voice-contact";
import LegacyVoiceAdminPage from "@/pages/legacy-voice-admin";
import { LegacyVoicePrivacyPage, LegacyVoiceTermsPage } from "@/pages/legacy-voice-legal";
import OnboardingTour from "@/components/OnboardingTour";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/auth" component={AuthPage} />
      <Route path="/record" component={Record} />
      <Route path="/timeline" component={Timeline} />
      <Route path="/case-studies" component={CaseStudies} />
      <Route path="/collections" component={Collections} />
      <Route path="/ask" component={AskPage} />
      <Route path="/narratives" component={NarrativesPage} />
      <Route path="/memoir" component={MemoirPage} />
      <Route path="/spaces" component={SpacesPage} />
      <Route path="/spaces/join" component={SpaceJoinPage} />
      <Route path="/spaces/:id/guest-record" component={SpaceGuestRecordPage} />
      <Route path="/spaces/:id" component={SpaceDetailPage} />
      <Route path="/profile" component={Profile} />
      <Route path="/pricing" component={PricingPage} />
      <Route path="/legacy-voice/claim" component={LegacyVoiceClaimPage} />
      <Route path="/legacy-voice/:profileId" component={LegacyVoiceConversationPage} />
      <Route path="/legacy-voice" component={LegacyVoicePage} />
      <Route path="/terms" component={LegacyVoiceTermsPage} />
      <Route path="/privacy" component={LegacyVoicePrivacyPage} />
      <Route path="/redeem" component={RedeemPage} />
      <Route path="/shared/recording/:token" component={SharedRecordingPage} />
      <Route path="/admin" component={AdminCMS} />
      <Route path="/admin/branding" component={BrandingAdmin} />
      <Route path="/admin/content" component={ContentAdmin} />
      <Route path="/admin/agents" component={AgentDashboard} />
      <Route path="/admin/audit-log" component={AdminAuditLog} />
      <Route path="/admin/legacy-voice" component={LegacyVoiceAdminPage} />
      <Route component={NotFound} />
    </Switch>
  );
}

function AppHeader() {
  const { user, logout, isLoggingOut } = useAuth();
  const brand = useBrand();
  const logoSrc = brand.logoUrl || defaultLogo;

  return (
    <header className="sticky top-0 z-50 bg-background/95 backdrop-blur-sm border-b">
      <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between">
        <Link href="/">
          <div className="flex items-center gap-2 cursor-pointer" data-testid="header-logo">
            <img src={logoSrc} alt={brand.appName} className="h-8 w-auto" />
          </div>
        </Link>

        <nav className="hidden md:flex items-center gap-1" data-testid="header-nav">
          <Link href="/">
            <Button variant="ghost" size="sm" data-testid="header-nav-home">Home</Button>
          </Link>
          <Link href="/record">
            <Button variant="ghost" size="sm" data-testid="header-nav-record">Record</Button>
          </Link>
          <Link href="/timeline">
            <Button variant="ghost" size="sm" data-testid="header-nav-timeline">Timeline</Button>
          </Link>
          <Link href="/ask">
            <Button variant="ghost" size="sm" data-testid="header-nav-ask">Ask</Button>
          </Link>
          <Link href="/narratives">
            <Button variant="ghost" size="sm" data-testid="header-nav-narratives">Narratives</Button>
          </Link>
          <Link href="/spaces">
            <Button variant="ghost" size="sm" data-testid="header-nav-spaces">Spaces</Button>
          </Link>
          <Link href="/collections">
            <Button variant="ghost" size="sm" data-testid="header-nav-collections">Collections</Button>
          </Link>
          <Link href="/memoir">
            <Button variant="ghost" size="sm" data-testid="header-nav-memoir">Memoir</Button>
          </Link>
          <Link href="/legacy-voice">
            <Button variant="ghost" size="sm" data-testid="header-nav-legacy-voice"><HeartHandshake className="mr-1 h-4 w-4" />Legacy Voice</Button>
          </Link>
          <Link href="/pricing">
            <Button variant="ghost" size="sm" data-testid="header-nav-pricing">Pricing</Button>
          </Link>
          <Link href="/profile">
            <Button variant="ghost" size="sm" data-testid="header-nav-profile">Profile</Button>
          </Link>
          {user?.role === "superAdmin" && (
            <Link href="/admin/legacy-voice">
              <Button variant="ghost" size="sm" data-testid="header-nav-legacy-voice-admin">Legacy review</Button>
            </Link>
          )}
        </nav>

        <div className="flex items-center gap-3">
          {user && (
            <span className="text-sm text-muted-foreground hidden sm:inline" data-testid="header-user-name">
              {user.firstName || user.email}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => logout()}
            disabled={isLoggingOut}
            aria-label="Log out"
            data-testid="button-logout"
          >
            <LogOut className="w-4 h-4 mr-1" />
            <span className="hidden sm:inline">Log Out</span>
          </Button>
        </div>
      </div>
    </header>
  );
}

function BottomNav() {
  const [location] = useLocation();

  const navItems = [
    { href: "/", icon: HomeIcon, label: "Home" },
    { href: "/record", icon: Mic, label: "Record" },
    { href: "/timeline", icon: Clock, label: "Timeline" },
    { href: "/spaces", icon: Users, label: "Spaces" },
    { href: "/ask", icon: Brain, label: "Ask" },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-background/95 backdrop-blur-sm border-t z-50">
      <div className="flex items-center justify-around h-16 max-w-lg mx-auto">
        {navItems.map(({ href, icon: Icon, label }) => {
          const isActive = location === href || (href !== "/" && location.startsWith(href));
          const isRecord = href === "/record";
          
          return (
            <Link key={href} href={href}>
              <button
                className={`flex flex-col items-center justify-center w-16 h-full transition-colors ${
                  isActive 
                    ? "text-primary" 
                    : "text-muted-foreground"
                }`}
                data-testid={`nav-${label.toLowerCase()}`}
              >
                <div className={`p-2 rounded-full transition-colors ${
                  isRecord && isActive 
                    ? "bg-primary text-primary-foreground" 
                    : isRecord 
                    ? "bg-primary/10 text-primary"
                    : isActive 
                    ? "bg-primary/10" 
                    : ""
                }`}>
                  <Icon className="w-5 h-5" />
                </div>
                <span className={`text-[10px] mt-1 font-medium ${
                  isActive ? "text-primary" : ""
                }`}>
                  {label}
                </span>
              </button>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

function AppContent() {
  const { isAuthenticated, isLoading } = useAuth();
  const [location, setLocation] = useLocation();
  const [shortcutDialogOpen, setShortcutDialogOpen] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem("largerText");
    if (saved === "true") {
      document.documentElement.classList.add("larger-text");
    } else {
      document.documentElement.classList.remove("larger-text");
    }
  }, []);

  useKeyboardShortcuts([
    {
      key: "?",
      description: "Show keyboard shortcuts",
      handler: () => setShortcutDialogOpen(true),
    },
    {
      key: "n",
      description: "New recording",
      handler: () => setLocation("/record"),
    },
  ]);

  const publicPaths = ["/", "/auth", "/pricing", "/redeem", "/terms", "/privacy"];
  const isPublicPath = publicPaths.includes(location) || location.startsWith("/spaces/join") || location.includes("/guest-record") || location.startsWith("/shared/recording/");
  const isLegacyClaimPath = location.startsWith("/legacy-voice/claim");

  if (!isAuthenticated && !isLoading && !isPublicPath && !isLegacyClaimPath) {
    setLocation("/auth");
    return null;
  }

  if (!isAuthenticated && !isLoading && isPublicPath) {
    return (
      <div className="min-h-screen bg-background">
        <Router />
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen bg-background">
      {isAuthenticated && <AppHeader />}
      <main className={`flex-1 flex flex-col ${isAuthenticated ? "pb-16" : ""}`}>
        <Router />
      </main>
      {isAuthenticated && <BottomNav />}
      {isAuthenticated && <OnboardingTour />}
      <ShortcutHelpDialog open={shortcutDialogOpen} onClose={() => setShortcutDialogOpen(false)} />
    </div>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrandProvider>
        <TooltipProvider>
          <AppContent />
          <Toaster />
        </TooltipProvider>
      </BrandProvider>
    </QueryClientProvider>
  );
}

export default App;
