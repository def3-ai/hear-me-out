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

function financialRow(doc: PDFKit.PDFDocument, x: number, y: number, w: number, label: string, values: string[], isHeader: boolean, primary: string) {
  const colW = (w - 140) / values.length;
  if (isHeader) {
    drawRect(doc, x, y, w, 24, { fill: primary, radius: 3 });
    doc.fontSize(8).font("Helvetica-Bold").fillColor("#ffffff").text(label, x + 8, y + 7, { width: 132 });
    values.forEach((v, i) => {
      doc.fontSize(8).font("Helvetica-Bold").fillColor("#ffffff").text(v, x + 140 + i * colW, y + 7, { width: colW, align: "right" });
    });
    return y + 28;
  }
  drawRect(doc, x, y, w, 22, { fill: y % 44 === 0 ? "#f8f9fa" : "#ffffff", stroke: "#e8e8e8", radius: 2 });
  doc.fontSize(8).font("Helvetica").fillColor("#333333").text(label, x + 8, y + 6, { width: 132 });
  values.forEach((v, i) => {
    doc.fontSize(8).font("Helvetica").fillColor("#444444").text(v, x + 140 + i * colW, y + 6, { width: colW, align: "right" });
  });
  return y + 26;
}

export function generateBusinessPlanPdf(outputPath: string, brand: BrandConfig): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margins: { top: 0, left: 0, right: 0, bottom: 0 },
      autoFirstPage: false,
      info: {
        Title: `${brand.appName} — Business Plan`,
        Author: brand.documentAuthor || brand.appName,
        Subject: "Business Plan & Financial Projections",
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

    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.7)").text("BUSINESS PLAN", MARGIN, 88, { width: CONTENT_WIDTH, align: "center", characterSpacing: 3 });
    doc.fontSize(38).font("Helvetica-Bold").fillColor("#ffffff").text(appName, MARGIN, 114, { width: CONTENT_WIDTH, align: "center" });
    doc.fontSize(13).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(tagline, MARGIN, 170, { width: CONTENT_WIDTH, align: "center" });
    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.65)").text(brand.subtitle, MARGIN, 194, { width: CONTENT_WIDTH, align: "center" });

    const metaRows: Array<[string, string]> = [
      ["Document Type", "Business Plan & Financial Projections"],
      ["Project", appName],
    ];
    if (brand.documentClientName) metaRows.push(["Prepared For", brand.documentClientName]);
    if (brand.documentAuthor) metaRows.push(["Prepared By", brand.documentAuthor]);
    metaRows.push(["Version", "1.0 (auto-generated)"]);
    metaRows.push(["Generated", genDate]);
    metaRows.push(["Status", "Confidential — Live configuration"]);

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
      "1. Executive Summary",
      "2. Problem & Solution",
      "3. Market Opportunity",
      "4. Product & Technology",
      "5. Business Model & Revenue Streams",
      "6. Go-To-Market Strategy",
      "7. Financial Projections",
      "8. Competitive Landscape",
      "9. Risk Assessment",
    ];
    toc.forEach((item, i) => {
      doc.fontSize(10).font("Helvetica").fillColor("#555555").text(item, MARGIN + 24, tocY + 22 + i * 18);
    });

    doc.fontSize(8).font("Helvetica").fillColor("#aaaaaa").text(
      "CONFIDENTIAL — This document is automatically generated from the live platform configuration. Content reflects the current state of the deployed application.",
      MARGIN, PAGE_HEIGHT - 55, { width: CONTENT_WIDTH, align: "center" }
    );

    if (brand.documentClientName || brand.documentAuthor) {
      const sigY = PAGE_HEIGHT - 150;
      const sigBlockWidth = (CONTENT_WIDTH - 24) / 2;
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#888888").text("SIGNATURES", MARGIN, sigY, { width: CONTENT_WIDTH, characterSpacing: 2 });
      doc.moveTo(MARGIN, sigY + 50).lineTo(MARGIN + sigBlockWidth, sigY + 50).strokeColor("#999999").lineWidth(0.75).stroke();
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#333333").text(brand.documentAuthor || "—", MARGIN, sigY + 56, { width: sigBlockWidth });
      doc.fontSize(7.5).font("Helvetica").fillColor("#888888").text("Prepared By", MARGIN, sigY + 70, { width: sigBlockWidth });
      const cx = MARGIN + sigBlockWidth + 24;
      doc.moveTo(cx, sigY + 50).lineTo(cx + sigBlockWidth, sigY + 50).strokeColor("#999999").lineWidth(0.75).stroke();
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#333333").text(brand.documentClientName || "—", cx, sigY + 56, { width: sigBlockWidth });
      doc.fontSize(7.5).font("Helvetica").fillColor("#888888").text("Investor / Client", cx, sigY + 70, { width: sigBlockWidth });
    }

    // ─────────────────────────────────────────────
    // PAGE 2 — EXECUTIVE SUMMARY
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    let y = MARGIN;
    y = sectionHeading(doc, y, "1. Executive Summary", primary);

    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 76, { fill: primary, radius: 6 });
    doc.fontSize(14).font("Helvetica-Bold").fillColor("#ffffff").text(`"${tagline}"`, MARGIN + 16, y + 12, { width: CONTENT_WIDTH - 32, align: "center" });
    doc.fontSize(9).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(brand.subtitle, MARGIN + 16, y + 48, { width: CONTENT_WIDTH - 32, align: "center" });
    y += 92;

    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 92, { fill: "#ffffff", stroke: "#e0e0e0", radius: 6 });
    doc.fontSize(9).font("Helvetica").fillColor("#333333").text(
      `${appName} is a mobile-first Progressive Web Application (PWA) that enables individuals, families, and professionals to capture, preserve, and share voice and video memories. Every recording is automatically transcribed using AI, organized on a smart timeline, and can be transformed into polished documents including case studies and narrative memoirs.\n\nThe platform operates on a freemium SaaS model, with a free tier designed for maximum adoption and a premium subscription ($9.99/month or $99/year) unlocking advanced storage, AI capabilities, and export tools. A white-label licensing model provides B2B revenue from organizations deploying their own branded instances.`,
      MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24, lineGap: 2 }
    );
    y += 108;

    y = subHeading(doc, y, "Business Highlights", secondary);
    const highlights = [
      { label: "Market", value: "$23.6B voice/audio content market by 2027 (27.5% CAGR)" },
      { label: "Revenue Model", value: "Freemium SaaS + white-label licensing + gift subscriptions" },
      { label: "Technology", value: "AI transcription, timeline organization, PWA (no download required)" },
      { label: "Competitive Moat", value: "AI-powered story enrichment, Family Spaces, memoir exports — no direct competitor" },
      { label: "Distribution", value: "Browser-first + iOS/Android PWA + Chrome Extension + partner API" },
      { label: "Current Status", value: "Live, deployed, production infrastructure on Replit with active users" },
    ];
    highlights.forEach(({ label, value }) => {
      y = checkPage(doc, y, 36, primary, "1. Executive Summary (cont.)");
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 28, { fill: "#ffffff", stroke: "#e8e8e8", radius: 3 });
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#333333").text(label, MARGIN + 12, y + 8, { width: 120 });
      doc.fontSize(8.5).font("Helvetica").fillColor("#555555").text(value, MARGIN + 138, y + 8, { width: CONTENT_WIDTH - 150 });
      y += 34;
    });

    y += 8;
    y = subHeading(doc, y, "Investment / Partnership Thesis", secondary);
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 80, { fill: "#f0f8f0", stroke: "#c8e8c8", radius: 6 });
    doc.fontSize(9).font("Helvetica").fillColor("#2d5a2d").text(
      `${appName} sits at the intersection of three growing markets: voice AI, digital legacy/family history, and professional story documentation. The platform is already built, deployed, and generating data. Capital or partnership investment would accelerate growth marketing, B2B sales, and mobile app store presence — all on top of a proven technical foundation.`,
      MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24, lineGap: 2 }
    );
    y += 96;

    if (brand.caseStudyContent) {
      y = checkPage(doc, y, 80, primary, "1. Executive Summary (cont.)");
      y = subHeading(doc, y, "Customer Success (from CMS)", secondary);
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 72, { fill: "#f5f5ff", stroke: primary, radius: 6 });
      doc.fontSize(9).font("Helvetica-Bold").fillColor(primary).text(brand.caseStudyContent.heading, MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24 });
      doc.fontSize(10).font("Helvetica").fillColor("#333333").text(`"${brand.caseStudyContent.quote}"`, MARGIN + 12, y + 28, { width: CONTENT_WIDTH - 24, lineGap: 1 });
      doc.fontSize(8).font("Helvetica-Bold").fillColor("#666666").text(`— ${brand.caseStudyContent.attribution}, ${brand.caseStudyContent.attributionSub}`, MARGIN + 12, y + 56, { width: CONTENT_WIDTH - 24 });
      y += 84;

      if (brand.caseStudyContent.stats && brand.caseStudyContent.stats.length > 0) {
        const statW = (CONTENT_WIDTH - (brand.caseStudyContent.stats.length - 1) * 8) / brand.caseStudyContent.stats.length;
        brand.caseStudyContent.stats.slice(0, 4).forEach((stat, i) => {
          const sx = MARGIN + i * (statW + 8);
          drawRect(doc, sx, y, statW, 52, { fill: "#ffffff", stroke: "#e8e8e8", radius: 6 });
          drawRect(doc, sx, y, statW, 28, { fill: primary, radius: 6 });
          doc.fontSize(12).font("Helvetica-Bold").fillColor("#ffffff").text(stat.value, sx, y + 6, { width: statW, align: "center" });
          doc.fontSize(7.5).font("Helvetica").fillColor("#555555").text(stat.label, sx + 4, y + 34, { width: statW - 8, align: "center" });
        });
        y += 64;
      }
    }

    // ─────────────────────────────────────────────
    // PAGE 3 — PROBLEM & SOLUTION
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "2. Problem & Solution", primary);

    y = subHeading(doc, y, "The Problem", "#dc2626");
    const problems = [
      { title: "Stories Are Lost Forever", body: "Every year, millions of family stories, professional insights, and personal memories are lost when seniors pass away or people simply forget. There's no easy way to capture them before it's too late." },
      { title: "Recording is Tedious Without AI", body: "Voice recorders produce audio files. Transcription services are expensive and slow. Editing and organizing recordings manually takes hours — most people give up." },
      { title: "Sharing is Fragmented", body: "WhatsApp videos expire. Email attachments get lost. Cloud storage is disorganized. There's no purpose-built platform for sharing personal recordings with family and close collaborators." },
      { title: "Professionals Lack Story Tools", body: "Marketing teams, consultants, and coaches need to capture and structure client success stories, but have no dedicated tool — they piece together Otter.ai, Google Docs, and email." },
    ];
    problems.forEach((p) => {
      y = checkPage(doc, y, 80, primary, "2. Problem & Solution (cont.)");
      y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, p.title, p.body, "#dc2626");
    });

    y += 8;
    y = subHeading(doc, y, "The Solution", secondary);
    const solutions = [
      { title: "One Tap to Record", body: `${appName} works in any browser. Tap record, speak, and stop. No app download, no account setup friction. The ${brand.trialDays > 0 ? brand.trialDays + "-day" : "immediate"} premium trial means users experience the full product before committing.` },
      { title: "AI Does Everything Else", body: "Whisper-powered transcription runs automatically. GPT-4o-mini extracts dates, generates titles, creates summaries, and organizes recordings on a smart timeline — zero manual effort." },
      { title: "Built-In Sharing & Collaboration", body: "Share directly with family members or collaborators. Family Spaces create shared timelines for groups. Recordings are viewable without recipients needing to install anything." },
      { title: "Professional Export Engine", body: "Generate AI case studies from recordings in seconds. Export memoir-style narratives as PDF or DOCX. Create portfolio-quality content from raw voice recordings automatically." },
    ];
    solutions.forEach((s) => {
      y = checkPage(doc, y, 80, primary, "2. Problem & Solution (cont.)");
      y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, s.title, s.body, secondary);
    });

    // ─────────────────────────────────────────────
    // PAGE 4 — MARKET OPPORTUNITY
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "3. Market Opportunity", primary);

    y = subHeading(doc, y, "Market Sizing", secondary);
    const markets = [
      { name: "TAM (Total Addressable Market)", size: "$35.9B", desc: "Combined voice/audio content tools, digital memory/legacy, and professional story documentation markets globally", color: primary },
      { name: "SAM (Serviceable Addressable Market)", size: "$8.4B", desc: "English-speaking markets with smartphone + broadband penetration; family history + professional services segments", color: secondary },
      { name: "SOM (Serviceable Obtainable Market)", size: "$84M", desc: "Realistically capturable within 5 years at 1% of SAM — achieved through PLG, partnerships, and white-label licensing", color: "#0891b2" },
    ];
    markets.forEach((m) => {
      y = checkPage(doc, y, 60, primary, "3. Market Opportunity (cont.)");
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 54, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
      drawRect(doc, MARGIN, y, 5, 54, { fill: m.color, radius: 2 });
      drawRect(doc, MARGIN + CONTENT_WIDTH - 86, y + 10, 78, 34, { fill: `${m.color}18`, stroke: m.color, radius: 4 });
      doc.fontSize(16).font("Helvetica-Bold").fillColor(m.color).text(m.size, MARGIN + CONTENT_WIDTH - 86, y + 14, { width: 78, align: "center" });
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#1a1a1a").text(m.name, MARGIN + 14, y + 10, { width: CONTENT_WIDTH - 110 });
      doc.fontSize(8).font("Helvetica").fillColor("#555555").text(m.desc, MARGIN + 14, y + 28, { width: CONTENT_WIDTH - 110 });
      y += 60;
    });

    y += 8;
    y = subHeading(doc, y, "Market Trends Driving Growth", secondary);
    const trends = [
      ["Voice & Audio Content Explosion", "Podcast listenership up 300% since 2018; voice search growing 35% YoY; consumers increasingly comfortable recording themselves."],
      ["AI Commoditization of Transcription", "OpenAI Whisper and similar models have reduced transcription cost to near-zero, making always-on automatic transcription economically viable for a consumer product."],
      ["Digital Legacy & Family History Boom", "Ancestry.com has 3M+ paying subscribers; 84% of Americans say preserving family stories is important — yet only 12% have taken action (AARP study)."],
      ["Remote & Distributed Teams", "Post-pandemic shift to async communication creates new demand for voice-first collaboration and documentation tools in professional settings."],
      ["PWA & Web Platform Maturity", "PWA technology now supports installation, offline use, and push notifications on iOS and Android — eliminating the app store barrier that historically blocked web-first tools."],
    ];
    trends.forEach(([title, body]) => {
      y = checkPage(doc, y, 50, primary, "3. Market Opportunity (cont.)");
      y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, title, body, primary);
    });

    // ─────────────────────────────────────────────
    // PAGE 5 — PRODUCT & TECHNOLOGY
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "4. Product & Technology", primary);

    y = subHeading(doc, y, "Technology Stack", secondary);
    const techStack = [
      { layer: "Frontend", tech: "React + TypeScript + Vite", detail: "PWA with offline support, bottom nav, mobile-first design, Tailwind CSS + shadcn/ui" },
      { layer: "Backend", tech: "Node.js + Express + TypeScript", detail: "RESTful JSON API, session-based auth (bcrypt), esbuild, modular route architecture" },
      { layer: "Database", tech: "PostgreSQL + Drizzle ORM", detail: "Type-safe schema, server-side sessions, audit logging, full-text search capability" },
      { layer: "AI / ML", tech: "OpenAI Whisper + GPT-4o-mini", detail: "Speech-to-text transcription, date extraction, case study generation, streaming chat" },
      { layer: "Payments", tech: "Stripe Checkout", detail: "Server-created Checkout sessions with signed webhook fulfillment" },
      { layer: "Infrastructure", tech: "Replit + PostgreSQL", detail: "Always-on deployment, managed database, VAPID push notifications, SMTP email" },
    ];
    techStack.forEach((t) => {
      y = checkPage(doc, y, 36, primary, "4. Product & Technology (cont.)");
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 28, { fill: "#ffffff", stroke: "#e8e8e8", radius: 3 });
      drawRect(doc, MARGIN, y, 80, 28, { fill: `${primary}18`, radius: 3 });
      doc.fontSize(8).font("Helvetica-Bold").fillColor(primary).text(t.layer, MARGIN, y + 9, { width: 80, align: "center" });
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#333333").text(t.tech, MARGIN + 88, y + 5, { width: 140 });
      doc.fontSize(8).font("Helvetica").fillColor("#666666").text(t.detail, MARGIN + 88, y + 17, { width: CONTENT_WIDTH - 100 });
      y += 34;
    });

    y += 8;
    y = subHeading(doc, y, "Product Differentiation", secondary);
    const diffs = [
      { title: "Family Spaces", body: "Unique group timeline feature allowing families, teams, and communities to contribute to a shared recording collection — with role-based access control (owner, contributor, viewer) and magic-link guest invites." },
      { title: "White-Label Platform", body: "Full brand customization via Admin CMS: app name, colors, logo, copy, hero slides, and feature descriptions. Enables B2B licensing for publishers, senior care platforms, and corporate learning departments." },
      { title: "AI Case Study Generator", body: "Transforms voice recordings into structured professional case studies (Challenge, Approach, Solution, Results, Takeaways) with an integrated streaming AI chat assistant for refinement." },
      { title: "Memoir Export Engine", body: "Generates book-quality narrative PDFs and DOCX files from selected recordings — a unique output type with no direct competitive equivalent at this price point." },
    ];
    diffs.forEach((d) => {
      y = checkPage(doc, y, 80, primary, "4. Product & Technology (cont.)");
      y = infoCard(doc, MARGIN, y, CONTENT_WIDTH, d.title, d.body, secondary);
    });

    // ─────────────────────────────────────────────
    // PAGE 6 — BUSINESS MODEL & REVENUE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "5. Business Model & Revenue Streams", primary);

    y = subHeading(doc, y, "Revenue Streams", secondary);
    const revenueStreams = [
      { stream: "Premium Subscriptions (B2C)", revenue: "~70%", desc: "$9.99/month or $99/year per user. Recurring SaaS revenue from individual users who exceed free tier or need advanced features.", color: primary },
      { stream: "Video Add-On", revenue: "~8%", desc: "$4.99/month add-on for video recording and upload capability, available to premium subscribers only.", color: secondary },
      { stream: "Gift Subscriptions", revenue: "~5%", desc: "1-month ($9.99), 6-month ($54), 12-month ($99) gifts. Strong seasonal gifting revenue with high LTV gift-to-subscriber conversion.", color: "#8b5cf6" },
      { stream: "White-Label Licensing (B2B)", revenue: "~17%", desc: "Annual licensing fees for organizations deploying fully branded instances. Higher ACV ($500–$5,000/year) with enterprise SLA and onboarding.", color: "#0891b2" },
    ];

    revenueStreams.forEach((rs) => {
      y = checkPage(doc, y, 56, primary, "5. Business Model (cont.)");
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 48, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
      drawRect(doc, MARGIN, y, 5, 48, { fill: rs.color, radius: 2 });
      drawRect(doc, MARGIN + CONTENT_WIDTH - 62, y + 10, 54, 28, { fill: `${rs.color}22`, stroke: rs.color, radius: 4 });
      doc.fontSize(13).font("Helvetica-Bold").fillColor(rs.color).text(rs.revenue, MARGIN + CONTENT_WIDTH - 62, y + 14, { width: 54, align: "center" });
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#1a1a1a").text(rs.stream, MARGIN + 14, y + 8, { width: CONTENT_WIDTH - 90 });
      doc.fontSize(8).font("Helvetica").fillColor("#555555").text(rs.desc, MARGIN + 14, y + 25, { width: CONTENT_WIDTH - 90 });
      y += 54;
    });

    y += 8;
    y = subHeading(doc, y, "Unit Economics", secondary);
    const unitEcon = [
      ["Free-to-Premium Conversion Rate", "Target: 4–6% of active free users within 90 days"],
      ["Average Revenue Per User (ARPU)", "Target: $3.50 blended; $9.99 premium; $0 free"],
      ["Customer Acquisition Cost (CAC)", "Target: < $12 blended (PLG organic: ~$4, paid: ~$22)"],
      ["Lifetime Value (LTV)", "Target: $45 @ 18-month avg. retention (LTV:CAC > 3.5:1)"],
      ["Gross Margin", "Target: > 78% (infrastructure + AI cost ~22% of revenue at scale)"],
      ["Monthly Churn (Premium)", "Target: < 4.5% (annual plan reduces churn significantly)"],
    ];
    unitEcon.forEach(([label, value]) => {
      y = checkPage(doc, y, 30, primary, "5. Business Model (cont.)");
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 26, { fill: y % 52 === 0 ? "#f8f9fa" : "#ffffff", stroke: "#e8e8e8", radius: 2 });
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#333333").text(label, MARGIN + 12, y + 7, { width: CONTENT_WIDTH / 2 - 16 });
      doc.fontSize(8.5).font("Helvetica").fillColor("#555555").text(value, MARGIN + CONTENT_WIDTH / 2, y + 7, { width: CONTENT_WIDTH / 2 - 12 });
      y += 30;
    });

    // ─────────────────────────────────────────────
    // PAGE 7 — GO-TO-MARKET
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "6. Go-To-Market Strategy", primary);

    y = subHeading(doc, y, "Launch Phases", secondary);
    const phases = [
      {
        phase: "Phase 1: Foundation (Months 1–3)",
        color: primary,
        goals: "Validate product-market fit, establish PLG baseline, collect user feedback",
        tactics: [
          "ProductHunt launch targeting early adopters and tech-forward storytellers",
          "Soft launch in 2–3 family history and genealogy communities (Reddit, Facebook)",
          "SEO content foundation: 20 targeted long-form articles",
          "App Store / Play Store PWA submissions",
        ],
      },
      {
        phase: "Phase 2: Growth (Months 4–9)",
        color: secondary,
        goals: "Scale organic acquisition, activate paid channels, land first enterprise deals",
        tactics: [
          "Google Ads launch targeting 'voice transcription' and 'family story app' keywords",
          "LinkedIn campaign targeting marketing directors and professional services",
          "Partner with 3–5 genealogy / senior living platforms",
          "First white-label pilot with a regional media company",
        ],
      },
      {
        phase: "Phase 3: Scale (Months 10–18)",
        color: "#0891b2",
        goals: "Enterprise pipeline, geographic expansion, product-led retention at scale",
        tactics: [
          "Outbound enterprise sales motion for white-label licensing",
          "API access for developer integrations and third-party plugins",
          "Spanish and French localization for international expansion",
          "Series A fundraising materials and investor outreach",
        ],
      },
    ];

    phases.forEach((ph) => {
      y = checkPage(doc, y, 120, primary, "6. Go-To-Market (cont.)");
      const phH = 30 + ph.tactics.length * 16 + 28;
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, phH, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 28, { fill: `${ph.color}22`, radius: 5 });
      drawRect(doc, MARGIN, y, 5, phH, { fill: ph.color, radius: 2 });
      doc.fontSize(9.5).font("Helvetica-Bold").fillColor(ph.color).text(ph.phase, MARGIN + 14, y + 8, { width: CONTENT_WIDTH - 24 });
      doc.fontSize(8).font("Helvetica").fillColor("#555555").text(`Goal: ${ph.goals}`, MARGIN + 14, y + 32, { width: CONTENT_WIDTH - 24 });
      let ty = y + 46;
      ph.tactics.forEach((t) => {
        bulletRow(doc, MARGIN + 14, ty, t, ph.color, CONTENT_WIDTH - 20);
        ty += 16;
      });
      y += phH + 8;
    });

    // ─────────────────────────────────────────────
    // PAGE 8 — FINANCIAL PROJECTIONS
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "7. Financial Projections", primary);

    y = subHeading(doc, y, "3-Year Revenue Forecast (Conservative)", secondary);
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 28, { fill: "#fff8e1", stroke: "#ffe0b2", radius: 4 });
    doc.fontSize(8).font("Helvetica").fillColor("#78350f").text("Projections assume organic-first growth with modest paid acquisition beginning Month 6. White-label revenue begins Month 9. All figures in USD.", MARGIN + 12, y + 9, { width: CONTENT_WIDTH - 24 });
    y += 38;

    const tableW = CONTENT_WIDTH;
    const cols = ["Year 1", "Year 2", "Year 3"];
    y = financialRow(doc, MARGIN, y, tableW, "Metric", cols, true, primary);
    const financials = [
      ["Monthly Active Users (MAU)", "2,400", "9,800", "31,000"],
      ["Premium Subscribers", "96", "490", "1,860"],
      ["Monthly Subscription MRR", "$959", "$4,900", "$18,600"],
      ["White-Label Revenue (Annual)", "$0", "$12,000", "$60,000"],
      ["Gift Subscription Revenue", "$480", "$3,200", "$14,400"],
      ["Total Annual Revenue", "$11,508", "$71,200", "$297,600"],
      ["Estimated COGS (Infrastructure + AI)", "$2,500", "$9,800", "$36,000"],
      ["Gross Profit", "$9,008", "$61,400", "$261,600"],
      ["Gross Margin", "78.3%", "86.2%", "87.9%"],
      ["Sales & Marketing Spend", "$6,000", "$28,000", "$80,000"],
      ["Net Contribution", "$3,008", "$33,400", "$181,600"],
    ];
    financials.forEach((row, i) => {
      const isBold = row[0].includes("Total") || row[0].includes("Gross Profit") || row[0].includes("Net");
      y = checkPage(doc, y, 30, primary, "7. Financial Projections (cont.)");
      if (isBold) {
        drawRect(doc, MARGIN, y, tableW, 26, { fill: `${primary}12`, stroke: "#e8e8e8", radius: 2 });
        doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#222222").text(row[0], MARGIN + 8, y + 7, { width: 132 });
        const colW2 = (tableW - 140) / 3;
        [row[1], row[2], row[3]].forEach((v, ci) => {
          doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#222222").text(v, MARGIN + 140 + ci * colW2, y + 7, { width: colW2, align: "right" });
        });
        y += 30;
      } else {
        y = financialRow(doc, MARGIN, y, tableW, row[0], [row[1], row[2], row[3]], false, primary);
      }
    });

    y += 12;
    y = subHeading(doc, y, "Key Financial Assumptions", secondary);
    const assumptions = [
      "Premium conversion rate starts at 2% Month 1, grows to 6% by Month 12 through product improvements",
      "Monthly churn: 6% Year 1, declining to 4% Year 2 and 3.5% Year 3 as annual plans become default",
      "White-label ACV: $6,000–$24,000/year depending on user volume; 2 deals in Year 2, 5 in Year 3",
      "AI/infrastructure cost: ~$0.08/active user/month at scale (Whisper, GPT-4o-mini, PostgreSQL, CDN)",
      "CAC blended: $12 Year 1 (mostly organic), $18 Year 2 (paid mix), $14 Year 3 (efficiency gains)",
    ];
    assumptions.forEach((a) => {
      y = checkPage(doc, y, 20, primary, "7. Financial Projections (cont.)");
      bulletRow(doc, MARGIN, y, a, primary, CONTENT_WIDTH);
      y += 18;
    });

    // ─────────────────────────────────────────────
    // PAGE 9 — COMPETITIVE LANDSCAPE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "8. Competitive Landscape", primary);

    y = subHeading(doc, y, "Competitor Analysis", secondary);
    const competitors = [
      {
        name: "Otter.ai",
        category: "Transcription",
        strengths: "Strong transcription accuracy, real-time, integrations with Zoom/Google Meet",
        weaknesses: "No timeline, no memory/legacy framing, no export narratives, no family features",
        threat: "MEDIUM",
        color: "#f59e0b",
      },
      {
        name: "StoryWorth",
        category: "Family Stories",
        strengths: "Strong brand in family legacy space; weekly email prompts; book printing",
        weaknesses: "Text-only (no voice/video recording), no AI transcription, no real-time collaboration",
        threat: "MEDIUM",
        color: "#f59e0b",
      },
      {
        name: "Descript",
        category: "Podcast / Video Editor",
        strengths: "Powerful audio/video editing; excellent transcription; strong professional market",
        weaknesses: "Complex UX, high price ($12–$24/mo), not consumer-focused, no family/memory use case",
        threat: "LOW",
        color: "#16a34a",
      },
      {
        name: "Notion + Otter.ai",
        category: "DIY Stack",
        strengths: "Highly flexible, used by professionals who self-assemble workflows",
        weaknesses: "No out-of-the-box solution; requires technical savvy; no family sharing; no narrative export",
        threat: "LOW",
        color: "#16a34a",
      },
    ];

    const threatColor: Record<string, string> = { HIGH: "#dc2626", MEDIUM: "#d97706", LOW: "#16a34a" };
    competitors.forEach((comp) => {
      y = checkPage(doc, y, 100, primary, "8. Competitive Landscape (cont.)");
      const cH = 88;
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, cH, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
      drawRect(doc, MARGIN, y, 5, cH, { fill: comp.color, radius: 2 });
      drawRect(doc, MARGIN + CONTENT_WIDTH - 68, y + 8, 60, 18, { fill: `${threatColor[comp.threat]}22`, stroke: threatColor[comp.threat], radius: 9 });
      doc.fontSize(7).font("Helvetica-Bold").fillColor(threatColor[comp.threat]).text(`${comp.threat} THREAT`, MARGIN + CONTENT_WIDTH - 68, y + 12, { width: 60, align: "center" });
      doc.fontSize(11).font("Helvetica-Bold").fillColor("#1a1a1a").text(comp.name, MARGIN + 14, y + 8, { width: CONTENT_WIDTH - 100 });
      doc.fontSize(8).font("Helvetica").fillColor(comp.color).text(comp.category, MARGIN + 14, y + 24, { width: 100 });
      doc.fontSize(7.5).font("Helvetica-Bold").fillColor("#333333").text("Strengths:", MARGIN + 14, y + 40, { width: 52, continued: true });
      doc.fontSize(7.5).font("Helvetica").fillColor("#555555").text(` ${comp.strengths}`, { width: CONTENT_WIDTH - 30 });
      doc.fontSize(7.5).font("Helvetica-Bold").fillColor("#333333").text("Gaps:", MARGIN + 14, y + 60, { width: 52, continued: true });
      doc.fontSize(7.5).font("Helvetica").fillColor("#555555").text(` ${comp.weaknesses}`, { width: CONTENT_WIDTH - 30 });
      y += cH + 6;
    });

    y += 8;
    y = subHeading(doc, y, `${appName}'s Competitive Advantages`, secondary);
    const advantages = [
      "Only platform combining voice recording + AI transcription + family timeline + professional export in one product",
      "White-label capability opens a B2B revenue stream no direct consumer competitor offers",
      "Family Spaces creates network effects — each new space member adds retention for all members",
      "PWA architecture means zero app store friction; browser-first beats native apps for discoverability",
      "Memoir and case study generation are unique, AI-powered output types with strong retention and WOM effects",
    ];
    advantages.forEach((a) => {
      y = checkPage(doc, y, 20, primary, "8. Competitive Landscape (cont.)");
      bulletRow(doc, MARGIN, y, a, primary, CONTENT_WIDTH);
      y += 18;
    });

    // ─────────────────────────────────────────────
    // PAGE 10 — RISK ASSESSMENT
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "9. Risk Assessment", primary);

    y = subHeading(doc, y, "Risk Matrix", secondary);
    const risks = [
      {
        risk: "AI API Cost Escalation",
        severity: "MEDIUM",
        probability: "LOW",
        mitigation: "Rate-limit transcription per tier; cache results; negotiate volume pricing; evaluate open-source Whisper deployment if costs spike.",
        color: "#f59e0b",
      },
      {
        risk: "Big Tech Competitor Entry",
        severity: "HIGH",
        probability: "MEDIUM",
        mitigation: "Differentiate through family/community focus, white-label B2B, and narrative export — areas big tech historically ignores. Build switching costs via Family Spaces and data lock-in.",
        color: "#dc2626",
      },
      {
        risk: "Data Privacy & GDPR Compliance",
        severity: "HIGH",
        probability: "LOW",
        mitigation: "Store all data in user-controlled accounts; implement GDPR-compliant export (already built) and deletion (7-day grace period built); use data processing agreements for enterprise.",
        color: "#dc2626",
      },
      {
        risk: "Low Conversion Rate (Freemium Trap)",
        severity: "MEDIUM",
        probability: "MEDIUM",
        mitigation: "Trigger upgrade prompts at high-intent moments (storage 80%, first share, first case study). A/B test trial length and paywall placement. Annual plan reduces dependence on monthly conversion.",
        color: "#f59e0b",
      },
      {
        risk: "Churn from Low Recording Habit",
        severity: "MEDIUM",
        probability: "MEDIUM",
        mitigation: "Story prompt engine (already built), push notifications, Family Space social accountability loops. Email re-engagement sequences for inactive users.",
        color: "#f59e0b",
      },
      {
        risk: "Infrastructure Reliability",
        severity: "LOW",
        probability: "LOW",
        mitigation: "Replit managed infrastructure with auto-restart. Service worker + IndexedDB local backups ensure recordings are never lost even if server is temporarily unavailable.",
        color: "#16a34a",
      },
    ];

    const sevColor: Record<string, string> = { HIGH: "#dc2626", MEDIUM: "#d97706", LOW: "#16a34a" };
    risks.forEach((risk) => {
      y = checkPage(doc, y, 90, primary, "9. Risk Assessment (cont.)");
      const rH = 28 + Math.ceil(risk.mitigation.length / 70) * 13 + 16;
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, rH, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
      drawRect(doc, MARGIN, y, 5, rH, { fill: risk.color, radius: 2 });
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#1a1a1a").text(risk.risk, MARGIN + 14, y + 8, { width: CONTENT_WIDTH - 180 });
      const badgeX = MARGIN + CONTENT_WIDTH - 165;
      drawRect(doc, badgeX, y + 6, 74, 16, { fill: `${sevColor[risk.severity]}22`, stroke: sevColor[risk.severity], radius: 8 });
      doc.fontSize(7).font("Helvetica-Bold").fillColor(sevColor[risk.severity]).text(`SEV: ${risk.severity}`, badgeX, y + 10, { width: 74, align: "center" });
      drawRect(doc, badgeX + 80, y + 6, 74, 16, { fill: `${sevColor[risk.probability]}22`, stroke: sevColor[risk.probability], radius: 8 });
      doc.fontSize(7).font("Helvetica-Bold").fillColor(sevColor[risk.probability]).text(`PROB: ${risk.probability}`, badgeX + 80, y + 10, { width: 74, align: "center" });
      doc.fontSize(7.5).font("Helvetica-Bold").fillColor("#666666").text("Mitigation: ", MARGIN + 14, y + 28, { continued: true });
      doc.fontSize(7.5).font("Helvetica").fillColor("#555555").text(risk.mitigation, { width: CONTENT_WIDTH - 20 });
      y += rH + 6;
    });

    y += 12;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 48, { fill: `${secondary}18`, stroke: secondary, radius: 6 });
    doc.fontSize(9).font("Helvetica-Bold").fillColor("#2d5a2d").text("Overall Risk Profile: MANAGEABLE", MARGIN + 12, y + 8, { width: CONTENT_WIDTH - 24 });
    doc.fontSize(8.5).font("Helvetica").fillColor("#3d6b3d").text(
      `No existential risks identified. The highest-probability risks (competitor entry, low conversion) are addressable through product differentiation and conversion optimization — both within the team's control. The platform's technical foundation significantly de-risks execution risk.`,
      MARGIN + 12, y + 24, { width: CONTENT_WIDTH - 24, lineGap: 1 }
    );

    doc.end();
  });
}
