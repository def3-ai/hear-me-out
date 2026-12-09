import { useEffect, useState } from "react";

const MAX_TYPING_DURATION_MS = 2_000;
const MAX_CHARACTER_DELAY_MS = 42;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function prefersReducedMotionByDefault() {
  return typeof window !== "undefined" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function AnimatedHeroHeading({
  title,
  highlight,
}: {
  title: string;
  highlight: string;
}) {
  const titleCharacters = Array.from(title);
  const highlightCharacters = Array.from(highlight);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(prefersReducedMotionByDefault);
  const [typedTitleCount, setTypedTitleCount] = useState(() => (
    prefersReducedMotion ? titleCharacters.length : 0
  ));
  const [typedHighlightCount, setTypedHighlightCount] = useState(() => (
    prefersReducedMotion ? highlightCharacters.length : 0
  ));
  const [isTyping, setIsTyping] = useState(() => !prefersReducedMotion);

  useEffect(() => {
    const mediaQuery = window.matchMedia(REDUCED_MOTION_QUERY);
    const updatePreference = () => setPrefersReducedMotion(mediaQuery.matches);
    mediaQuery.addEventListener("change", updatePreference);

    return () => mediaQuery.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    setTypedTitleCount(prefersReducedMotion ? titleCharacters.length : 0);
    setTypedHighlightCount(prefersReducedMotion ? highlightCharacters.length : 0);

    if (prefersReducedMotion) {
      setIsTyping(false);
      return;
    }

    const totalCharacters = titleCharacters.length + highlightCharacters.length;
    if (totalCharacters === 0) {
      setIsTyping(false);
      return;
    }

    setIsTyping(true);
    let typedCount = 0;
    const characterDelay = Math.min(
      MAX_CHARACTER_DELAY_MS,
      MAX_TYPING_DURATION_MS / totalCharacters,
    );
    const timer = window.setInterval(() => {
      typedCount += 1;

      if (typedCount <= titleCharacters.length) {
        setTypedTitleCount(typedCount);
      } else {
        setTypedHighlightCount(typedCount - titleCharacters.length);
      }

      if (typedCount >= totalCharacters) {
        window.clearInterval(timer);
        setIsTyping(false);
      }
    }, characterDelay);

    return () => window.clearInterval(timer);
  }, [highlight, prefersReducedMotion, title]);

  const visibleTitle = titleCharacters.slice(0, typedTitleCount).join("");
  const visibleHighlight = highlightCharacters.slice(0, typedHighlightCount).join("");
  const cursorOnTitle = isTyping && typedTitleCount < titleCharacters.length;
  const cursorOnHighlight = isTyping
    && typedTitleCount === titleCharacters.length
    && highlightCharacters.length > 0;

  return (
    <h1 className="relative text-[clamp(3.1rem,6vw,5.4rem)] leading-[0.98]">
      <span className="sr-only" data-testid="hero-accessible-heading">
        {title} {highlight}
      </span>
      <span className="invisible block" aria-hidden="true">
        <span className="block">{title || "\u00a0"}</span>
        <span className="block text-[var(--public-green-deep)]">{highlight || "\u00a0"}</span>
      </span>
      <span className="absolute inset-0 block" aria-hidden="true" data-testid="hero-animated-copy">
        <span className="block">
          {visibleTitle}
          {cursorOnTitle && (
            <span className="ml-[0.05em] inline-block h-[0.8em] animate-pulse border-l-2 border-current align-[-0.08em]" />
          )}
        </span>
        <span className="block text-[var(--public-green-deep)]">
          {visibleHighlight}
          {cursorOnHighlight && (
            <span className="ml-[0.05em] inline-block h-[0.8em] animate-pulse border-l-2 border-current align-[-0.08em]" />
          )}
        </span>
      </span>
    </h1>
  );
}
