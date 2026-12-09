import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { useBrand } from "@/lib/brand-context";
import { useAuth } from "@/hooks/use-auth";
import defaultLogo from "../assets/logo-transparent.png";
import { Button } from "@/components/ui/button";

type PublicHeaderProps = {
  onNavigate?: (sectionId: string) => void;
};

export function PublicHeader({ onNavigate }: PublicHeaderProps) {
  const brand = useBrand();
  const { isAuthenticated } = useAuth();
  const logoSrc = brand.logoUrl || defaultLogo;

  if (isAuthenticated) return null;

  return (
    <header className="public-nav">
      <div className="public-frame public-nav__inner">
        <Link href="/" className="public-brand" data-testid="public-header-logo">
          <img src={logoSrc} alt={brand.appName} className="public-brand__logo" />
          <span className="sr-only">{brand.appName}</span>
        </Link>

        <nav className="public-nav__links" aria-label="Public navigation">
          {onNavigate ? (
            <>
              <button onClick={() => onNavigate("how")} type="button">How it works</button>
              <button onClick={() => onNavigate("stories")} type="button">Why it matters</button>
            </>
          ) : (
            <>
              <Link href="/">How it works</Link>
              <Link href="/pricing">Pricing</Link>
            </>
          )}
        </nav>

        <div className="public-nav__actions">
          <Link href="/auth" className="public-text-link">Sign in</Link>
          <Link href="/auth?mode=register">
            <Button className="public-cta public-cta--compact" data-testid="public-header-cta">
              Start recording
              <ArrowRight aria-hidden="true" />
            </Button>
          </Link>
        </div>
      </div>
    </header>
  );
}

export function PublicFooter() {
  const brand = useBrand();
  const { isAuthenticated } = useAuth();
  const logoSrc = brand.logoUrl || defaultLogo;

  if (isAuthenticated) return null;

  return (
    <footer className="public-footer">
      <div className="public-frame public-footer__inner">
        <div className="public-footer__brand">
          <img src={logoSrc} alt={brand.appName} className="public-footer__logo" />
          <span>{brand.subtitle}</span>
        </div>
        <nav className="public-footer__links" aria-label="Footer navigation">
          <Link href="/">Home</Link>
          <Link href="/pricing">Pricing</Link>
          <Link href="/auth">Sign in</Link>
        </nav>
        <span className="public-footer__copyright">© {new Date().getFullYear()} {brand.appName}</span>
      </div>
    </footer>
  );
}