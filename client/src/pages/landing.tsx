import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useBrand } from "@/lib/brand-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AnimatedHeroHeading } from "@/components/AnimatedHeroHeading";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";
import {
  ArrowRight,
  Check,
  FileText,
  Heart,
  Mic,
  Quote,
  Sparkles,
  Upload,
  Users,
  X,
} from "lucide-react";
import type { BenefitsContent, CaseStudyContent, FeatureCard } from "@shared/brand-config";

const DEFAULT_HERO_SLIDES = [
  {
    title: "Your Stories Deserve",
    titleHighlight: "to Live Forever.",
    description: "Record voice and video memories that are automatically transcribed and beautifully organized on your personal timeline. Start free — 5 recordings a month, no credit card.",
    features: [],
  },
  {
    title: "Press Record.",
    titleHighlight: "We Handle the Rest.",
    description: "AI-powered transcription, automatic date extraction, and intelligent organization make preserving your stories as simple as speaking out loud.",
    features: [],
  },
  {
    title: "No Tech Skills Needed.",
    titleHighlight: "Anyone Can Do This.",
    description: "A clean, intuitive design built for every generation. No complicated setup, no confusing menus — just open the app and start telling your story.",
    features: [],
  },
];

const DEFAULT_FEATURES: FeatureCard[] = [
  { title: "Voice Recording", desc: "Start free with 5 recordings per month; Premium includes unlimited recordings." },
  { title: "File Upload", desc: "Bring in recordings you already have." },
  { title: "AI Transcription", desc: "Every word is captured automatically." },
  { title: "Automated Timeline", desc: "Memories land in the right place, by date." },
];

const DEFAULT_BENEFITS: BenefitsContent = {
  heading: "Don't Let Their Stories Disappear",
  subheading: "The stories that matter most — grandparents, parents, mentors — are slipping away. hear me out! makes it easy to capture them before it's too late.",
  items: [
    { title: "Preserve Family History", description: "Record grandparents, parents, and loved ones in their own words — before those stories are gone forever." },
    { title: "Share Across Generations", description: "Create a lasting archive your children and grandchildren will return to for decades." },
    { title: "Speak Naturally, We'll Handle the Rest", description: "No typing, no editing. Just talk — and we transcribe, organize, and store it automatically." },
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

const FEATURE_ICONS: Record<string, React.ElementType> = {
  "Voice Recording": Mic,
  "File Upload": Upload,
  "AI Transcription": FileText,
  "Automated Timeline": Sparkles,
};

const WAVE_BARS = [14, 25, 35, 19, 46, 29, 53, 23, 32, 43, 17, 29, 38, 48, 22, 31, 37, 42, 20, 28, 34, 46, 24, 17, 38, 49, 22, 27, 33, 40, 25, 20, 44, 29];

function HeroVisual({
  title,
  description,
  current,
  total,
  onSelect,
}: {
  title: string;
  description: string;
  current: number;
  total: number;
  onSelect: (index: number) => void;
}) {
  return (
    <div className="w-full max-w-[28rem] mx-auto">
      <div className="public-card p-7 sm:p-8">
        <div className="flex items-center gap-3 pb-5 border-b border-[var(--public-line)]">
          <div className="w-10 h-10 rounded-full bg-[var(--public-green)] text-white flex items-center justify-center">
            <Mic className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <p className="font-semibold text-sm leading-tight">{title}</p>
            <p className="text-xs text-[var(--public-soft-ink)] mt-1">Transcribing live</p>
          </div>
        </div>
        <div className="h-16 flex items-center gap-[3px] my-7" aria-hidden="true">
          {WAVE_BARS.map((height, index) => (
            <span
              key={index}
              className="block w-[5px] rounded-full animate-[pulse_2s_ease-in-out_infinite]"
              style={{
                height,
                animationDelay: `${index * 55}ms`,
                backgroundColor: index % 3 === 0 ? "var(--public-green)" : index % 3 === 1 ? "var(--public-blue)" : "#dce9df",
              }}
            />
          ))}
        </div>
        <p className="font-serif italic text-[1.08rem] leading-relaxed text-[var(--public-soft-ink)] min-h-[5.5rem]">
          “{description}”
        </p>
        <div className="flex items-center gap-2 mt-6 pt-4 border-t border-[var(--public-line)] text-xs text-[var(--public-soft-ink)]">
          <Check className="w-4 h-4 text-[var(--public-green)]" aria-hidden="true" />
          Added to your timeline automatically
        </div>
      </div>
      <div className="flex justify-center gap-2 mt-5" aria-label="Choose a story preview">
        {Array.from({ length: total }, (_, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onSelect(index)}
            className={`w-2 h-2 rounded-full transition-transform ${index === current ? "bg-[var(--public-green)] scale-125" : "bg-[var(--public-line)]"}`}
            aria-label={`Show story preview ${index + 1}`}
            aria-current={index === current ? "true" : undefined}
          />
        ))}
      </div>
    </div>
  );
}

export default function Landing() {
  const { login } = useAuth();
  const brand = useBrand();
  const [current, setCurrent] = useState(0);
  const [heroAnimationRun, setHeroAnimationRun] = useState(0);
  const [trialPopupFeature, setTrialPopupFeature] = useState<string | null>(null);

  const slides = useMemo(
    () => brand.heroSlides && brand.heroSlides.length > 0 ? brand.heroSlides : DEFAULT_HERO_SLIDES,
    [brand.heroSlides],
  );
  const featureCards = brand.featuresContent?.length ? brand.featuresContent : DEFAULT_FEATURES;
  const benefits = brand.benefitsContent || DEFAULT_BENEFITS;
  const caseStudy = brand.caseStudyContent || DEFAULT_CASE_STUDY;
  const steps = useMemo(() => {
    const preferred = ["Voice Recording", "AI Transcription", "Automated Timeline"]
      .map((title) => featureCards.find((feature) => feature.title === title))
      .filter((feature): feature is FeatureCard => Boolean(feature));
    return preferred.length === 3 ? preferred : featureCards.slice(0, 3);
  }, [featureCards]);

  const activeSlide = slides[current] || slides[0];
  const selectHeroSlide = useCallback((index: number) => {
    setCurrent(index);
    setHeroAnimationRun((run) => run + 1);
  }, []);

  useEffect(() => {
    document.title = `${brand.appName} — Capture & Share Your Life Stories`;
  }, [brand.appName]);

  useEffect(() => {
    if (slides.length < 2) return;
    const timer = window.setInterval(() => setCurrent((value) => (value + 1) % slides.length), 5000);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  const scrollToSection = useCallback((id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  }, []);

  return (
    <div className="public-site min-h-screen">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] public-cta">
        Skip to main content
      </a>
      <PublicHeader onNavigate={scrollToSection} />

      <main id="main-content">
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 pointer-events-none opacity-70" style={{ background: "radial-gradient(circle at 87% 28%, rgba(60,179,113,.12), transparent 21rem), radial-gradient(circle at 13% 76%, rgba(77,150,200,.08), transparent 20rem)" }} />
          <div className="public-frame relative grid lg:grid-cols-[1.05fr_.95fr] gap-12 lg:gap-16 items-center py-16 md:py-24">
            <div className="max-w-[38rem]">
              <p className="public-kicker mb-5">Voice & video memories</p>
              <AnimatedHeroHeading
                key={`${current}-${heroAnimationRun}-${activeSlide.title}-${activeSlide.titleHighlight}`}
                title={activeSlide.title}
                highlight={activeSlide.titleHighlight}
              />
              <p className="mt-7 max-w-[31rem] text-base sm:text-lg leading-8 text-[var(--public-soft-ink)]" data-testid="text-tagline">
                {activeSlide.description}
              </p>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 mt-8">
                <Button className="public-cta min-h-12" size="lg" onClick={() => login("register")} data-testid="button-get-started">
                  Start recording — free <Mic className="w-4 h-4" aria-hidden="true" />
                </Button>
                <Button className="public-outline min-h-12" size="lg" variant="outline" onClick={() => scrollToSection("how")} data-testid="button-learn-more">
                  See how it works <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Button>
              </div>
              <p className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[var(--public-ink)]">
                <Check className="w-4 h-4 text-[var(--public-green)]" aria-hidden="true" />
                Free to start. No credit card required.
              </p>
            </div>
            <HeroVisual
              title={`${activeSlide.title} ${activeSlide.titleHighlight}`}
              description={activeSlide.description}
              current={current}
              total={slides.length}
              onSelect={selectHeroSlide}
            />
          </div>
        </section>

        <section id="stories" className="public-section public-section--mint">
          <div className="public-frame">
            <div className="max-w-[36rem] mb-12">
              <p className="public-kicker mb-4">Why it matters</p>
              <h2 className="text-4xl sm:text-5xl leading-tight">{benefits.heading}</h2>
              <p className="mt-5 text-[var(--public-soft-ink)] leading-7">{benefits.subheading}</p>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-7">
              {benefits.items.map((item, index) => {
                const Icon = [Heart, Users, Sparkles][index % 3];
                const colors = ["var(--public-green)", "var(--public-blue)", "var(--public-lilac)"];
                return (
                  <article key={item.title} className="flex flex-col gap-4">
                    <div className="w-12 h-12 rounded-full flex items-center justify-center text-white" style={{ backgroundColor: colors[index % colors.length] }}>
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <h3 className="font-semibold text-lg">{item.title}</h3>
                    <p className="text-sm leading-6 text-[var(--public-soft-ink)]">{item.description}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="features" className="public-section">
          <div className="public-frame">
            <div className="max-w-[35rem] mb-12">
              <p className="public-kicker mb-4">What it keeps</p>
              <h2 className="text-4xl sm:text-5xl leading-tight">Everything you need to preserve your story</h2>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {featureCards.map((feature, index) => {
                const Icon = FEATURE_ICONS[feature.title] || Sparkles;
                const colors = ["var(--public-green)", "var(--public-blue)", "var(--public-lilac)", "var(--public-green-deep)"];
                return (
                  <button
                    type="button"
                    key={feature.title}
                    onClick={() => setTrialPopupFeature(feature.title)}
                    className="public-card text-left p-6 transition-transform hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--public-green)]"
                    data-testid={`card-feature-${feature.title.toLowerCase().replace(/\s+/g, "-")}`}
                  >
                    <span className="w-11 h-11 rounded-full flex items-center justify-center text-white" style={{ backgroundColor: colors[index % colors.length] }}>
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </span>
                    <span className="block font-semibold text-lg mt-5">{feature.title}</span>
                    <span className="block text-sm leading-6 text-[var(--public-soft-ink)] mt-2">{feature.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section id="how" className="public-section">
          <div className="public-frame">
            <div className="max-w-[33rem] mb-14">
              <p className="public-kicker mb-4">How it works</p>
              <h2 className="text-4xl sm:text-5xl leading-tight">Everything you need, without the busywork</h2>
            </div>
            <div className="grid md:grid-cols-3 gap-10 md:gap-8">
              {steps.map((feature, index) => {
                const Icon = FEATURE_ICONS[feature.title] || Sparkles;
                const colors = ["var(--public-green)", "var(--public-blue)", "var(--public-lilac)"];
                return (
                  <article key={feature.title} className="relative">
                    <div className="w-12 h-12 rounded-full text-white flex items-center justify-center" style={{ backgroundColor: colors[index] }}>
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <p className="font-serif italic text-4xl mt-6" style={{ color: colors[index] }}>0{index + 1}</p>
                    <h3 className="font-semibold text-xl mt-4">{feature.title}</h3>
                    <p className="mt-3 text-[var(--public-soft-ink)] leading-7">{feature.desc}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="public-section public-section--mint">
          <div className="public-frame grid lg:grid-cols-[.75fr_1.25fr] gap-12 lg:gap-16 items-center">
            <div>
              <p className="public-kicker mb-4">The timeline</p>
              <h2 className="text-4xl sm:text-5xl leading-tight">A living record, not a folder of files</h2>
              <p className="mt-6 text-[var(--public-soft-ink)] leading-7">{benefits.subheading}</p>
            </div>
            <div className="public-card p-7 sm:p-9">
              <div className="relative before:absolute before:left-[5px] before:top-2 before:bottom-4 before:w-px before:bg-[var(--public-line)]">
                {benefits.items.map((item, index) => (
                  <div key={item.title} className="relative grid grid-cols-[28px_1fr] gap-4 pb-7 last:pb-0">
                    <span className="relative z-10 mt-1.5 w-3 h-3 rounded-full bg-[var(--public-green)] border-[3px] border-white" />
                    <div>
                      <p className="text-xs font-semibold text-[var(--public-soft-ink)] mb-1">Memory {index + 1}</p>
                      <h3 className="font-semibold">{item.title}</h3>
                      <p className="text-sm leading-6 text-[var(--public-soft-ink)] mt-1">{item.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="public-section">
          <div className="public-frame max-w-[44rem] text-center">
            <Quote className="w-8 h-8 fill-[var(--public-green)] text-[var(--public-green)] mx-auto mb-6" aria-hidden="true" />
            <p className="public-display text-2xl sm:text-3xl italic leading-relaxed" data-testid="text-case-study-quote">
              “{caseStudy.quote}”
            </p>
            <p className="mt-6 font-semibold" data-testid="text-case-study-attribution">{caseStudy.attribution}</p>
            <p className="text-sm text-[var(--public-soft-ink)] mt-1">{caseStudy.attributionSub}</p>
            <div className="grid grid-cols-3 gap-4 mt-10 pt-8 border-t border-[var(--public-line)]">
              {caseStudy.stats.map((stat, index) => (
                <div key={stat.label} data-testid={`stat-${index}`}>
                  <p className="font-serif text-3xl sm:text-4xl">{stat.value}</p>
                  <p className="mt-1 text-xs text-[var(--public-soft-ink)]">{stat.label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-[var(--public-ink)] py-16 sm:py-20">
          <div className="public-frame flex flex-col md:flex-row items-start md:items-center justify-between gap-8">
            <div className="max-w-[31rem]">
              <p className="public-kicker text-[#87d6a4] mb-4">Your story starts here</p>
              <h2 className="text-4xl sm:text-5xl leading-tight text-white">Their stories are worth saving.</h2>
              <p className="mt-4 leading-7 text-[#bdcfc1]">Start recording today — it takes less than a minute.</p>
            </div>
            <Button className="public-cta min-h-12" size="lg" onClick={() => login("register")} data-testid="button-start-your-story">
              Record your first memory <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Button>
          </div>
        </section>
      </main>

      <PublicFooter />

      {trialPopupFeature && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#16231a]/55" onClick={() => setTrialPopupFeature(null)}>
          <Card className="public-card w-full max-w-sm relative" onClick={(event) => event.stopPropagation()} data-testid="popup-free-trial">
            <button onClick={() => setTrialPopupFeature(null)} className="absolute top-4 right-4 rounded-full p-1 text-[var(--public-soft-ink)] hover:bg-[var(--public-mint)]" aria-label="Close" data-testid="button-close-trial-popup">
              <X className="w-4 h-4" />
            </button>
            <CardContent className="p-8 text-center space-y-4">
              <div className="w-14 h-14 rounded-full mx-auto flex items-center justify-center bg-[var(--public-mint)]">
                <Sparkles className="w-6 h-6 text-[var(--public-green)]" />
              </div>
              <div>
                <h3 className="font-serif text-2xl">Try {trialPopupFeature} free</h3>
                <p className="mt-2 text-sm leading-6 text-[var(--public-soft-ink)]">
                  Start your {brand.trialDays}-day free trial to access {trialPopupFeature} and every other feature.
                </p>
              </div>
              <Button className="public-cta w-full" onClick={() => { setTrialPopupFeature(null); login("register"); }} data-testid="button-trial-signup">
                Start your free trial
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}