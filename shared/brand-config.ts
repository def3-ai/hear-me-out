import { z } from "zod";

export const heroSlideSchema = z.object({
  badge: z.string(),
  title: z.string(),
  titleHighlight: z.string(),
  description: z.string(),
  features: z.array(z.object({
    icon: z.string(),
    text: z.string(),
  })),
});

export const featureCardSchema = z.object({
  title: z.string(),
  desc: z.string(),
});

export const benefitItemSchema = z.object({
  title: z.string(),
  description: z.string(),
});

export const benefitsContentSchema = z.object({
  heading: z.string(),
  subheading: z.string(),
  items: z.array(benefitItemSchema),
});

export const caseStudyStat = z.object({
  value: z.string(),
  label: z.string(),
});

export const caseStudyContentSchema = z.object({
  heading: z.string(),
  quote: z.string(),
  attribution: z.string(),
  attributionSub: z.string(),
  stats: z.array(caseStudyStat),
});

export const brandConfigSchema = z.object({
  appName: z.string().default("hear me out!"),
  tagline: z.string().default("Tell Your Story. Share Your Legacy."),
  subtitle: z.string().default("For families, storytellers, writers & professionals"),
  primaryColor: z.string().default("#2196F3"),
  secondaryColor: z.string().default("#3CB371"),
  logoUrl: z.string().nullable().default(null),
  faviconUrl: z.string().nullable().default(null),
  heroSlides: z.array(heroSlideSchema).optional(),
  featuresContent: z.array(featureCardSchema).optional(),
  benefitsContent: benefitsContentSchema.optional(),
  caseStudyContent: caseStudyContentSchema.optional(),
  trialDays: z.number().default(3),
  poweredByVisible: z.boolean().default(true),
  documentClientName: z.string().nullable().optional(),
  documentAuthor: z.string().nullable().optional(),
});

export type BrandConfig = z.infer<typeof brandConfigSchema>;
export type HeroSlide = z.infer<typeof heroSlideSchema>;
export type FeatureCard = z.infer<typeof featureCardSchema>;
export type BenefitsContent = z.infer<typeof benefitsContentSchema>;
export type CaseStudyContent = z.infer<typeof caseStudyContentSchema>;

export const DEFAULT_BRAND_CONFIG: BrandConfig = {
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

export function hexToHsl(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      case b: h = ((r - g) / d + 4) / 6; break;
    }
  }

  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}
