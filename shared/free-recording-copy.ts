function collectStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(collectStrings);
  return [];
}

function replaceUnlimitedRecordingClaims(text: string): string {
  return text
    .replace(/\bunlimited\s+voice\s+recordings\b/gi, "5 voice recordings per month")
    .replace(/\bunlimited\s+recordings\b/gi, "5 recordings per month");
}

function normalizeMixedPlanClaims(text: string): string {
  return text.replace(/\bunlimited\s+voice\s+recordings\b|\bunlimited\s+recordings\b/gi, (claim, offset: number) => {
    const separators = [".", "!", "?", ";"];
    const clauseStart = Math.max(-1, ...separators.map(separator => text.lastIndexOf(separator, offset - 1))) + 1;
    const clauseEnds = separators
      .map(separator => text.indexOf(separator, offset))
      .filter(index => index >= 0);
    const clauseEnd = clauseEnds.length ? Math.min(...clauseEnds) : text.length;
    const clause = text.slice(clauseStart, clauseEnd);
    const labels = [...clause.matchAll(/\b(free|premium)\b/gi)];
    const relativeOffset = offset - clauseStart;
    const previous = labels.filter(label => (label.index ?? -1) < relativeOffset).at(-1);
    const next = labels.find(label => (label.index ?? -1) > relativeOffset);
    const previousDistance = previous ? relativeOffset - (previous.index ?? 0) : Infinity;
    const nextDistance = next ? (next.index ?? 0) - relativeOffset : Infinity;
    const plan = (previousDistance <= nextDistance ? previous?.[1] : next?.[1])?.toLowerCase();
    return plan === "free" ? replaceUnlimitedRecordingClaims(claim) : claim;
  });
}

function normalizeCopyValue(value: unknown, freeClaimContext: boolean, premiumClaimContext: boolean): unknown {
  if (typeof value === "string") {
    let text = value.replace(
      /\b(?:completely|100%)\s*free[.! ]+no\s+limits[.! ]+no\s+catch\.?/gi,
      "Start free — 5 recordings a month, no credit card.",
    );
    text = text.replace(/\b100%\s*free[.! ]+unlimited\s+everything\.?/gi, "Start free — 5 recordings a month, no credit card.");

    const trimmed = text.trim();
    const freeInString = /\bfree\b/i.test(text);
    const premiumInString = /\bpremium\b/i.test(text);
    if (freeInString && premiumInString) return normalizeMixedPlanClaims(text);

    const isStandaloneFreeFeature = !premiumClaimContext && /^unlimited(?:\s+voice)?\s+recordings\b/i.test(trimmed);
    if (!premiumInString && !premiumClaimContext && (freeClaimContext || isStandaloneFreeFeature)) {
      text = replaceUnlimitedRecordingClaims(text);
    }
    return text;
  }

  if (Array.isArray(value)) return value.map(item => normalizeCopyValue(item, freeClaimContext, premiumClaimContext));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, normalizeCopyValue(child, freeClaimContext, premiumClaimContext)]),
    );
  }
  return value;
}

function normalizeSection(section: unknown): unknown {
  if (!Array.isArray(section)) return section;
  return section.map(item => {
    const text = collectStrings(item).join(" ");
    const freeClaimContext = /\bfree\b|\bno\s+limits\b|\bno\s+catch\b|\b100%\s*free\b/i.test(text);
    const premiumClaimContext = /\bpremium\b/i.test(text) && !freeClaimContext;
    return normalizeCopyValue(item, freeClaimContext, premiumClaimContext);
  });
}

export function normalizeFreeRecordingCmsContent<HeroSlides, FeaturesContent>(
  heroSlides: HeroSlides,
  featuresContent: FeaturesContent,
): { heroSlides: HeroSlides; featuresContent: FeaturesContent } {
  return {
    heroSlides: normalizeSection(heroSlides) as HeroSlides,
    featuresContent: normalizeSection(featuresContent) as FeaturesContent,
  };
}
