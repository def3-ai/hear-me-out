import PDFDocument from "pdfkit";
import * as fs from "fs";
import type { BrandConfig } from "@shared/brand-config";
import { hexToHsl } from "@shared/brand-config";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return { r, g, b };
}

function drawRect(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { fill?: string; stroke?: string; radius?: number } = {}
) {
  const { fill, stroke, radius = 0 } = opts;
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
}

function drawDivider(doc: PDFKit.PDFDocument, y: number, color = "#e0e0e0") {
  doc.moveTo(MARGIN, y).lineTo(MARGIN + CONTENT_WIDTH, y).strokeColor(color).lineWidth(0.5).stroke();
}

function sectionHeading(doc: PDFKit.PDFDocument, y: number, label: string, primaryColor: string): number {
  drawRect(doc, MARGIN, y, CONTENT_WIDTH, 28, { fill: primaryColor, radius: 4 });
  doc.fontSize(11).font("Helvetica-Bold").fillColor("#ffffff").text(label, MARGIN + 12, y + 8, { width: CONTENT_WIDTH - 24 });
  return y + 38;
}

export function generateBrandStandardsPdf(outputPath: string, brand: BrandConfig): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margins: { top: 0, left: 0, right: 0, bottom: 0 },
      autoFirstPage: false,
      info: {
        Title: `${brand.appName} — Brand Standards`,
        Author: brand.appName,
        Subject: "Brand standards and style guide",
      },
    });

    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);
    stream.on("error", reject);
    stream.on("finish", resolve);

    const primary = brand.primaryColor || "#2196F3";
    const secondary = brand.secondaryColor || "#3CB371";
    const primaryRgb = hexToRgb(primary);
    const secondaryRgb = hexToRgb(secondary);
    const primaryHsl = hexToHsl(primary);
    const secondaryHsl = hexToHsl(secondary);

    // ─────────────────────────────────────────────
    // COVER PAGE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });

    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });
    drawRect(doc, 0, 0, PAGE_WIDTH, 320, { fill: primary });
    drawRect(doc, 0, 318, PAGE_WIDTH, 4, { fill: secondary });

    doc.fontSize(42).font("Helvetica-Bold").fillColor("#ffffff").text(brand.appName, MARGIN, 100, { width: CONTENT_WIDTH, align: "center" });
    doc.fontSize(16).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text("Brand Standards", MARGIN, 158, { width: CONTENT_WIDTH, align: "center" });
    doc.fontSize(11).font("Helvetica").fillColor("rgba(255,255,255,0.7)").text(`${brand.tagline}`, MARGIN, 185, { width: CONTENT_WIDTH, align: "center" });

    doc.fontSize(10).font("Helvetica").fillColor("#888888").text(
      `Generated: ${new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}`,
      MARGIN, 350, { width: CONTENT_WIDTH, align: "center" }
    );

    const tocY = 390;
    doc.fontSize(12).font("Helvetica-Bold").fillColor("#333333").text("Contents", MARGIN, tocY);
    const toc = [
      "1. Color Palette",
      "2. Typography",
      "3. Logo & Favicon",
      "4. Voice & Tone",
      "5. Component Reference",
    ];
    toc.forEach((item, i) => {
      doc.fontSize(10).font("Helvetica").fillColor("#555555").text(item, MARGIN + 20, tocY + 22 + i * 18);
    });

    doc.fontSize(8).font("Helvetica").fillColor("#aaaaaa").text(
      "This document is auto-generated from the live CMS configuration and always reflects the current brand settings.",
      MARGIN, PAGE_HEIGHT - 50, { width: CONTENT_WIDTH, align: "center" }
    );

    // ─────────────────────────────────────────────
    // PAGE 2 — COLOR PALETTE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });

    let y = MARGIN;
    y = sectionHeading(doc, y, "1. Color Palette", primary);

    // Primary swatch
    const swatchH = 90;
    const swatchW = (CONTENT_WIDTH - 16) / 2;

    drawRect(doc, MARGIN, y, swatchW, swatchH, { fill: primary, radius: 6 });
    doc.fontSize(9).font("Helvetica-Bold").fillColor("#ffffff").text("Primary Color", MARGIN + 12, y + 12, { width: swatchW - 24 });
    doc.fontSize(14).font("Helvetica-Bold").fillColor("#ffffff").text(primary.toUpperCase(), MARGIN + 12, y + 30, { width: swatchW - 24 });
    doc.fontSize(8).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(`HSL: ${primaryHsl}`, MARGIN + 12, y + 52, { width: swatchW - 24 });
    doc.fontSize(8).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(`RGB: ${primaryRgb.r}, ${primaryRgb.g}, ${primaryRgb.b}`, MARGIN + 12, y + 65, { width: swatchW - 24 });

    // Secondary swatch
    const sx = MARGIN + swatchW + 16;
    drawRect(doc, sx, y, swatchW, swatchH, { fill: secondary, radius: 6 });
    doc.fontSize(9).font("Helvetica-Bold").fillColor("#ffffff").text("Secondary Color", sx + 12, y + 12, { width: swatchW - 24 });
    doc.fontSize(14).font("Helvetica-Bold").fillColor("#ffffff").text(secondary.toUpperCase(), sx + 12, y + 30, { width: swatchW - 24 });
    doc.fontSize(8).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(`HSL: ${secondaryHsl}`, sx + 12, y + 52, { width: swatchW - 24 });
    doc.fontSize(8).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(`RGB: ${secondaryRgb.r}, ${secondaryRgb.g}, ${secondaryRgb.b}`, sx + 12, y + 65, { width: swatchW - 24 });

    y += swatchH + 24;

    // Tints row
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Primary Tints", MARGIN, y);
    y += 18;
    const tints = [
      { label: "900", opacity: 1.0 },
      { label: "700", opacity: 0.75 },
      { label: "500", opacity: 0.55 },
      { label: "300", opacity: 0.35 },
      { label: "100", opacity: 0.15 },
    ];
    const tintW = (CONTENT_WIDTH - 4 * 8) / 5;
    tints.forEach((t, i) => {
      const tx = MARGIN + i * (tintW + 8);
      const blended = `rgba(${primaryRgb.r},${primaryRgb.g},${primaryRgb.b},${t.opacity})`;
      const hex = `#${Math.round(255 - (255 - primaryRgb.r) * t.opacity).toString(16).padStart(2, "0")}${Math.round(255 - (255 - primaryRgb.g) * t.opacity).toString(16).padStart(2, "0")}${Math.round(255 - (255 - primaryRgb.b) * t.opacity).toString(16).padStart(2, "0")}`;
      drawRect(doc, tx, y, tintW, 44, { fill: hex, radius: 4 });
      doc.fontSize(7).font("Helvetica").fillColor(t.opacity > 0.5 ? "#ffffff" : "#333333").text(t.label, tx, y + 28, { width: tintW, align: "center" });
    });

    y += 60;

    // Secondary tints
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Secondary Tints", MARGIN, y);
    y += 18;
    tints.forEach((t, i) => {
      const tx = MARGIN + i * (tintW + 8);
      const hex = `#${Math.round(255 - (255 - secondaryRgb.r) * t.opacity).toString(16).padStart(2, "0")}${Math.round(255 - (255 - secondaryRgb.g) * t.opacity).toString(16).padStart(2, "0")}${Math.round(255 - (255 - secondaryRgb.b) * t.opacity).toString(16).padStart(2, "0")}`;
      drawRect(doc, tx, y, tintW, 44, { fill: hex, radius: 4 });
      doc.fontSize(7).font("Helvetica").fillColor(t.opacity > 0.5 ? "#ffffff" : "#333333").text(t.label, tx, y + 28, { width: tintW, align: "center" });
    });

    y += 60;

    // Neutral palette
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Neutral Palette", MARGIN, y);
    y += 18;
    const neutrals = [
      { label: "Black", hex: "#1a1a1a" },
      { label: "Dark", hex: "#333333" },
      { label: "Mid", hex: "#666666" },
      { label: "Light", hex: "#999999" },
      { label: "Border", hex: "#dddddd" },
      { label: "Bg", hex: "#f5f5f5" },
    ];
    const nw = (CONTENT_WIDTH - 5 * 8) / 6;
    neutrals.forEach((n, i) => {
      const nx = MARGIN + i * (nw + 8);
      drawRect(doc, nx, y, nw, 44, { fill: n.hex, radius: 4 });
      doc.fontSize(6.5).font("Helvetica").fillColor(i < 2 ? "#ffffff" : "#333333").text(n.label, nx, y + 18, { width: nw, align: "center" });
      doc.fontSize(5.5).font("Helvetica").fillColor(i < 2 ? "#cccccc" : "#666666").text(n.hex.toUpperCase(), nx, y + 30, { width: nw, align: "center" });
    });

    y += 62;

    // Gradient
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Brand Gradient", MARGIN, y);
    y += 18;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 44, { fill: primary, radius: 6 });
    doc.fontSize(8).font("Helvetica").fillColor("#ffffff").text(`${secondary} → ${primary}`, MARGIN + 12, y + 16, { width: CONTENT_WIDTH - 24 });

    y += 60;
    drawDivider(doc, y);
    y += 12;
    doc.fontSize(8).font("Helvetica").fillColor("#888888").text(
      "Color values are derived from the live CMS configuration. All hex values shown are exact brand colors.",
      MARGIN, y, { width: CONTENT_WIDTH }
    );

    // ─────────────────────────────────────────────
    // PAGE 3 — TYPOGRAPHY
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "2. Typography", primary);

    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Primary Typeface: Helvetica / System Sans-Serif", MARGIN, y);
    y += 20;

    const typeRows = [
      { label: "H1 — Page Title", size: 32, weight: "Bold" },
      { label: "H2 — Section Title", size: 24, weight: "Bold" },
      { label: "H3 — Card Title", size: 18, weight: "Bold" },
      { label: "H4 — Sub-heading", size: 14, weight: "Bold" },
      { label: "Body — Default", size: 11, weight: "Regular" },
      { label: "Small — Caption", size: 9, weight: "Regular" },
      { label: "Micro — Label", size: 7.5, weight: "Regular" },
    ];

    typeRows.forEach((row) => {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 32 + row.size * 0.8, { fill: "#ffffff", stroke: "#e8e8e8", radius: 4 });
      doc.fontSize(7).font("Helvetica").fillColor("#aaaaaa").text(`${row.label}  |  ${row.size}pt  |  ${row.weight}`, MARGIN + 12, y + 6, { width: CONTENT_WIDTH - 24 });
      doc.fontSize(row.size).font(row.weight === "Bold" ? "Helvetica-Bold" : "Helvetica").fillColor("#1a1a1a").text(brand.appName, MARGIN + 12, y + 18, { width: CONTENT_WIDTH - 24 });
      y += 38 + row.size * 0.8;
      if (y > PAGE_HEIGHT - 80) {
        doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
        drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });
        y = MARGIN;
        y = sectionHeading(doc, y, "2. Typography (cont.)", primary);
      }
    });

    y += 12;
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Color Application on Text", MARGIN, y);
    y += 18;

    const textColorRows = [
      { text: "Primary action text and links", color: primary, label: "Primary" },
      { text: "Secondary highlights and accents", color: secondary, label: "Secondary" },
      { text: "Body text — default dark", color: "#1a1a1a", label: "Dark (#1a1a1a)" },
      { text: "Secondary body and descriptions", color: "#666666", label: "Mid (#666666)" },
      { text: "Placeholders and disabled", color: "#999999", label: "Light (#999999)" },
    ];

    textColorRows.forEach((row) => {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 28, { fill: "#ffffff", stroke: "#e8e8e8", radius: 3 });
      doc.fontSize(11).font("Helvetica").fillColor(row.color).text(row.text, MARGIN + 12, y + 8, { width: CONTENT_WIDTH / 2 });
      doc.fontSize(8).font("Helvetica").fillColor("#aaaaaa").text(row.label, MARGIN + CONTENT_WIDTH / 2 + 8, y + 10, { width: CONTENT_WIDTH / 2 - 20 });
      y += 34;
    });

    // ─────────────────────────────────────────────
    // PAGE 4 — LOGO & FAVICON
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "3. Logo & Favicon", primary);

    // Logo display area
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 100, { fill: "#ffffff", stroke: "#e0e0e0", radius: 6 });
    if (brand.logoUrl) {
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#333333").text("Logo URL:", MARGIN + 12, y + 12, { width: CONTENT_WIDTH - 24 });
      doc.fontSize(9).font("Helvetica").fillColor(primary).text(brand.logoUrl, MARGIN + 12, y + 28, { width: CONTENT_WIDTH - 24 });
    } else {
      doc.fontSize(28).font("Helvetica-Bold").fillColor(primary).text(brand.appName, MARGIN, y + 36, { width: CONTENT_WIDTH, align: "center" });
      doc.fontSize(8).font("Helvetica").fillColor("#aaaaaa").text("(No custom logo URL configured — text logo in use)", MARGIN, y + 78, { width: CONTENT_WIDTH, align: "center" });
    }

    y += 116;

    // Favicon
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 80, { fill: "#ffffff", stroke: "#e0e0e0", radius: 6 });
    doc.fontSize(9).font("Helvetica-Bold").fillColor("#333333").text("Favicon", MARGIN + 12, y + 12, { width: CONTENT_WIDTH - 24 });
    if (brand.faviconUrl) {
      doc.fontSize(9).font("Helvetica").fillColor(primary).text(brand.faviconUrl, MARGIN + 12, y + 28, { width: CONTENT_WIDTH - 24 });
    } else {
      doc.fontSize(9).font("Helvetica").fillColor("#aaaaaa").text("No custom favicon URL configured", MARGIN + 12, y + 28, { width: CONTENT_WIDTH - 24 });
    }

    y += 96;

    // Usage guidelines
    y = sectionHeading(doc, y, "Logo Usage Guidelines", primary);

    const guidelines = [
      "Always maintain clear space equal to the cap-height of the logo on all sides.",
      "Do not alter the logo colors outside of the brand palette.",
      "Minimum logo width: 80px digital / 1 inch print.",
      "Use the full-color version on white or light neutral backgrounds.",
      "Use the white reverse version on the primary or secondary color backgrounds.",
      "Do not rotate, distort, add effects, or recolor the logo.",
    ];

    guidelines.forEach((g, i) => {
      drawRect(doc, MARGIN, y, 22, 22, { fill: primary, radius: 11 });
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#ffffff").text(`${i + 1}`, MARGIN, y + 6, { width: 22, align: "center" });
      doc.fontSize(9).font("Helvetica").fillColor("#333333").text(g, MARGIN + 30, y + 6, { width: CONTENT_WIDTH - 30 });
      y += 30;
    });

    // ─────────────────────────────────────────────
    // PAGE 5 — VOICE & TONE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "4. Voice & Tone", primary);

    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 80, { fill: primary, radius: 6 });
    doc.fontSize(18).font("Helvetica-Bold").fillColor("#ffffff").text(`"${brand.tagline}"`, MARGIN + 20, y + 14, { width: CONTENT_WIDTH - 40, align: "center" });
    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.8)").text(brand.subtitle, MARGIN + 20, y + 48, { width: CONTENT_WIDTH - 40, align: "center" });

    y += 96;

    const toneAttributes = [
      {
        attribute: "Warm & Personal",
        description: "Speak as if you're talking to a trusted friend. Avoid corporate jargon. Use inclusive, welcoming language.",
        examples: `"Your story matters." / "Share your voice." / "Preserve your legacy."`,
      },
      {
        attribute: "Encouraging",
        description: "Motivate users to capture memories they might otherwise delay. Make recording feel easy and worthwhile.",
        examples: `"Just press record." / "Start your story today." / "Every memory counts."`,
      },
      {
        attribute: "Clear & Simple",
        description: "Users may not be tech-savvy. Explain features in plain language. Lead with benefits, not features.",
        examples: `"Your recording is ready." / "Share with family." / "AI does the rest."`,
      },
      {
        attribute: "Trustworthy",
        description: "Handle personal memories and family stories with care. Emphasize privacy, security, and permanence.",
        examples: `"Your stories are safe." / "Private by default." / "Download anytime."`,
      },
    ];

    toneAttributes.forEach((attr) => {
      if (y > PAGE_HEIGHT - 110) {
        doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
        drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });
        y = MARGIN;
        y = sectionHeading(doc, y, "4. Voice & Tone (cont.)", primary);
      }
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 100, { fill: "#ffffff", stroke: "#e8e8e8", radius: 6 });
      drawRect(doc, MARGIN, y, 6, 100, { fill: secondary, radius: 3 });
      doc.fontSize(11).font("Helvetica-Bold").fillColor("#333333").text(attr.attribute, MARGIN + 18, y + 12, { width: CONTENT_WIDTH - 30 });
      doc.fontSize(9).font("Helvetica").fillColor("#555555").text(attr.description, MARGIN + 18, y + 30, { width: CONTENT_WIDTH - 30 });
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor(primary).text("Examples: ", MARGIN + 18, y + 64, { continued: true });
      doc.fontSize(8.5).font("Helvetica").fillColor("#666666").text(attr.examples, { width: CONTENT_WIDTH - 80 });
      y += 112;
    });

    // Benefits-derived tone
    if (brand.benefitsContent) {
      if (y > PAGE_HEIGHT - 130) {
        doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
        drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });
        y = MARGIN;
      }
      y += 8;
      doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Key Brand Messages (from CMS)", MARGIN, y);
      y += 16;
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 32, { fill: "#f0f0f8", stroke: "#e0e0e8", radius: 4 });
      doc.fontSize(10).font("Helvetica").fillColor("#333333").text(brand.benefitsContent.heading, MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24 });
      y += 40;

      (brand.benefitsContent.items || []).slice(0, 4).forEach((item) => {
        drawRect(doc, MARGIN, y, CONTENT_WIDTH, 56, { fill: "#ffffff", stroke: "#e8e8e8", radius: 4 });
        doc.fontSize(9).font("Helvetica-Bold").fillColor(primary).text(item.title, MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24 });
        doc.fontSize(8.5).font("Helvetica").fillColor("#555555").text(item.description, MARGIN + 12, y + 26, { width: CONTENT_WIDTH - 24 });
        y += 64;
      });
    }

    // ─────────────────────────────────────────────
    // PAGE 6 — COMPONENT REFERENCE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#fafafa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "5. Component & Button Style Reference", primary);

    // Buttons
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Buttons", MARGIN, y);
    y += 16;

    const buttons = [
      { label: "Primary CTA", bg: primary, fg: "#ffffff", border: primary },
      { label: "Secondary CTA", bg: secondary, fg: "#ffffff", border: secondary },
      { label: "Outline / Ghost", bg: "#ffffff", fg: primary, border: primary },
      { label: "Destructive", bg: "#dc2626", fg: "#ffffff", border: "#dc2626" },
      { label: "Disabled", bg: "#e8e8e8", fg: "#999999", border: "#dddddd" },
    ];

    const btnW = 100;
    buttons.forEach((btn, i) => {
      const bx = MARGIN + i * (btnW + 10);
      drawRect(doc, bx, y, btnW, 28, { fill: btn.bg, stroke: btn.border, radius: 4 });
      doc.fontSize(8).font("Helvetica-Bold").fillColor(btn.fg).text(btn.label, bx, y + 9, { width: btnW, align: "center" });
    });
    y += 44;

    // Spacing
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Spacing Scale", MARGIN, y);
    y += 16;

    const spacings = [
      { name: "xs — 4px", size: 4 },
      { name: "sm — 8px", size: 8 },
      { name: "md — 16px", size: 16 },
      { name: "lg — 24px", size: 24 },
      { name: "xl — 32px", size: 32 },
      { name: "2xl — 48px", size: 48 },
    ];

    spacings.forEach((sp) => {
      drawRect(doc, MARGIN, y, sp.size * 2, 20, { fill: primary, radius: 2 });
      doc.fontSize(8).font("Helvetica").fillColor("#555555").text(sp.name, MARGIN + 105, y + 5, { width: 150 });
      y += 26;
    });

    y += 8;

    // Border radius
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Border Radius", MARGIN, y);
    y += 16;

    const radii = [
      { name: "None — 0px", r: 0 },
      { name: "sm — 4px", r: 4 },
      { name: "md — 8px", r: 8 },
      { name: "lg — 12px", r: 12 },
      { name: "Full — circle", r: 24 },
    ];
    const rw = 48;
    radii.forEach((rad, i) => {
      const rx = MARGIN + i * (rw + 16);
      drawRect(doc, rx, y, rw, rw, { fill: "#e8e8f8", stroke: primary, radius: rad.r });
      doc.fontSize(7).font("Helvetica").fillColor("#555555").text(rad.name, rx - 8, y + rw + 4, { width: rw + 16, align: "center" });
    });

    y += 80;

    // Cards
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Card Style", MARGIN, y);
    y += 16;

    drawRect(doc, MARGIN, y, CONTENT_WIDTH / 2 - 8, 90, { fill: "#ffffff", stroke: "#e8e8e8", radius: 8 });
    doc.fontSize(9).font("Helvetica-Bold").fillColor("#333333").text("Default Card", MARGIN + 12, y + 12, { width: 200 });
    doc.fontSize(8).font("Helvetica").fillColor("#888888").text("bg-white, border-border, rounded-lg\nShadow: shadow-sm", MARGIN + 12, y + 30, { width: CONTENT_WIDTH / 2 - 30 });

    const cx2 = MARGIN + CONTENT_WIDTH / 2 + 8;
    drawRect(doc, cx2, y, CONTENT_WIDTH / 2 - 8, 90, { fill: "#f5f5ff", stroke: primary, radius: 8 });
    doc.fontSize(9).font("Helvetica-Bold").fillColor(primary).text("Highlighted Card", cx2 + 12, y + 12, { width: 200 });
    doc.fontSize(8).font("Helvetica").fillColor("#555555").text("bg-primary/5, border-primary\nrounded-lg, ring-1 ring-primary", cx2 + 12, y + 30, { width: CONTENT_WIDTH / 2 - 30 });

    y += 106;

    // Status badges
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Status Badges", MARGIN, y);
    y += 16;

    const badges = [
      { label: "Success", bg: "#dcfce7", fg: "#166534" },
      { label: "Warning", bg: "#fef9c3", fg: "#854d0e" },
      { label: "Error", bg: "#fee2e2", fg: "#991b1b" },
      { label: "Info", bg: "#dbeafe", fg: "#1e40af" },
      { label: "Premium", bg: primary, fg: "#ffffff" },
    ];
    badges.forEach((b, i) => {
      const bx = MARGIN + i * 102;
      drawRect(doc, bx, y, 90, 22, { fill: b.bg, radius: 11 });
      doc.fontSize(8).font("Helvetica-Bold").fillColor(b.fg).text(b.label, bx, y + 6, { width: 90, align: "center" });
    });

    doc.end();
  });
}
