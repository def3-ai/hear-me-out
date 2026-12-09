import PDFDocument from "pdfkit";
import * as fs from "fs";
import * as path from "path";
import type { BrandConfig } from "@shared/brand-config";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

const COLORS = {
  black: "#1a1a1a",
  dark: "#333333",
  mid: "#666666",
  light: "#999999",
  veryLight: "#cccccc",
  border: "#dddddd",
  fill: "#f5f5f5",
  fillDark: "#e8e8e8",
  primary: "#4444cc",
  white: "#ffffff",
  sectionBg: "#f9f9f9",
};

function drawRect(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { fill?: string; stroke?: string; dash?: boolean; radius?: number } = {}
) {
  const { fill, stroke, dash, radius = 3 } = opts;
  if (dash) doc.dash(4, { space: 3 });
  if (radius > 0) {
    doc.roundedRect(x, y, w, h, radius);
  } else {
    doc.rect(x, y, w, h);
  }
  if (fill && stroke) {
    doc.fillAndStroke(fill, stroke);
  } else if (fill) {
    doc.fill(fill);
  } else if (stroke) {
    doc.stroke(stroke);
  }
  if (dash) doc.undash();
}

function drawLabel(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  text: string,
  opts: { size?: number; color?: string; bold?: boolean; align?: "left" | "center" | "right"; width?: number } = {}
) {
  const { size = 9, color = COLORS.dark, bold = false, align = "left", width = 200 } = opts;
  doc
    .fontSize(size)
    .fillColor(color)
    .font(bold ? "Helvetica-Bold" : "Helvetica")
    .text(text, x, y, { width, align });
}

function drawPageHeader(doc: PDFKit.PDFDocument, title: string, subtitle: string, primaryColor = COLORS.primary) {
  doc.fillColor(primaryColor).rect(MARGIN, MARGIN, CONTENT_WIDTH, 44).fill();
  doc
    .fontSize(16)
    .font("Helvetica-Bold")
    .fillColor(COLORS.white)
    .text(title, MARGIN + 14, MARGIN + 10, { width: CONTENT_WIDTH - 28 });
  doc
    .fontSize(9)
    .font("Helvetica")
    .fillColor(COLORS.white)
    .text(subtitle, MARGIN + 14, MARGIN + 28, { width: CONTENT_WIDTH - 28 });
}

function drawSectionLabel(doc: PDFKit.PDFDocument, x: number, y: number, label: string, width: number) {
  doc
    .fontSize(7)
    .font("Helvetica")
    .fillColor(COLORS.light)
    .text(label.toUpperCase(), x + 4, y + 4, { width: width - 8 });
}

function drawNoteArea(doc: PDFKit.PDFDocument, y: number, height = 70) {
  drawRect(doc, MARGIN, y, CONTENT_WIDTH, height, { fill: COLORS.sectionBg, stroke: COLORS.border, dash: true });
  drawLabel(doc, MARGIN + 8, y + 6, "Notes", { size: 7, color: COLORS.light, bold: false });
  const lineY = y + 20;
  const lineSpacing = 14;
  const lineCount = Math.floor((height - 24) / lineSpacing);
  for (let i = 0; i < lineCount; i++) {
    doc
      .moveTo(MARGIN + 8, lineY + i * lineSpacing)
      .lineTo(MARGIN + CONTENT_WIDTH - 8, lineY + i * lineSpacing)
      .strokeColor(COLORS.border)
      .lineWidth(0.5)
      .stroke();
  }
}

function drawAppHeader(doc: PDFKit.PDFDocument, y: number, appName = "hear me out!", primaryColor = COLORS.primary) {
  drawRect(doc, MARGIN, y, CONTENT_WIDTH, 30, { fill: COLORS.fillDark, stroke: COLORS.border });
  drawLabel(doc, MARGIN + 10, y + 10, appName, { size: 9, color: COLORS.dark, bold: true });
  const navItems = ["Home", "Record", "Timeline", "Cases", "Profile"];
  let nx = MARGIN + CONTENT_WIDTH - 340;
  navItems.forEach((item) => {
    drawRect(doc, nx, y + 7, 56, 16, { fill: COLORS.fill, stroke: COLORS.border, radius: 2 });
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.dark).text(item, nx, y + 11, { width: 56, align: "center" });
    nx += 64;
  });
  drawRect(doc, MARGIN + CONTENT_WIDTH - 62, y + 7, 54, 16, { fill: primaryColor, stroke: primaryColor, radius: 2 });
  doc.fontSize(7).font("Helvetica").fillColor(COLORS.white).text("Log Out", MARGIN + CONTENT_WIDTH - 62, y + 11, { width: 54, align: "center" });
}

function drawBottomNav(doc: PDFKit.PDFDocument, y: number) {
  drawRect(doc, MARGIN, y, CONTENT_WIDTH, 30, { fill: COLORS.fillDark, stroke: COLORS.border });
  const items = ["Home", "Record", "Timeline", "Cases", "Profile"];
  const w = CONTENT_WIDTH / items.length;
  items.forEach((item, i) => {
    const cx = MARGIN + i * w + w / 2;
    doc.fontSize(7).font("Helvetica").fillColor(i === 1 ? COLORS.primary : COLORS.mid).text(item, cx - w / 2, y + 11, { width: w, align: "center" });
  });
}

function startPage(doc: PDFKit.PDFDocument): void {
  doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
  drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: COLORS.white, radius: 0 });
}

function drawDividerLine(doc: PDFKit.PDFDocument, y: number) {
  doc.moveTo(MARGIN, y).lineTo(MARGIN + CONTENT_WIDTH, y).strokeColor(COLORS.border).lineWidth(0.5).stroke();
}

export function generateWireframePdf(outputPath: string, brand: BrandConfig = { appName: "hear me out!", tagline: "Tell Your Story. Share Your Legacy.", subtitle: "For families, storytellers, writers & professionals", primaryColor: "#4444cc", secondaryColor: "#3CB371", logoUrl: null, faviconUrl: null, trialDays: 3, poweredByVisible: true }): Promise<void> {
  return new Promise((resolve, reject) => {
    const primaryColor = brand.primaryColor || COLORS.primary;
    const secondaryColor = brand.secondaryColor || "#3CB371";
    const appName = brand.appName || "hear me out!";
    const tagline = brand.tagline || "Share your voice. Preserve your story.";
    const subtitle = brand.subtitle || "Longer subtitle text...";

    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margins: { top: 0, left: 0, right: 0, bottom: 0 },
      autoFirstPage: false,
      info: {
        Title: `${appName} — App Wireframe Reference`,
        Author: appName,
        Subject: "Printable wireframe and API reference",
      },
    });

    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    stream.on("error", reject);
    stream.on("finish", resolve);

    // ─────────────────────────────────────────────
    // COVER PAGE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#1e1e5a", radius: 0 });
    drawRect(doc, MARGIN, 200, CONTENT_WIDTH * 0.65, 3, { fill: primaryColor, radius: 0 });
    drawRect(doc, MARGIN + CONTENT_WIDTH * 0.65, 200, CONTENT_WIDTH * 0.35, 3, { fill: secondaryColor, radius: 0 });
    doc
      .fontSize(36)
      .font("Helvetica-Bold")
      .fillColor(COLORS.white)
      .text(appName, MARGIN, 140, { width: CONTENT_WIDTH, align: "center" });
    doc
      .fontSize(14)
      .font("Helvetica")
      .fillColor("#aaaadd")
      .text("App Wireframe & API Reference", MARGIN, 185, { width: CONTENT_WIDTH, align: "center" });
    doc
      .fontSize(10)
      .font("Helvetica")
      .fillColor("#8888bb")
      .text("Print-ready reference for desktop layout · US Letter · Portrait", MARGIN, 214, { width: CONTENT_WIDTH, align: "center" });

    const tocItems = [
      "1. Landing Page",
      "2. Authentication",
      "3. Home Dashboard",
      "4. Record a Memory",
      "5. Timeline",
      "6. Case Studies",
      "7. Profile & Subscription",
      "8. Admin — Branding",
      "9. Admin — Content",
      "10. Admin — Agent Dashboard",
      "11. Backend API Reference",
    ];

    doc
      .fontSize(11)
      .font("Helvetica-Bold")
      .fillColor(COLORS.white)
      .text("Table of Contents", MARGIN + 40, 280);
    doc.moveDown(0.4);

    tocItems.forEach((item) => {
      doc
        .fontSize(10)
        .font("Helvetica")
        .fillColor("#ccccee")
        .text(item, MARGIN + 60, doc.y);
      doc.moveDown(0.25);
    });

    doc
      .fontSize(9)
      .font("Helvetica")
      .fillColor("#666699")
      .text(`Generated: ${new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}`, MARGIN, PAGE_HEIGHT - 50, { width: CONTENT_WIDTH, align: "center" });

    // ─────────────────────────────────────────────
    // PAGE 1 — LANDING PAGE
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "1. Landing Page", "Route: /  · Unauthenticated view", primaryColor);

    let y = MARGIN + 58;

    // Hero section
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 130, { fill: "#e8e8f8", stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Hero Section", CONTENT_WIDTH);
    drawLabel(doc, MARGIN + 8, y + 20, appName, { size: 14, bold: true, color: primaryColor, width: CONTENT_WIDTH - 16 });
    drawLabel(doc, MARGIN + 8, y + 44, `Tagline: "${tagline}"`, { size: 10, color: COLORS.mid, width: CONTENT_WIDTH - 16 });
    drawLabel(doc, MARGIN + 8, y + 62, subtitle, { size: 9, color: COLORS.light, width: CONTENT_WIDTH - 16 });
    drawRect(doc, MARGIN + 8, y + 86, 110, 24, { fill: primaryColor, stroke: primaryColor, radius: 3 });
    doc.fontSize(9).font("Helvetica-Bold").fillColor(COLORS.white).text("Get Started Free", MARGIN + 8, y + 93, { width: 110, align: "center" });
    drawRect(doc, MARGIN + 126, y + 86, 110, 24, { fill: COLORS.fill, stroke: secondaryColor, radius: 3 });
    doc.fontSize(9).font("Helvetica").fillColor(secondaryColor).text("Sign In", MARGIN + 126, y + 93, { width: 110, align: "center" });

    y += 142;

    // Hero slide thumbnails
    const heroSlides = brand.heroSlides && brand.heroSlides.length > 0 ? brand.heroSlides : null;
    drawLabel(doc, MARGIN, y, "Hero Slides (customisable)", { size: 8, color: COLORS.mid, bold: true, width: CONTENT_WIDTH });
    y += 14;
    const slideCount = heroSlides ? Math.min(heroSlides.length, 3) : 3;
    for (let i = 0; i < slideCount; i++) {
      const sx = MARGIN + i * (CONTENT_WIDTH / 3 + 4);
      drawRect(doc, sx, y, CONTENT_WIDTH / 3 - 4, 60, { fill: COLORS.fillDark, stroke: COLORS.border });
      const slideTitle = heroSlides ? (heroSlides[i].title || `Slide ${i + 1}`) : `Slide ${i + 1}`;
      doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.dark).text(slideTitle, sx + 4, y + 18, { width: CONTENT_WIDTH / 3 - 12 });
      if (heroSlides && heroSlides[i].description) {
        doc.fontSize(6).font("Helvetica").fillColor(COLORS.mid).text(heroSlides[i].description.slice(0, 60) + (heroSlides[i].description.length > 60 ? "…" : ""), sx + 4, y + 34, { width: CONTENT_WIDTH / 3 - 12 });
      }
    }
    y += 72;

    // Features section
    drawLabel(doc, MARGIN, y, "Features Section", { size: 8, color: COLORS.mid, bold: true, width: CONTENT_WIDTH });
    y += 14;
    const featureCols = 3;
    const featureW = (CONTENT_WIDTH - (featureCols - 1) * 8) / featureCols;
    const brandFeatures = brand.featuresContent && brand.featuresContent.length > 0 ? brand.featuresContent : null;
    const defaultFeatureNames = ["Voice Recording", "AI Transcription", "Memory Timeline"];
    for (let i = 0; i < featureCols; i++) {
      const fx = MARGIN + i * (featureW + 8);
      const accentColor = i % 2 === 0 ? primaryColor : secondaryColor;
      drawRect(doc, fx, y, featureW, 52, { fill: COLORS.fill, stroke: COLORS.border });
      drawRect(doc, fx, y, featureW, 4, { fill: accentColor, radius: 2 });
      const fTitle = brandFeatures ? (brandFeatures[i]?.title || defaultFeatureNames[i]) : defaultFeatureNames[i];
      const fDesc = brandFeatures ? (brandFeatures[i]?.desc || "Feature description goes here.") : "Feature description goes here.";
      doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.dark).text(fTitle, fx + 6, y + 10, { width: featureW - 12 });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text(fDesc.slice(0, 55), fx + 6, y + 24, { width: featureW - 12 });
    }
    y += 64;

    drawNoteArea(doc, y, 100);

    // ─────────────────────────────────────────────
    // PAGE 2 — AUTHENTICATION
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "2. Authentication", "Route: /auth  · Modes: Login · Register · Forgot Password · Reset Password", primaryColor);

    y = MARGIN + 58;

    const halfW = (CONTENT_WIDTH - 16) / 2;

    // Login form
    drawRect(doc, MARGIN, y, halfW, 200, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Login Form", halfW);
    let fy = y + 20;
    [["Email", "you@example.com"], ["Password", "••••••••"]].forEach(([lbl, ph]) => {
      doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.dark).text(lbl, MARGIN + 8, fy, { width: halfW - 16 });
      fy += 12;
      drawRect(doc, MARGIN + 8, fy, halfW - 16, 18, { fill: COLORS.white, stroke: COLORS.border });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text(ph, MARGIN + 12, fy + 5, { width: halfW - 24 });
      fy += 24;
    });
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.primary).text("Forgot password?", MARGIN + 8, fy, { width: halfW - 16 });
    fy += 16;
    drawRect(doc, MARGIN + 8, fy, halfW - 16, 20, { fill: COLORS.primary, stroke: COLORS.primary, radius: 3 });
    doc.fontSize(8).font("Helvetica-Bold").fillColor(COLORS.white).text("Sign In", MARGIN + 8, fy + 5, { width: halfW - 16, align: "center" });
    fy += 28;
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text("Don't have an account? Sign Up", MARGIN + 8, fy, { width: halfW - 16, align: "center" });

    // Register form
    const rx = MARGIN + halfW + 16;
    drawRect(doc, rx, y, halfW, 200, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, rx, y, "Registration Form", halfW);
    fy = y + 20;
    [["First Name", "First"], ["Last Name", "Last"], ["Email", "you@example.com"], ["Password", "At least 6 characters"]].forEach(([lbl, ph]) => {
      doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.dark).text(lbl, rx + 8, fy, { width: halfW - 16 });
      fy += 12;
      drawRect(doc, rx + 8, fy, halfW - 16, 16, { fill: COLORS.white, stroke: COLORS.border });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text(ph, rx + 12, fy + 4, { width: halfW - 24 });
      fy += 22;
    });
    drawRect(doc, rx + 8, fy, halfW - 16, 18, { fill: COLORS.primary, stroke: COLORS.primary, radius: 3 });
    doc.fontSize(8).font("Helvetica-Bold").fillColor(COLORS.white).text("Create Account", rx + 8, fy + 4, { width: halfW - 16, align: "center" });

    y += 216;

    // Forgot / Reset states
    const stateW = (CONTENT_WIDTH - 8) / 2;
    drawRect(doc, MARGIN, y, stateW, 80, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Forgot Password State", stateW);
    doc.fontSize(8).font("Helvetica").fillColor(COLORS.dark).text("Enter email → \"Send Reset Link\" button → Success message shows \"Check your email\"", MARGIN + 8, y + 20, { width: stateW - 16 });

    drawRect(doc, MARGIN + stateW + 8, y, stateW, 80, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN + stateW + 8, y, "Reset Password State", stateW);
    doc.fontSize(8).font("Helvetica").fillColor(COLORS.dark).text("Two password fields → \"Reset Password\" → Success message → redirect to Sign In.", MARGIN + stateW + 16, y + 20, { width: stateW - 16 });

    y += 96;
    drawNoteArea(doc, y, 110);

    // ─────────────────────────────────────────────
    // PAGE 3 — HOME DASHBOARD
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "3. Home Dashboard", "Route: /  · Authenticated view · Requires login", primaryColor);

    y = MARGIN + 58;
    drawAppHeader(doc, y, appName, primaryColor);
    y += 36;

    // Welcome banner
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 44, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Welcome Banner", CONTENT_WIDTH);
    drawLabel(doc, MARGIN + 8, y + 18, "Welcome back, [First Name]   [Premium Badge?]", { size: 10, bold: true, color: COLORS.dark, width: CONTENT_WIDTH - 16 });

    y += 52;

    // Stats row
    const statW = (CONTENT_WIDTH - 16) / 3;
    ["My Recordings\n[count]", "Shared\n[count]", "Plan\nFree / Premium"].forEach((txt, i) => {
      const sx = MARGIN + i * (statW + 8);
      drawRect(doc, sx, y, statW, 48, { fill: COLORS.fill, stroke: COLORS.border });
      doc.fontSize(8).font("Helvetica").fillColor(COLORS.dark).text(txt, sx + 6, y + 12, { width: statW - 12, align: "center" });
    });

    y += 60;

    // Recent memories
    drawLabel(doc, MARGIN, y, "Recent Memories", { size: 9, bold: true, color: COLORS.dark, width: 200 });
    drawRect(doc, MARGIN + CONTENT_WIDTH - 70, y - 2, 70, 18, { fill: COLORS.fill, stroke: COLORS.border, radius: 2 });
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text("View All →", MARGIN + CONTENT_WIDTH - 70, y + 3, { width: 70, align: "center" });
    y += 20;

    for (let i = 0; i < 3; i++) {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 42, { fill: COLORS.fill, stroke: COLORS.border });
      doc.fontSize(9).font("Helvetica-Bold").fillColor(COLORS.dark).text(`Recording Title ${i + 1}`, MARGIN + 8, y + 8, { width: CONTENT_WIDTH - 80 });
      drawRect(doc, MARGIN + CONTENT_WIDTH - 68, y + 6, 60, 14, { fill: COLORS.fillDark, stroke: COLORS.border, radius: 8 });
      doc.fontSize(6).font("Helvetica").fillColor(COLORS.mid).text("Ready", MARGIN + CONTENT_WIDTH - 68, y + 10, { width: 60, align: "center" });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text("Transcription preview text...", MARGIN + 8, y + 22, { width: CONTENT_WIDTH - 24 });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text("Jan 1, 2025", MARGIN + 8, y + 34, { width: 100 });
      y += 50;
    }

    y += 4;
    drawLabel(doc, MARGIN, y, "Shared With You (up to 2 items shown)", { size: 9, bold: true, color: COLORS.dark, width: CONTENT_WIDTH });
    y += 16;
    for (let i = 0; i < 2; i++) {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 30, { fill: COLORS.fill, stroke: COLORS.border });
      doc.fontSize(8).font("Helvetica").fillColor(COLORS.dark).text(`Shared Memory ${i + 1}`, MARGIN + 8, y + 10, { width: CONTENT_WIDTH - 16 });
      y += 38;
    }

    y += 4;
    drawBottomNav(doc, y);
    y += 38;
    drawNoteArea(doc, y, 58);

    // ─────────────────────────────────────────────
    // PAGE 4 — RECORD
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "4. Record a Memory", "Route: /record  · Tabs: Audio · Video · Upload", primaryColor);

    y = MARGIN + 58;
    drawAppHeader(doc, y, appName, primaryColor);
    y += 36;

    // Tabs
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 26, { fill: COLORS.fill, stroke: COLORS.border });
    const tabLabels = ["Audio Recording", "Video Recording", "Upload File"];
    const tabW = CONTENT_WIDTH / tabLabels.length;
    tabLabels.forEach((lbl, i) => {
      if (i === 0) drawRect(doc, MARGIN + i * tabW, y, tabW, 26, { fill: COLORS.primary, stroke: COLORS.primary, radius: 0 });
      doc.fontSize(8).font(i === 0 ? "Helvetica-Bold" : "Helvetica").fillColor(i === 0 ? COLORS.white : COLORS.dark).text(lbl, MARGIN + i * tabW, y + 9, { width: tabW, align: "center" });
    });

    y += 34;

    // Form fields
    drawLabel(doc, MARGIN, y, "Memory Title (optional)", { size: 8, bold: true, color: COLORS.dark, width: CONTENT_WIDTH });
    y += 14;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 22, { fill: COLORS.white, stroke: COLORS.border });
    doc.fontSize(8).font("Helvetica").fillColor(COLORS.light).text("e.g. Summer vacation 1998", MARGIN + 8, y + 7, { width: CONTENT_WIDTH - 16 });

    y += 30;
    drawLabel(doc, MARGIN, y, "Story Date (optional)", { size: 8, bold: true, color: COLORS.dark, width: CONTENT_WIDTH });
    y += 14;
    drawRect(doc, MARGIN, y, 200, 22, { fill: COLORS.white, stroke: COLORS.border });
    doc.fontSize(8).font("Helvetica").fillColor(COLORS.light).text("YYYY-MM-DD", MARGIN + 8, y + 7, { width: 184 });

    y += 36;

    // Record button area
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 110, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Recording Control Area", CONTENT_WIDTH);
    const cx = MARGIN + CONTENT_WIDTH / 2;
    doc.circle(cx, y + 62, 32).fillAndStroke(COLORS.primary, COLORS.primary);
    doc.fontSize(8).font("Helvetica-Bold").fillColor(COLORS.white).text("START", cx - 16, y + 59);
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text("Press to begin recording", cx - 60, y + 98, { width: 120, align: "center" });

    y += 122;

    // Timer display
    drawRect(doc, MARGIN + CONTENT_WIDTH / 2 - 40, y, 80, 24, { fill: COLORS.fillDark, stroke: COLORS.border });
    doc.fontSize(11).font("Helvetica-Bold").fillColor(COLORS.dark).text("00:00", MARGIN + CONTENT_WIDTH / 2 - 40, y + 7, { width: 80, align: "center" });

    y += 36;

    // States description
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 44, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "State Transitions", CONTENT_WIDTH);
    doc.fontSize(7.5).font("Helvetica").fillColor(COLORS.dark).text("idle → recording (green mic) → saving (spinner) → complete (checkmark) → redirects to /timeline", MARGIN + 8, y + 18, { width: CONTENT_WIDTH - 16 });

    y += 54;
    drawBottomNav(doc, y);
    y += 38;
    drawNoteArea(doc, y, 70);

    // ─────────────────────────────────────────────
    // PAGE 5 — TIMELINE
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "5. Timeline", "Route: /timeline  · Tabs: My Recordings · Shared with Me", primaryColor);

    y = MARGIN + 58;
    drawAppHeader(doc, y, appName, primaryColor);
    y += 36;

    // Tabs
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 26, { fill: COLORS.fill, stroke: COLORS.border });
    const tlTabs = ["My Recordings (N)", "Shared (N)"];
    tlTabs.forEach((lbl, i) => {
      if (i === 0) drawRect(doc, MARGIN + i * (CONTENT_WIDTH / 2), y, CONTENT_WIDTH / 2, 26, { fill: COLORS.primary, stroke: COLORS.primary, radius: 0 });
      doc.fontSize(8).font(i === 0 ? "Helvetica-Bold" : "Helvetica").fillColor(i === 0 ? COLORS.white : COLORS.dark).text(lbl, MARGIN + i * (CONTENT_WIDTH / 2), y + 9, { width: CONTENT_WIDTH / 2, align: "center" });
    });

    y += 34;

    // Date group
    drawLabel(doc, MARGIN, y, "● January 2025  [2]", { size: 9, bold: true, color: COLORS.dark, width: 200 });
    y += 18;

    for (let i = 0; i < 2; i++) {
      drawRect(doc, MARGIN + 8, y, CONTENT_WIDTH - 8, 54, { fill: COLORS.fill, stroke: COLORS.border });
      doc.fontSize(9).font("Helvetica-Bold").fillColor(COLORS.dark).text(`Recording Title ${i + 1}`, MARGIN + 16, y + 8, { width: 240 });
      drawRect(doc, MARGIN + CONTENT_WIDTH - 60, y + 6, 52, 14, { fill: COLORS.fillDark, stroke: COLORS.border, radius: 8 });
      doc.fontSize(6).font("Helvetica").fillColor(COLORS.mid).text("Ready", MARGIN + CONTENT_WIDTH - 60, y + 10, { width: 52, align: "center" });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text("Transcription preview excerpt for this recording...", MARGIN + 16, y + 24, { width: CONTENT_WIDTH - 40 });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text("📅 Jan 15, 2025     🔗 Shared", MARGIN + 16, y + 40, { width: CONTENT_WIDTH - 40 });
      y += 62;
    }

    // Detail dialog sketch
    y += 8;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 130, { fill: COLORS.fill, stroke: COLORS.primary });
    drawSectionLabel(doc, MARGIN, y, "Detail Dialog (opens on card click)", CONTENT_WIDTH);
    let dy = y + 18;
    drawLabel(doc, MARGIN + 10, dy, "Recording Title                           [Edit]  [Delete]", { size: 9, bold: true, color: COLORS.dark, width: CONTENT_WIDTH - 20 });
    dy += 16;
    drawRect(doc, MARGIN + 10, dy, 280, 18, { fill: COLORS.white, stroke: COLORS.border });
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text("▶  Audio Player", MARGIN + 18, dy + 5, { width: 270 });
    dy += 26;
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text("📅 Story Date: January 15, 2025", MARGIN + 10, dy, { width: 200 });
    dy += 14;
    drawRect(doc, MARGIN + 10, dy, CONTENT_WIDTH - 20, 28, { fill: COLORS.white, stroke: COLORS.border });
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.dark).text("Transcription text appears here...", MARGIN + 14, dy + 8, { width: CONTENT_WIDTH - 30 });
    dy += 36;
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text("💬 Comments (N)      [input]  [Send]      [Share with Others]", MARGIN + 10, dy, { width: CONTENT_WIDTH - 20 });

    y += 140;
    drawBottomNav(doc, y);
    y += 38;
    drawNoteArea(doc, y, 54);

    // ─────────────────────────────────────────────
    // PAGE 6 — CASE STUDIES
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "6. Case Studies", "Route: /case-studies  · Views: List · Create · Edit · View", primaryColor);

    y = MARGIN + 58;
    drawAppHeader(doc, y, appName, primaryColor);
    y += 36;

    // List view
    drawLabel(doc, MARGIN, y, "List View", { size: 9, bold: true, color: COLORS.dark, width: 200 });
    drawRect(doc, MARGIN + CONTENT_WIDTH - 56, y - 2, 56, 18, { fill: COLORS.primary, stroke: COLORS.primary, radius: 3 });
    doc.fontSize(8).font("Helvetica-Bold").fillColor(COLORS.white).text("+ New", MARGIN + CONTENT_WIDTH - 56, y + 3, { width: 56, align: "center" });
    y += 22;

    for (let i = 0; i < 2; i++) {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 40, { fill: COLORS.fill, stroke: COLORS.border });
      drawRect(doc, MARGIN + 8, y + 8, 24, 24, { fill: "#e0e0f8", stroke: COLORS.border, radius: 12 });
      doc.fontSize(8).font("Helvetica-Bold").fillColor(COLORS.dark).text(`Case Study Title ${i + 1}`, MARGIN + 40, y + 8, { width: CONTENT_WIDTH - 80 });
      drawRect(doc, MARGIN + CONTENT_WIDTH - 60, y + 6, 52, 14, { fill: COLORS.fillDark, stroke: COLORS.border, radius: 8 });
      doc.fontSize(6).font("Helvetica").fillColor(COLORS.mid).text(i === 0 ? "published" : "draft", MARGIN + CONTENT_WIDTH - 60, y + 10, { width: 52, align: "center" });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text("Summary excerpt...", MARGIN + 40, y + 22, { width: CONTENT_WIDTH - 100 });
      y += 48;
    }

    y += 8;

    // Create & Edit layout side by side
    const csHalfW = (CONTENT_WIDTH - 12) / 2;
    drawRect(doc, MARGIN, y, csHalfW, 150, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Create View", csHalfW);
    let cy2 = y + 20;
    doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.dark).text("Title", MARGIN + 8, cy2, { width: csHalfW - 16 });
    cy2 += 12;
    drawRect(doc, MARGIN + 8, cy2, csHalfW - 16, 16, { fill: COLORS.white, stroke: COLORS.border });
    cy2 += 22;
    doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.dark).text("Select Recordings (check)", MARGIN + 8, cy2, { width: csHalfW - 16 });
    cy2 += 12;
    for (let i = 0; i < 3; i++) {
      drawRect(doc, MARGIN + 8, cy2, csHalfW - 16, 14, { fill: COLORS.white, stroke: COLORS.border });
      cy2 += 18;
    }
    cy2 += 6;
    drawRect(doc, MARGIN + 8, cy2, csHalfW - 16, 18, { fill: COLORS.primary, stroke: COLORS.primary, radius: 3 });
    doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.white).text("Create Case Study", MARGIN + 8, cy2 + 5, { width: csHalfW - 16, align: "center" });

    const esx = MARGIN + csHalfW + 12;
    drawRect(doc, esx, y, csHalfW, 150, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, esx, y, "Edit / Generate View", csHalfW);
    cy2 = y + 20;
    const sections2 = ["Challenge", "Approach", "Solution", "Results", "Key Takeaways"];
    sections2.forEach((s) => {
      drawRect(doc, esx + 8, cy2, csHalfW - 16, 16, { fill: COLORS.white, stroke: COLORS.border });
      doc.fontSize(6.5).font("Helvetica-Bold").fillColor(COLORS.dark).text(s + "  [Edit]", esx + 12, cy2 + 4, { width: csHalfW - 24 });
      cy2 += 20;
    });

    y += 162;
    drawLabel(doc, MARGIN, y, "AI Chat Panel (floating button, slides up from bottom-right)", { size: 7.5, color: COLORS.mid, width: CONTENT_WIDTH });
    y += 14;
    drawRect(doc, MARGIN + CONTENT_WIDTH - 40, y, 36, 36, { fill: COLORS.primary, stroke: COLORS.primary, radius: 18 });
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.white).text("💬", MARGIN + CONTENT_WIDTH - 40, y + 14, { width: 36, align: "center" });

    y += 52;
    drawBottomNav(doc, y);
    y += 38;
    drawNoteArea(doc, y, 55);

    // ─────────────────────────────────────────────
    // PAGE 7 — PROFILE & SUBSCRIPTION
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "7. Profile & Subscription", "Route: /profile  · Authenticated view", primaryColor);

    y = MARGIN + 58;
    drawAppHeader(doc, y, appName, primaryColor);
    y += 36;

    // User card
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 56, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "User Info Card", CONTENT_WIDTH);
    doc.circle(MARGIN + 32, y + 32, 18).fillAndStroke(COLORS.fillDark, COLORS.border);
    doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text("Avatar", MARGIN + 22, y + 28, { width: 36, align: "center" });
    drawLabel(doc, MARGIN + 58, y + 14, "[First Name] [Last Name]    [Premium Badge]", { size: 10, bold: true, color: COLORS.dark, width: CONTENT_WIDTH - 70 });
    drawLabel(doc, MARGIN + 58, y + 30, "user@example.com", { size: 8, color: COLORS.mid, width: CONTENT_WIDTH - 70 });

    y += 64;

    // Usage card
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 50, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Recording Usage", CONTENT_WIDTH);
    doc.fontSize(8).font("Helvetica").fillColor(COLORS.dark).text("This month:", MARGIN + 8, y + 20, { width: 100 });
    doc.fontSize(10).font("Helvetica-Bold").fillColor(COLORS.dark).text("Unlimited", MARGIN + CONTENT_WIDTH - 90, y + 18, { width: 82, align: "right" });

    y += 58;

    // Plan comparison table
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 100, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Plan Comparison Table", CONTENT_WIDTH);
    let ty = y + 20;
    const planCols = [MARGIN + 8, MARGIN + 200, MARGIN + 310, MARGIN + 420];
    doc.fontSize(7.5).font("Helvetica-Bold").fillColor(COLORS.dark).text("Feature", planCols[0], ty, { width: 180 });
    doc.fontSize(7.5).font("Helvetica-Bold").fillColor(COLORS.dark).text("Free", planCols[2], ty, { width: 80, align: "center" });
    doc.fontSize(7.5).font("Helvetica-Bold").fillColor(COLORS.dark).text("Premium", planCols[3], ty, { width: 80, align: "center" });
    ty += 14;
    drawDividerLine(doc, ty);
    const planRows = [["Recordings/month", "✓", "5", "Unlimited"], ["AI Transcription", "✓", "✓", "✓"], ["Date Detection", "✓", "✓", "✓"], ["Sharing & Comments", "✓", "✓", "✓"]];
    planRows.forEach(([feat, , free, prem]) => {
      ty += 4;
      doc.fontSize(7.5).font("Helvetica").fillColor(COLORS.dark).text(feat, planCols[0], ty, { width: 180 });
      doc.fontSize(7.5).font("Helvetica").fillColor(COLORS.dark).text(free, planCols[2], ty, { width: 80, align: "center" });
      doc.fontSize(7.5).font("Helvetica").fillColor(COLORS.dark).text(prem, planCols[3], ty, { width: 80, align: "center" });
      ty += 14;
    });

    y += 108;

    // Buttons
    ["White Label Settings (→ /admin/branding)", "Agent Dashboard (→ /admin/agents)", "Sign Out"].forEach((lbl) => {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 22, { fill: COLORS.fill, stroke: COLORS.border, radius: 3 });
      doc.fontSize(8).font("Helvetica").fillColor(COLORS.dark).text(lbl, MARGIN, y + 7, { width: CONTENT_WIDTH, align: "center" });
      y += 28;
    });

    drawBottomNav(doc, y);
    y += 38;
    drawNoteArea(doc, y, 65);

    // ─────────────────────────────────────────────
    // PAGE 8 — ADMIN BRANDING
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "8. Admin — Branding", "Route: /admin/branding  · White-label customisation", primaryColor);

    y = MARGIN + 58;
    drawAppHeader(doc, y, appName, primaryColor);
    y += 36;

    const brandFields = [
      ["App Name", "hear me out!"],
      ["Tagline", "Share your voice. Preserve your story."],
      ["Subtitle", "Longer subtitle text..."],
      ["Primary Color", "#4444cc  [color swatch]"],
      ["Secondary Color", "#cc4444  [color swatch]"],
      ["Logo URL", "https://..."],
      ["Favicon URL", "https://..."],
      ["Trial Days", "7"],
    ];

    const colW = (CONTENT_WIDTH - 12) / 2;
    brandFields.forEach((field, i) => {
      const bx = i % 2 === 0 ? MARGIN : MARGIN + colW + 12;
      if (i % 2 === 0 && i > 0) y += 34;
      doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.dark).text(field[0], bx, y, { width: colW });
      const iy = y + 12;
      drawRect(doc, bx, iy, colW, 18, { fill: COLORS.white, stroke: COLORS.border });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text(field[1], bx + 6, iy + 5, { width: colW - 12 });
    });

    y += 38;

    // Hero slides editor
    drawLabel(doc, MARGIN, y, "Hero Slides Editor", { size: 9, bold: true, color: COLORS.dark, width: 200 });
    y += 16;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 70, { fill: COLORS.fill, stroke: COLORS.border });
    drawSectionLabel(doc, MARGIN, y, "Slide cards (title, subtitle, image URL, CTA text, CTA URL) — one per slide, Add/Remove", CONTENT_WIDTH);
    for (let i = 0; i < 3; i++) {
      const sx = MARGIN + 8 + i * ((CONTENT_WIDTH - 24) / 3 + 4);
      drawRect(doc, sx, y + 18, (CONTENT_WIDTH - 24) / 3, 44, { fill: COLORS.white, stroke: COLORS.border });
      doc.fontSize(6.5).font("Helvetica").fillColor(COLORS.mid).text(`Slide ${i + 1}`, sx + 4, y + 22, { width: (CONTENT_WIDTH - 24) / 3 - 8 });
    }

    y += 82;

    // Features & Benefits
    drawLabel(doc, MARGIN, y, "Features / Benefits / Case Study Sections (rich text or structured fields)", { size: 8, color: COLORS.mid, width: CONTENT_WIDTH });
    y += 16;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 40, { fill: COLORS.fill, stroke: COLORS.border, dash: true });
    doc.fontSize(7.5).font("Helvetica").fillColor(COLORS.light).text("Expandable editor panels for each section", MARGIN + 8, y + 16, { width: CONTENT_WIDTH - 16 });

    y += 52;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 22, { fill: COLORS.primary, stroke: COLORS.primary, radius: 3 });
    doc.fontSize(8).font("Helvetica-Bold").fillColor(COLORS.white).text("Save Branding Settings", MARGIN, y + 7, { width: CONTENT_WIDTH, align: "center" });

    y += 32;
    drawNoteArea(doc, y, 110);

    // ─────────────────────────────────────────────
    // PAGE 9 — ADMIN CONTENT
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "9. Admin — Content", "Route: /admin/content  · Content management for landing page", primaryColor);

    y = MARGIN + 58;
    drawAppHeader(doc, y, appName, primaryColor);
    y += 36;

    drawLabel(doc, MARGIN, y, "Content Admin Panel", { size: 10, bold: true, color: COLORS.dark, width: 300 });
    y += 20;

    const contentSections = [
      ["Hero Content", "Title, subtitle, CTA buttons, background settings"],
      ["Features Section", "Feature cards: icon, title, description"],
      ["Benefits Section", "Benefit items: heading, body text"],
      ["Case Study Section", "Showcase case study: title, stats, quote"],
      ["Footer Content", "Links, social media, copyright text"],
    ];

    contentSections.forEach(([title, desc]) => {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 44, { fill: COLORS.fill, stroke: COLORS.border });
      drawLabel(doc, MARGIN + 8, y + 8, title, { size: 9, bold: true, color: COLORS.dark, width: CONTENT_WIDTH - 100 });
      doc.fontSize(7.5).font("Helvetica").fillColor(COLORS.mid).text(desc, MARGIN + 8, y + 24, { width: CONTENT_WIDTH - 80 });
      drawRect(doc, MARGIN + CONTENT_WIDTH - 66, y + 13, 58, 18, { fill: COLORS.fill, stroke: COLORS.border, radius: 2 });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text("Edit  ▼", MARGIN + CONTENT_WIDTH - 66, y + 18, { width: 58, align: "center" });
      y += 52;
    });

    y += 4;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 22, { fill: COLORS.primary, stroke: COLORS.primary, radius: 3 });
    doc.fontSize(8).font("Helvetica-Bold").fillColor(COLORS.white).text("Save All Content Changes", MARGIN, y + 7, { width: CONTENT_WIDTH, align: "center" });

    y += 32;
    drawNoteArea(doc, y, 140);

    // ─────────────────────────────────────────────
    // PAGE 10 — AGENT DASHBOARD
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "10. Admin — Agent Dashboard", "Route: /admin/agents  · AI agent monitoring & control", primaryColor);

    y = MARGIN + 58;
    drawAppHeader(doc, y, appName, primaryColor);
    y += 36;

    // Summary cards
    const agentTypes = [
      { name: "Monitoring Agent", color: "#44aa44" },
      { name: "Code Quality Agent", color: "#aa4444" },
      { name: "Testing Agent", color: "#4444aa" },
    ];
    const agentCardW = (CONTENT_WIDTH - 16) / 3;
    agentTypes.forEach((agent, i) => {
      const ax = MARGIN + i * (agentCardW + 8);
      drawRect(doc, ax, y, agentCardW, 56, { fill: COLORS.fill, stroke: COLORS.border });
      drawRect(doc, ax, y, agentCardW, 6, { fill: agent.color, stroke: agent.color, radius: 0 });
      doc.fontSize(7.5).font("Helvetica-Bold").fillColor(COLORS.dark).text(agent.name, ax + 6, y + 14, { width: agentCardW - 12 });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text("Last run: — mins ago", ax + 6, y + 28, { width: agentCardW - 12 });
      doc.fontSize(7).font("Helvetica").fillColor(COLORS.light).text("Status: success / pending", ax + 6, y + 40, { width: agentCardW - 12 });
    });

    y += 68;

    // Run all button
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 24, { fill: COLORS.primary, stroke: COLORS.primary, radius: 3 });
    doc.fontSize(8).font("Helvetica-Bold").fillColor(COLORS.white).text("▶  Run All Agents Now", MARGIN, y + 8, { width: CONTENT_WIDTH, align: "center" });

    y += 34;

    // Agent runs log table
    drawLabel(doc, MARGIN, y, "Recent Agent Runs (last 50)", { size: 9, bold: true, color: COLORS.dark, width: 300 });
    y += 16;

    const logColWidths = [90, 80, 70, CONTENT_WIDTH - 244];
    const logHeaders = ["Agent Type", "Started At", "Status", "Result Summary"];
    let lx = MARGIN;
    logHeaders.forEach((h, i) => {
      drawRect(doc, lx, y, logColWidths[i], 18, { fill: COLORS.fillDark, stroke: COLORS.border });
      doc.fontSize(7).font("Helvetica-Bold").fillColor(COLORS.dark).text(h, lx + 4, y + 5, { width: logColWidths[i] - 8 });
      lx += logColWidths[i];
    });
    y += 18;

    for (let row = 0; row < 5; row++) {
      lx = MARGIN;
      const rowData = [
        ["monitoring", "code_quality", "testing", "monitoring", "code_quality"][row],
        "Apr 11, 2026 10:30",
        ["success", "success", "failed", "success", "running"][row],
        "Checks passed. No issues found.",
      ];
      rowData.forEach((cell, i) => {
        drawRect(doc, lx, y, logColWidths[i], 18, { fill: row % 2 === 0 ? COLORS.white : COLORS.sectionBg, stroke: COLORS.border });
        doc.fontSize(7).font("Helvetica").fillColor(COLORS.dark).text(cell, lx + 4, y + 5, { width: logColWidths[i] - 8 });
        lx += logColWidths[i];
      });
      y += 18;
    }

    y += 12;
    drawNoteArea(doc, y, 150);

    // ─────────────────────────────────────────────
    // PAGE 11 — BACKEND API REFERENCE
    // ─────────────────────────────────────────────
    startPage(doc);
    drawPageHeader(doc, "11. Backend API Reference", "Express/Node.js REST API  · All routes use /api prefix", primaryColor);

    y = MARGIN + 58;

    const apiGroups: { group: string; routes: { method: string; path: string; auth: boolean; desc: string }[] }[] = [
      {
        group: "Auth & User",
        routes: [
          { method: "GET", path: "/api/auth/user", auth: true, desc: "Get current user profile, subscription, and capabilities" },
          { method: "GET", path: "/api/users/search?q=", auth: true, desc: "Search users by name/email for sharing" },
          { method: "POST", path: "/api/auth/forgot-password", auth: false, desc: "Send password reset email" },
          { method: "POST", path: "/api/auth/reset-password", auth: false, desc: "Reset password with token" },
        ],
      },
      {
        group: "Recordings",
        routes: [
          { method: "GET", path: "/api/recordings", auth: true, desc: "List my recordings + shared recordings" },
          { method: "POST", path: "/api/recordings", auth: true, desc: "Create audio recording (base64 data), triggers async transcription" },
          { method: "POST", path: "/api/recordings/video", auth: true, desc: "Create video recording (base64 data), triggers async transcription" },
          { method: "GET", path: "/api/recordings/:id", auth: true, desc: "Get single recording (owner or shared user only)" },
          { method: "PATCH", path: "/api/recordings/:id", auth: true, desc: "Update title, storyDate, transcription, or visibility" },
          { method: "DELETE", path: "/api/recordings/:id", auth: true, desc: "Delete recording (owner only)" },
        ],
      },
      {
        group: "Comments & Sharing",
        routes: [
          { method: "GET", path: "/api/recordings/:id/comments", auth: true, desc: "List comments for a recording" },
          { method: "POST", path: "/api/recordings/:id/comments", auth: true, desc: "Add a comment to a recording" },
          { method: "DELETE", path: "/api/comments/:id", auth: true, desc: "Delete a comment (author or recording owner)" },
          { method: "GET", path: "/api/recordings/:id/shares", auth: true, desc: "List users a recording is shared with (owner only)" },
          { method: "POST", path: "/api/recordings/:id/shares", auth: true, desc: "Share a recording with another user" },
          { method: "DELETE", path: "/api/shares/:id", auth: true, desc: "Remove a share" },
        ],
      },
      {
        group: "Case Studies",
        routes: [
          { method: "GET", path: "/api/case-studies", auth: true, desc: "List all case studies for current user" },
          { method: "POST", path: "/api/case-studies", auth: true, desc: "Create a new case study with title + recordingIds" },
          { method: "GET", path: "/api/case-studies/:id", auth: true, desc: "Get a single case study with recordings" },
          { method: "POST", path: "/api/case-studies/:id/generate", auth: true, desc: "Generate case study content with GPT-4o-mini" },
          { method: "PATCH", path: "/api/case-studies/:id", auth: true, desc: "Update title, content, summary, status, visibility" },
          { method: "DELETE", path: "/api/case-studies/:id", auth: true, desc: "Delete a case study" },
          { method: "POST", path: "/api/case-studies/:id/chat", auth: true, desc: "Stream AI chat response for case study assistance" },
          { method: "GET", path: "/api/case-studies/:id/chat/history", auth: true, desc: "Get chat conversation history" },
        ],
      },
      {
        group: "Subscriptions & Payments",
        routes: [
          { method: "GET", path: "/api/subscription", auth: true, desc: "Get subscription status, recording counts, limits" },
          { method: "POST", path: "/api/stripe/checkout", auth: true, desc: "Create a Stripe Checkout session" },
          { method: "GET", path: "/api/stripe/checkout-session/:id", auth: true, desc: "Verify a Stripe Checkout session" },
          { method: "POST", path: "/api/stripe/webhook", auth: false, desc: "Receive signed Stripe payment events" },
        ],
      },
      {
        group: "Branding",
        routes: [
          { method: "GET", path: "/api/branding", auth: false, desc: "Get current white-label branding configuration" },
          { method: "PUT", path: "/api/branding", auth: true, desc: "Update branding: appName, tagline, colors, logo, hero slides, content sections" },
        ],
      },
      {
        group: "Agent Dashboard",
        routes: [
          { method: "GET", path: "/api/admin/agents/runs", auth: true, desc: "List last 50 agent run records" },
          { method: "GET", path: "/api/admin/agents/summary", auth: true, desc: "Get last run summary per agent type" },
          { method: "POST", path: "/api/admin/agents/run", auth: true, desc: "Trigger all agents to run (async, returns immediately)" },
        ],
      },
    ];

    const methodColors: Record<string, string> = {
      GET: "#2d7a2d",
      POST: "#1a5ca8",
      PUT: "#8a5c1a",
      PATCH: "#8a5c1a",
      DELETE: "#a82d2d",
    };

    apiGroups.forEach((group) => {
      if (y > PAGE_HEIGHT - 140) {
        startPage(doc);
        drawPageHeader(doc, "11. Backend API Reference (cont.)", "Express/Node.js REST API", primaryColor);
        y = MARGIN + 58;
      }

      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 18, { fill: "#2a2a6a", stroke: "#2a2a6a", radius: 2 });
      doc.fontSize(9).font("Helvetica-Bold").fillColor(COLORS.white).text(group.group, MARGIN + 8, y + 5, { width: CONTENT_WIDTH - 16 });
      y += 22;

      group.routes.forEach((route) => {
        if (y > PAGE_HEIGHT - 80) {
          startPage(doc);
          drawPageHeader(doc, "11. Backend API Reference (cont.)", "Express/Node.js REST API", primaryColor);
          y = MARGIN + 58;
        }

        const rowH = 20;
        drawRect(doc, MARGIN, y, CONTENT_WIDTH, rowH, { fill: COLORS.sectionBg, stroke: COLORS.border });

        const methodColor = methodColors[route.method] || COLORS.dark;
        drawRect(doc, MARGIN + 4, y + 4, 38, 12, { fill: methodColor, stroke: methodColor, radius: 2 });
        doc.fontSize(6.5).font("Helvetica-Bold").fillColor(COLORS.white).text(route.method, MARGIN + 4, y + 7, { width: 38, align: "center" });

        doc.fontSize(7.5).font("Helvetica-Bold").fillColor(COLORS.dark).text(route.path, MARGIN + 48, y + 6, { width: 190 });

        if (route.auth) {
          drawRect(doc, MARGIN + 244, y + 5, 28, 10, { fill: "#e8e8f8", stroke: COLORS.border, radius: 3 });
          doc.fontSize(5.5).font("Helvetica").fillColor(COLORS.primary).text("AUTH", MARGIN + 244, y + 8, { width: 28, align: "center" });
        }

        doc.fontSize(7).font("Helvetica").fillColor(COLORS.mid).text(route.desc, MARGIN + 278, y + 6, { width: CONTENT_WIDTH - 282 });

        y += rowH + 2;
      });

      y += 8;
    });

    // Notes area at the end
    if (y > PAGE_HEIGHT - 120) {
      startPage(doc);
      drawPageHeader(doc, "API Reference Notes", "", primaryColor);
      y = MARGIN + 58;
    }

    drawNoteArea(doc, y, Math.min(150, PAGE_HEIGHT - y - MARGIN));

    doc.end();
  });
}

