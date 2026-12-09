import PDFDocument from "pdfkit";
import * as fs from "fs";
import type { BrandConfig } from "@shared/brand-config";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 52;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

function drawRect(
  doc: PDFKit.PDFDocument,
  x: number, y: number, w: number, h: number,
  opts: { fill?: string; stroke?: string; radius?: number } = {}
) {
  const { fill, stroke, radius = 0 } = opts;
  if (radius > 0) doc.roundedRect(x, y, w, h, radius);
  else doc.rect(x, y, w, h);
  if (fill && stroke) doc.fillAndStroke(fill, stroke);
  else if (fill) doc.fill(fill);
  else if (stroke) doc.stroke(stroke);
}

function sectionHeading(doc: PDFKit.PDFDocument, y: number, label: string, primary: string): number {
  drawRect(doc, MARGIN, y, CONTENT_WIDTH, 28, { fill: primary, radius: 4 });
  doc.fontSize(11).font("Helvetica-Bold").fillColor("#ffffff").text(label, MARGIN + 12, y + 8, { width: CONTENT_WIDTH - 24 });
  return y + 38;
}

function subHeading(doc: PDFKit.PDFDocument, y: number, label: string, color: string): number {
  doc.fontSize(10).font("Helvetica-Bold").fillColor(color).text(label, MARGIN, y, { width: CONTENT_WIDTH });
  return y + 18;
}

function infoCard(
  doc: PDFKit.PDFDocument,
  x: number, y: number, w: number,
  title: string, body: string,
  accentColor: string
): number {
  const estLines = Math.ceil(body.length / 55);
  const h = Math.max(64, 28 + estLines * 13 + 12);
  drawRect(doc, x, y, w, h, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
  drawRect(doc, x, y, 4, h, { fill: accentColor, radius: 2 });
  doc.fontSize(9).font("Helvetica-Bold").fillColor("#1a1a1a").text(title, x + 12, y + 8, { width: w - 20 });
  doc.fontSize(8).font("Helvetica").fillColor("#555555").text(body, x + 12, y + 24, { width: w - 20, lineGap: 1 });
  return y + h + 6;
}

function bulletRow(doc: PDFKit.PDFDocument, x: number, y: number, text: string, color: string, width: number) {
  doc.circle(x + 5, y + 5, 3).fill(color);
  doc.fontSize(8.5).font("Helvetica").fillColor("#333333").text(text, x + 16, y, { width: width - 16 });
}

function checkPage(doc: PDFKit.PDFDocument, y: number, needed = 120, primary: string, label: string): number {
  if (y > PAGE_HEIGHT - needed) {
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });
    return sectionHeading(doc, MARGIN, label, primary);
  }
  return y;
}

export function generateMarketingPlanPdf(outputPath: string, brand: BrandConfig): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margins: { top: 0, left: 0, right: 0, bottom: 0 },
      autoFirstPage: false,
      info: {
        Title: `${brand.appName} — Marketing Plan`,
        Author: brand.documentAuthor || brand.appName,
        Subject: "Go-To-Market Strategy & Marketing Plan",
      },
    });

    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);
    stream.on("error", reject);
    stream.on("finish", resolve);

    const primary = brand.primaryColor || "#2196F3";
    const secondary = brand.secondaryColor || "#3CB371";
    const appName = brand.appName;
    const tagline = brand.tagline;
    const genDate = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

    // ─────────────────────────────────────────────
    // COVER PAGE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });
    drawRect(doc, 0, 0, PAGE_WIDTH, 290, { fill: primary });
    drawRect(doc, 0, 288, PAGE_WIDTH, 4, { fill: secondary });

    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.7)").text("MARKETING PLAN", MARGIN, 88, { width: CONTENT_WIDTH, align: "center", characterSpacing: 3 });
    doc.fontSize(38).font("Helvetica-Bold").fillColor("#ffffff").text(appName, MARGIN, 114, { width: CONTENT_WIDTH, align: "center" });
    doc.fontSize(13).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(tagline, MARGIN, 170, { width: CONTENT_WIDTH, align: "center" });
    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.65)").text(brand.subtitle, MARGIN, 194, { width: CONTENT_WIDTH, align: "center" });

    const metaRows: Array<[string, string]> = [
      ["Document Type", "Go-To-Market & Marketing Plan"],
      ["Project", appName],
    ];
    if (brand.documentClientName) metaRows.push(["Prepared For", brand.documentClientName]);
    if (brand.documentAuthor) metaRows.push(["Prepared By", brand.documentAuthor]);
    metaRows.push(["Version", "1.0 (auto-generated)"]);
    metaRows.push(["Generated", genDate]);
    metaRows.push(["Status", "Live — reflects current CMS configuration"]);

    const metaY = 318;
    const metaRowH = 20;
    drawRect(doc, MARGIN, metaY, CONTENT_WIDTH, metaRows.length * metaRowH + 4, { fill: "#ffffff", stroke: "#e0e0e0", radius: 6 });
    metaRows.forEach(([label, value], i) => {
      const my = metaY + 12 + i * metaRowH;
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#888888").text(label, MARGIN + 16, my, { width: 130 });
      doc.fontSize(8.5).font("Helvetica").fillColor("#333333").text(value, MARGIN + 152, my, { width: CONTENT_WIDTH - 168 });
      if (i < metaRows.length - 1) {
        doc.moveTo(MARGIN + 16, my + 15).lineTo(MARGIN + CONTENT_WIDTH - 16, my + 15).strokeColor("#f0f0f0").lineWidth(0.5).stroke();
      }
    });

    const tocY = metaY + metaRows.length * metaRowH + 28;
    doc.fontSize(12).font("Helvetica-Bold").fillColor("#333333").text("Table of Contents", MARGIN, tocY);
    const toc = [
      "1. Value Proposition & Positioning",
      "2. Target Market & Personas",
      "3. Marketing Channels",
      "4. Content Strategy",
      "5. Pricing & Freemium Strategy",
      "6. Growth & Retention",
      "7. KPIs & Success Metrics",
    ];
    toc.forEach((item, i) => {
      doc.fontSize(10).font("Helvetica").fillColor("#555555").text(item, MARGIN + 24, tocY + 22 + i * 18);
    });

    doc.fontSize(8).font("Helvetica").fillColor("#aaaaaa").text(
      "This document is automatically generated from the live platform configuration and CMS. All content reflects the current deployed state.",
      MARGIN, PAGE_HEIGHT - 55, { width: CONTENT_WIDTH, align: "center" }
    );

    // ─────────────────────────────────────────────
    // PAGE 2 — VALUE PROPOSITION & POSITIONING
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    let y = MARGIN;
    y = sectionHeading(doc, y, "1. Value Proposition & Positioning", primary);

    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 80, { fill: primary, radius: 6 });
    doc.fontSize(16).font("Helvetica-Bold").fillColor("#ffffff").text(`"${tagline}"`, MARGIN + 16, y + 12, { width: CONTENT_WIDTH - 32, align: "center" });
    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(brand.subtitle, MARGIN + 16, y + 50, { width: CONTENT_WIDTH - 32, align: "center" });
    y += 96;

    y = subHeading(doc, y, "Core Value Proposition", secondary);
    const valueProps = [
      { title: "Effortless Capture", body: "Record voice and video memories with a single tap, directly from any device browser — no app download required. Stories are captured in the moment." },
      { title: "AI That Does the Work", body: "Every recording is automatically transcribed, dated, and organized by AI. Users get a structured, searchable timeline without any manual effort." },
      { title: "Built for Sharing", body: "Recordings are easy to share with family members, friends, or collaborators. Family Spaces create shared timelines for groups." },
      { title: "Professional Output", body: "AI-generated case studies and memoir exports transform personal recordings into polished, shareable documents — ideal for professionals and storytellers." },
    ];
    valueProps.forEach((vp) => {
      y = checkPage(doc, y, 80, primary, "1. Value Proposition (cont.)");
      y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, vp.title, vp.body, primary);
    });

    y += 8;
    y = subHeading(doc, y, "Market Positioning Statement", secondary);
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 72, { fill: "#f0f8f0", stroke: "#c8e8c8", radius: 6 });
    doc.fontSize(9).font("Helvetica").fillColor("#2d5a2d").text(
      `For families, storytellers, writers and professionals who want to preserve and share meaningful memories, ${appName} is a voice-first recording platform that automatically transcribes and organizes stories into a beautiful timeline. Unlike generic audio recorders or note-taking apps, ${appName} combines AI transcription, smart date detection, and professional export tools — all in a browser, with no downloads required.`,
      MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24, lineGap: 2 }
    );
    y += 88;

    // CMS-sourced features if available
    if (brand.featuresContent && brand.featuresContent.length > 0) {
      y = checkPage(doc, y, 100, primary, "1. Value Proposition (cont.)");
      y = subHeading(doc, y, "Key Product Features (from CMS)", secondary);
      brand.featuresContent.slice(0, 6).forEach((feat) => {
        y = checkPage(doc, y, 50, primary, "1. Value Proposition (cont.)");
        y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, feat.title, feat.desc, secondary);
      });
    }

    // ─────────────────────────────────────────────
    // PAGE 3 — TARGET MARKET & PERSONAS
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "2. Target Market & Personas", primary);

    y = subHeading(doc, y, "Total Addressable Market", secondary);
    const marketStats = [
      { label: "Global Podcast / Voice Content Market", value: "$23.6B by 2027", desc: "CAGR 27.5% — driven by audio storytelling demand" },
      { label: "Digital Memory & Legacy Market", value: "$8.2B by 2026", desc: "Ancestry, family history, digital keepsake tools" },
      { label: "Professional Services (Case Studies)", value: "$4.1B", desc: "B2B case study, client testimonial, and portfolio tools" },
    ];
    const statW = (CONTENT_WIDTH - 16) / 3;
    marketStats.forEach((stat, i) => {
      const sx = MARGIN + i * (statW + 8);
      drawRect(doc, sx, y, statW, 72, { fill: "#ffffff", stroke: "#e8e8e8", radius: 6 });
      drawRect(doc, sx, y, statW, 28, { fill: i % 2 === 0 ? primary : secondary, radius: 6 });
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#ffffff").text(stat.value, sx, y + 7, { width: statW, align: "center" });
      doc.fontSize(7.5).font("Helvetica-Bold").fillColor("#333333").text(stat.label, sx + 8, y + 34, { width: statW - 16 });
      doc.fontSize(7).font("Helvetica").fillColor("#666666").text(stat.desc, sx + 8, y + 50, { width: statW - 16 });
    });
    y += 84;

    y = subHeading(doc, y, "Primary Personas", secondary);
    const personas = [
      {
        name: "The Family Archivist",
        age: "45–70",
        tagline: "Preserving grandma's stories before they're lost",
        goals: "Capture family history, create a lasting legacy, share with children and grandchildren",
        frustrations: "Videos get lost in camera rolls, stories only exist in people's heads, family is spread across locations",
        channels: "Facebook groups, community newsletters, senior-focused apps, word of mouth",
        color: primary,
      },
      {
        name: "The Professional Storyteller",
        age: "28–45",
        tagline: "Turning client interviews into compelling case studies",
        goals: "Quickly capture and structure client success stories, build a portfolio, save time on documentation",
        frustrations: "Transcription takes hours, structuring interviews is tedious, no central place for client stories",
        channels: "LinkedIn, professional communities, marketing podcasts, ProductHunt",
        color: secondary,
      },
      {
        name: "The Creative Writer / Journalist",
        age: "25–50",
        tagline: "Recording interviews and turning them into narratives",
        goals: "Voice-record notes and interviews, auto-transcribe for editing, export clean text for publishing",
        frustrations: "Recording apps don't transcribe, transcription services are expensive, workflow is fragmented",
        channels: "Twitter/X, writing newsletters, journalism forums, Reddit writing communities",
        color: "#8b5cf6",
      },
    ];

    personas.forEach((p) => {
      y = checkPage(doc, y, 130, primary, "2. Target Market (cont.)");
      const pH = 120;
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, pH, { fill: "#ffffff", stroke: "#e8e8e8", radius: 6 });
      drawRect(doc, MARGIN, y, 6, pH, { fill: p.color, radius: 3 });
      drawRect(doc, MARGIN + 6, y, CONTENT_WIDTH - 6, 30, { fill: `${p.color}18`, radius: 0 });

      doc.fontSize(11).font("Helvetica-Bold").fillColor("#1a1a1a").text(p.name, MARGIN + 16, y + 8, { width: CONTENT_WIDTH - 120 });
      doc.fontSize(8.5).font("Helvetica").fillColor(p.color).text(`Age ${p.age}`, MARGIN + CONTENT_WIDTH - 90, y + 10, { width: 80, align: "right" });
      doc.fontSize(9).font("Helvetica").fillColor("#555555").text(`"${p.tagline}"`, MARGIN + 16, y + 26, { width: CONTENT_WIDTH - 30 });

      const colW = (CONTENT_WIDTH - 30) / 3;
      const labels = ["Goals", "Pain Points", "Channels"];
      const values = [p.goals, p.frustrations, p.channels];
      labels.forEach((lbl, i) => {
        const cx = MARGIN + 16 + i * (colW + 8);
        doc.fontSize(7.5).font("Helvetica-Bold").fillColor(p.color).text(lbl.toUpperCase(), cx, y + 42, { width: colW });
        doc.fontSize(7.5).font("Helvetica").fillColor("#444444").text(values[i], cx, y + 54, { width: colW, lineGap: 1 });
      });
      y += pH + 8;
    });

    // Benefits from CMS
    if (brand.benefitsContent) {
      y = checkPage(doc, y, 60, primary, "2. Target Market (cont.)");
      y += 4;
      y = subHeading(doc, y, `Why ${appName} (from CMS Benefits)`, secondary);
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 32, { fill: "#f0f0f8", stroke: "#e0e0e8", radius: 4 });
      doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text(brand.benefitsContent.heading, MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24 });
      y += 40;
      (brand.benefitsContent.items || []).slice(0, 4).forEach((item) => {
        y = checkPage(doc, y, 50, primary, "2. Target Market (cont.)");
        y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, item.title, item.description, secondary);
      });
    }

    // ─────────────────────────────────────────────
    // PAGE 4 — MARKETING CHANNELS
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "3. Marketing Channels", primary);

    const channels = [
      {
        name: "Organic Search (SEO)",
        priority: "HIGH",
        color: "#16a34a",
        budget: "Low (content investment)",
        tactics: [
          "Target long-tail queries: 'how to preserve family stories', 'voice recorder with transcription'",
          "Publish how-to guides and templates on recording and storytelling",
          "Optimize landing page for 'voice memory app', 'family story recorder'",
          "Build backlinks through journalist outreach and heritage communities",
        ],
      },
      {
        name: "Content Marketing & Social",
        priority: "HIGH",
        color: primary,
        budget: "Low–Medium",
        tactics: [
          "Weekly stories and tips on family history preservation (Facebook, Instagram)",
          "LinkedIn thought leadership targeting professional storytellers and marketing teams",
          "YouTube tutorials on recording best practices and case study generation",
          "User-generated content campaigns: 'Share your oldest memory'",
        ],
      },
      {
        name: "Product-Led Growth (PLG)",
        priority: "HIGH",
        color: secondary,
        budget: "Product investment",
        tactics: [
          `Free tier with ${brand.trialDays > 0 ? `${brand.trialDays}-day` : "immediate"} access to premium features drives viral signups`,
          "Built-in sharing creates organic referral loops — recipients sign up to view shared recordings",
          "Family Spaces invite members who become new users",
          "Memoir and case study exports are branded and drive word-of-mouth",
        ],
      },
      {
        name: "Paid Acquisition",
        priority: "MEDIUM",
        color: "#0891b2",
        budget: "Medium (CPA optimization)",
        tactics: [
          "Google Ads: target high-intent queries for transcription and memory preservation tools",
          "Facebook/Instagram: lookalike audiences based on early adopters (family-focused demographics)",
          "Retargeting: free users who viewed upgrade page but didn't convert",
          "Seasonal campaigns: Mother's Day, Father's Day, heritage months",
        ],
      },
      {
        name: "Partnerships & Distribution",
        priority: "MEDIUM",
        color: "#7c3aed",
        budget: "Low–Medium",
        tactics: [
          "Ancestry and genealogy platforms — integration or co-marketing partnerships",
          "Senior living and retirement community digital programs",
          "Corporate HR/L&D departments for employee story and knowledge capture",
          "White-label licensing to regional publishers, media companies, and coaching platforms",
        ],
      },
      {
        name: "App Store / Chrome Extension",
        priority: "MEDIUM",
        color: "#ea580c",
        budget: "Low (ASO investment)",
        tactics: [
          "PWA published to Google Play and iOS App Store for native discoverability",
          "Chrome Extension listed on Chrome Web Store — drives awareness via extension stores",
          "ASO optimization: screenshots, keywords, ratings strategy",
          "Featured placement outreach to editorial teams",
        ],
      },
    ];

    const priorityColor: Record<string, string> = { HIGH: "#16a34a", MEDIUM: "#d97706", LOW: "#6b7280" };
    channels.forEach((ch) => {
      y = checkPage(doc, y, 130, primary, "3. Marketing Channels (cont.)");
      const chH = 30 + ch.tactics.length * 16 + 16;
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, chH, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
      drawRect(doc, MARGIN, y, 5, chH, { fill: ch.color, radius: 2 });
      doc.fontSize(10).font("Helvetica-Bold").fillColor("#1a1a1a").text(ch.name, MARGIN + 14, y + 8, { width: CONTENT_WIDTH - 160 });
      drawRect(doc, MARGIN + CONTENT_WIDTH - 70, y + 6, 62, 16, { fill: `${priorityColor[ch.priority]}22`, stroke: priorityColor[ch.priority], radius: 8 });
      doc.fontSize(7).font("Helvetica-Bold").fillColor(priorityColor[ch.priority]).text(ch.priority, MARGIN + CONTENT_WIDTH - 70, y + 10, { width: 62, align: "center" });
      doc.fontSize(7.5).font("Helvetica").fillColor("#888888").text(`Budget: ${ch.budget}`, MARGIN + 14, y + 24, { width: 200 });
      let by = y + 36;
      ch.tactics.forEach((t) => {
        bulletRow(doc, MARGIN + 14, by, t, ch.color, CONTENT_WIDTH - 20);
        by += 16;
      });
      y += chH + 6;
    });

    // ─────────────────────────────────────────────
    // PAGE 5 — CONTENT STRATEGY
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "4. Content Strategy", primary);

    y = subHeading(doc, y, "Content Pillars", secondary);
    const pillars = [
      { name: "Memory Preservation", desc: "How-to guides, templates, and emotional stories about capturing family history before it's lost. Highest resonance with primary persona.", color: primary },
      { name: "AI & Technology", desc: "Explainers on how AI transcription works, what's possible with voice-to-text, and productivity use cases. Attracts tech-forward professionals.", color: secondary },
      { name: "Storytelling Craft", desc: "Narrative structure, interview techniques, and editorial tips for writers, journalists, and content creators.", color: "#8b5cf6" },
      { name: "Case Studies & Social Proof", desc: "Real-world examples of users who've captured important stories, built client portfolios, or preserved family legacies.", color: "#0891b2" },
    ];

    pillars.forEach((p) => {
      y = checkPage(doc, y, 70, primary, "4. Content Strategy (cont.)");
      y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, p.name, p.desc, p.color);
    });

    y += 8;
    y = subHeading(doc, y, "Content Calendar Framework", secondary);

    const calRows = [
      ["Weekly", "1 long-form blog post (SEO target), 3–5 social posts, 1 email to subscribers"],
      ["Monthly", "1 video tutorial (YouTube), 1 case study spotlight, 1 partner newsletter feature"],
      ["Quarterly", "1 major content campaign, 1 product announcement, updated landing page copy"],
      ["Annual", "Year-in-review memory campaign, annual report for enterprise/white-label prospects"],
    ];
    calRows.forEach(([freq, activity]) => {
      y = checkPage(doc, y, 40, primary, "4. Content Strategy (cont.)");
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 34, { fill: "#ffffff", stroke: "#e8e8e8", radius: 4 });
      drawRect(doc, MARGIN, y, 80, 34, { fill: `${primary}18`, radius: 4 });
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor(primary).text(freq, MARGIN, y + 11, { width: 80, align: "center" });
      doc.fontSize(8.5).font("Helvetica").fillColor("#444444").text(activity, MARGIN + 88, y + 11, { width: CONTENT_WIDTH - 96 });
      y += 40;
    });

    y += 8;
    y = subHeading(doc, y, "Hero Slide Messaging (from CMS)", secondary);
    const slides = brand.heroSlides && brand.heroSlides.length > 0 ? brand.heroSlides : [];
    if (slides.length > 0) {
      slides.slice(0, 3).forEach((slide, i) => {
        y = checkPage(doc, y, 72, primary, "4. Content Strategy (cont.)");
        drawRect(doc, MARGIN, y, CONTENT_WIDTH, 64, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
        drawRect(doc, MARGIN, y, 5, 64, { fill: i % 2 === 0 ? primary : secondary, radius: 2 });
        doc.fontSize(8).font("Helvetica-Bold").fillColor("#888888").text(`SLIDE ${i + 1}`, MARGIN + 14, y + 8, { width: 60 });
        if (slide.badge) doc.fontSize(7.5).font("Helvetica").fillColor(primary).text(slide.badge, MARGIN + 14, y + 8, { width: CONTENT_WIDTH - 30, align: "right" });
        doc.fontSize(10).font("Helvetica-Bold").fillColor("#1a1a1a").text(`${slide.title}${slide.titleHighlight ? ` ${slide.titleHighlight}` : ""}`, MARGIN + 14, y + 22, { width: CONTENT_WIDTH - 28 });
        doc.fontSize(8.5).font("Helvetica").fillColor("#555555").text(slide.description.slice(0, 120) + (slide.description.length > 120 ? "…" : ""), MARGIN + 14, y + 40, { width: CONTENT_WIDTH - 28 });
        y += 70;
      });
    } else {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 36, { fill: "#fef3c7", stroke: "#fcd34d", radius: 4 });
      doc.fontSize(8.5).font("Helvetica").fillColor("#78350f").text("No hero slides configured in CMS. Add slides in Admin → Content to populate this section.", MARGIN + 12, y + 12, { width: CONTENT_WIDTH - 24 });
      y += 42;
    }

    // ─────────────────────────────────────────────
    // PAGE 6 — PRICING STRATEGY
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "5. Pricing & Freemium Strategy", primary);

    y = subHeading(doc, y, "Freemium Model Overview", secondary);
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 60, { fill: "#f0f8f0", stroke: "#c8e8c8", radius: 6 });
    doc.fontSize(9).font("Helvetica").fillColor("#2d5a2d").text(
      `${appName} uses a freemium model designed for maximum viral growth. The free tier delivers immediate, genuine value — 5 recordings per month, AI transcription, and the core timeline experience. Premium includes unlimited recordings and unlocks advanced capabilities such as storage, AI priority, video, and memoir exports.`,
      MARGIN + 12, y + 8, { width: CONTENT_WIDTH - 24, lineGap: 2 }
    );
    y += 76;

    const tierW = (CONTENT_WIDTH - 16) / 2;
    drawRect(doc, MARGIN, y, tierW, 210, { fill: "#ffffff", stroke: "#e8e8e8", radius: 8 });
    drawRect(doc, MARGIN, y, tierW, 44, { fill: "#f5f5f5", radius: 8 });
    doc.fontSize(14).font("Helvetica-Bold").fillColor("#333333").text("Free", MARGIN, y + 12, { width: tierW, align: "center" });
    doc.fontSize(11).font("Helvetica").fillColor("#888888").text("$0 / month forever", MARGIN, y + 28, { width: tierW, align: "center" });
    const freeFeats = [
      "5 voice recordings per month",
      "AI transcription (all recordings)",
      "Personal timeline",
      "Sharing with up to 3 users",
      "Family Spaces (join + contribute)",
      "500 MB storage",
      brand.trialDays > 0 ? `${brand.trialDays}-day premium trial` : "Immediate access",
    ];
    let fy2 = y + 56;
    freeFeats.forEach((f) => {
      bulletRow(doc, MARGIN + 12, fy2, f, secondary, tierW - 24);
      fy2 += 18;
    });

    const px2 = MARGIN + tierW + 16;
    drawRect(doc, px2, y, tierW, 210, { fill: "#ffffff", stroke: primary, radius: 8 });
    drawRect(doc, px2, y, tierW, 44, { fill: primary, radius: 8 });
    doc.fontSize(14).font("Helvetica-Bold").fillColor("#ffffff").text("Premium", px2, y + 12, { width: tierW, align: "center" });
    doc.fontSize(11).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text("$9.99 / month", px2, y + 28, { width: tierW, align: "center" });
    const premFeats = [
      "Everything in Free",
      "5 GB storage",
      "Priority AI processing",
      "Unlimited shares",
      "Memoir & narrative exports (PDF/DOCX)",
      "Annual plan ($99/year — save 17%)",
      "Video add-on available ($4.99/mo)",
    ];
    let py2 = y + 56;
    premFeats.forEach((f) => {
      bulletRow(doc, px2 + 12, py2, f, primary, tierW - 24);
      py2 += 18;
    });
    y += 220;

    y = subHeading(doc, y, "Conversion & Monetization Strategy", secondary);
    const convStrategies = [
      { title: "Trial-to-Paid Conversion", body: `${brand.trialDays > 0 ? `${brand.trialDays}-day premium trial` : "Immediate free access"} removes barrier to entry. Upgrade prompts trigger at natural habit formation points — after first transcription, after first share, after storage hits 80%.` },
      { title: "Viral Loop via Sharing", body: "When users share recordings or export memoirs, recipients see the app branding and are prompted to sign up. Free tier recipients can view and comment, driving signups." },
      { title: "Gift Subscriptions", body: "1-month, 6-month, and 12-month gift options target seasonal gifting moments (holidays, birthdays, anniversaries). Introduces premium to users who might not self-upgrade." },
      { title: "White-Label Licensing", body: "Enterprise and B2B revenue via fully branded white-label deployments for publishers, media companies, senior living platforms, and corporate L&D departments." },
    ];
    convStrategies.forEach((cs) => {
      y = checkPage(doc, y, 80, primary, "5. Pricing Strategy (cont.)");
      y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, cs.title, cs.body, primary);
    });

    // ─────────────────────────────────────────────
    // PAGE 7 — GROWTH & RETENTION
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "6. Growth & Retention", primary);

    y = subHeading(doc, y, "User Acquisition Funnel", secondary);
    const funnel = [
      { stage: "Awareness", desc: "SEO, social content, word-of-mouth sharing, app stores, partner integrations", color: "#6366f1" },
      { stage: "Acquisition", desc: "Landing page → free signup (no credit card). Sharing links bring recipients directly to signup.", color: primary },
      { stage: "Activation", desc: `First recording + AI transcription within ${brand.trialDays > 0 ? brand.trialDays + "-day trial" : "first session"}. Aha moment: seeing transcription appear automatically.`, color: secondary },
      { stage: "Retention", desc: "Regular recording habit, timeline review, Family Space activity, and push notification nudges.", color: "#0891b2" },
      { stage: "Revenue", desc: "Storage full / premium features needed → Stripe upgrade. Gift subscriptions. White-label inquiry.", color: "#16a34a" },
      { stage: "Referral", desc: "Shared recordings, memoir exports, and Family Space invitations bring in new users organically.", color: "#ea580c" },
    ];

    const funnelW = CONTENT_WIDTH;
    funnel.forEach((stage, i) => {
      const stageW = funnelW - i * 20;
      const sx = MARGIN + i * 10;
      drawRect(doc, sx, y, stageW, 34, { fill: stage.color, radius: 4 });
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#ffffff").text(`${i + 1}. ${stage.stage}`, sx + 12, y + 5, { width: stageW - 24 });
      doc.fontSize(7.5).font("Helvetica").fillColor("rgba(255,255,255,0.88)").text(stage.desc, sx + 12, y + 18, { width: stageW - 24 });
      y += 40;
    });

    y += 12;
    y = subHeading(doc, y, "Retention Mechanics", secondary);
    const retention = [
      { title: "Push Notifications", body: "Opt-in push notifications remind users to record when they haven't in a while, notify them of new comments on their recordings, and alert Family Space members of new contributions." },
      { title: "AI-Powered Prompts", body: "The app surfaces story prompts ('What's a memory from your childhood home?') to inspire recording when users are inactive. Prompts are themed by season and user history." },
      { title: "Family Space Engagement", body: "Group timelines create social accountability — members are notified of new recordings, creating a shared activity loop that keeps multiple users engaged simultaneously." },
      { title: "Export as Lock-In Prevention", body: "Memoir exports and case study PDFs are valuable artifacts users want to keep adding to, making the app the permanent home for their recorded content." },
    ];
    retention.forEach((r) => {
      y = checkPage(doc, y, 80, primary, "6. Growth & Retention (cont.)");
      y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, r.title, r.body, secondary);
    });

    // ─────────────────────────────────────────────
    // PAGE 8 — KPIs & METRICS
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "7. KPIs & Success Metrics", primary);

    y = subHeading(doc, y, "North Star Metric", secondary);
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 56, { fill: primary, radius: 6 });
    doc.fontSize(12).font("Helvetica-Bold").fillColor("#ffffff").text("Weekly Active Recorders (WAR)", MARGIN + 16, y + 10, { width: CONTENT_WIDTH - 32, align: "center" });
    doc.fontSize(9).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text("The number of unique users who create at least one recording per week. This metric directly captures habit formation — the core of long-term retention and upgrade conversion.", MARGIN + 16, y + 28, { width: CONTENT_WIDTH - 32, align: "center" });
    y += 68;

    const kpiGroups = [
      {
        group: "Acquisition",
        color: "#6366f1",
        kpis: [
          ["Monthly New Signups", "Target: +20% MoM growth in months 1–6"],
          ["Organic vs. Paid Ratio", "Target: 70% organic, 30% paid at 12 months"],
          ["CAC (Customer Acquisition Cost)", "Target: < $12 blended; < $8 organic"],
          ["Landing Page Conversion Rate", "Target: > 4% visitor-to-signup"],
        ],
      },
      {
        group: "Activation",
        color: primary,
        kpis: [
          ["Time to First Recording", "Target: < 5 minutes from signup"],
          ["First-Week Recording Rate", "Target: > 60% of new users record in week 1"],
          ["Transcription Satisfaction Rate", "Target: > 85% positive (derived from edit rate)"],
          ["Onboarding Completion Rate", "Target: > 70% complete profile + first recording"],
        ],
      },
      {
        group: "Retention & Engagement",
        color: secondary,
        kpis: [
          ["Day-7 Retention Rate", "Target: > 40%"],
          ["Day-30 Retention Rate", "Target: > 25%"],
          ["Weekly Active Recorders (WAR)", "Target: growing 10% MoM after month 3"],
          ["Recordings Per Active User Per Month", "Target: > 3 recordings/month"],
        ],
      },
      {
        group: "Revenue",
        color: "#16a34a",
        kpis: [
          ["Free-to-Premium Conversion Rate", "Target: > 4% of active free users within 90 days"],
          ["Monthly Recurring Revenue (MRR)", "Track MoM growth; target $10K MRR by month 12"],
          ["Average Revenue Per User (ARPU)", "Target: > $3.50 blended across all users"],
          ["Churn Rate (Premium)", "Target: < 5% monthly churn on premium subscribers"],
        ],
      },
    ];

    kpiGroups.forEach((group) => {
      y = checkPage(doc, y, 120, primary, "7. KPIs & Metrics (cont.)");
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 24, { fill: group.color, radius: 4 });
      doc.fontSize(9.5).font("Helvetica-Bold").fillColor("#ffffff").text(group.group, MARGIN + 10, y + 6, { width: CONTENT_WIDTH - 20 });
      y += 30;
      group.kpis.forEach(([name, target]) => {
        y = checkPage(doc, y, 36, primary, "7. KPIs & Metrics (cont.)");
        drawRect(doc, MARGIN, y, CONTENT_WIDTH, 30, { fill: "#ffffff", stroke: "#e8e8e8", radius: 3 });
        doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#333333").text(name, MARGIN + 12, y + 8, { width: CONTENT_WIDTH / 2 - 16 });
        doc.fontSize(8).font("Helvetica").fillColor("#555555").text(target, MARGIN + CONTENT_WIDTH / 2, y + 9, { width: CONTENT_WIDTH / 2 - 12 });
        y += 36;
      });
      y += 6;
    });

    doc.end();
  });
}
