import { createContext, useContext, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BrandConfig } from "@shared/brand-config";
import { hexToHsl } from "@shared/brand-config";

const DEFAULT_BRAND: BrandConfig = {
  appName: "hear me out!",
  tagline: "Tell Your Story. Share Your Legacy.",
  subtitle: "For families, storytellers, writers & professionals",
  primaryColor: "#2196F3",
  secondaryColor: "#3CB371",
  logoUrl: null,
  faviconUrl: null,
  trialDays: 3,
  poweredByVisible: true,
};

const BrandContext = createContext<BrandConfig>(DEFAULT_BRAND);

export function BrandProvider({ children }: { children: React.ReactNode }) {
  const { data: brand } = useQuery<BrandConfig>({
    queryKey: ["/api/branding"],
    staleTime: 5 * 60 * 1000,
  });

  const config = brand || DEFAULT_BRAND;

  useEffect(() => {
    const root = document.documentElement;
    const primaryHsl = hexToHsl(config.primaryColor);
    const secondaryHsl = hexToHsl(config.secondaryColor);

    root.style.setProperty("--primary", primaryHsl);
    root.style.setProperty("--secondary", secondaryHsl);
    root.style.setProperty("--sidebar-primary", secondaryHsl);
    root.style.setProperty("--sidebar-ring", secondaryHsl);
    root.style.setProperty("--ring", secondaryHsl);
    root.style.setProperty("--chart-1", secondaryHsl);
    root.style.setProperty("--chart-2", primaryHsl);

    const accentH = primaryHsl.split(" ")[0];
    root.style.setProperty("--accent", `${accentH} 90% 95%`);
    root.style.setProperty("--accent-foreground", `${accentH} 90% 35%`);

    document.title = `${config.appName} - ${config.subtitle}`;

    if (config.faviconUrl) {
      const link = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
      if (link) link.href = config.faviconUrl;
    }
  }, [config]);

  return (
    <BrandContext.Provider value={config}>
      {children}
    </BrandContext.Provider>
  );
}

export function useBrand() {
  return useContext(BrandContext);
}
