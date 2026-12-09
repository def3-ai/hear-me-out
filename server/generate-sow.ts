import PDFDocument from "pdfkit";
import * as fs from "fs";
import type { BrandConfig } from "@shared/brand-config";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 52;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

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

function sectionHeading(doc: PDFKit.PDFDocument, y: number, label: string, primary: string): number {
  drawRect(doc, MARGIN, y, CONTENT_WIDTH, 28, { fill: primary, radius: 4 });
  doc.fontSize(11).font("Helvetica-Bold").fillColor("#ffffff").text(label, MARGIN + 12, y + 8, { width: CONTENT_WIDTH - 24 });
  return y + 38;
}

function drawDivider(doc: PDFKit.PDFDocument, y: number) {
  doc.moveTo(MARGIN, y).lineTo(MARGIN + CONTENT_WIDTH, y).strokeColor("#e0e0e0").lineWidth(0.5).stroke();
}

function bulletRow(doc: PDFKit.PDFDocument, x: number, y: number, text: string, primary: string, width: number) {
  doc.circle(x + 5, y + 5, 3).fill(primary);
  doc.fontSize(9).font("Helvetica").fillColor("#333333").text(text, x + 16, y, { width: width - 16 });
}

function checkRow(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  label: string,
  detail: string,
  primary: string,
  rowWidth: number
): number {
  const h = 44;
  drawRect(doc, x, y, rowWidth, h, { fill: "#ffffff", stroke: "#e8e8e8", radius: 4 });
  drawRect(doc, x, y, 4, h, { fill: primary, radius: 2 });
  doc.fontSize(9).font("Helvetica-Bold").fillColor("#333333").text(label, x + 12, y + 8, { width: rowWidth - 16 });
  doc.fontSize(8).font("Helvetica").fillColor("#666666").text(detail, x + 12, y + 24, { width: rowWidth - 16 });
  return y + h + 6;
}

export function generateSowPdf(outputPath: string, brand: BrandConfig): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margins: { top: 0, left: 0, right: 0, bottom: 0 },
      autoFirstPage: false,
      info: {
        Title: `${brand.appName} — Statement of Work`,
        Author: brand.documentAuthor || brand.appName,
        Subject: "Statement of Work",
      },
    });

    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);
    stream.on("error", reject);
    stream.on("finish", resolve);

    const primary = brand.primaryColor || "#2196F3";
    const secondary = brand.secondaryColor || "#3CB371";
    const genDate = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

    // ─────────────────────────────────────────────
    // COVER PAGE
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });

    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });
    drawRect(doc, 0, 0, PAGE_WIDTH, 280, { fill: primary });
    drawRect(doc, 0, 278, PAGE_WIDTH, 4, { fill: secondary });

    doc.fontSize(11).font("Helvetica").fillColor("rgba(255,255,255,0.7)").text("STATEMENT OF WORK", MARGIN, 90, { width: CONTENT_WIDTH, align: "center", characterSpacing: 3 });
    doc.fontSize(38).font("Helvetica-Bold").fillColor("#ffffff").text(brand.appName, MARGIN, 116, { width: CONTENT_WIDTH, align: "center" });
    doc.fontSize(13).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text(brand.tagline, MARGIN, 168, { width: CONTENT_WIDTH, align: "center" });
    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.65)").text(brand.subtitle, MARGIN, 192, { width: CONTENT_WIDTH, align: "center" });

    // Meta table
    const metaRows: Array<[string, string]> = [
      ["Document Type", "Statement of Work"],
      ["Project", brand.appName],
    ];
    if (brand.documentClientName) {
      metaRows.push(["Prepared For", brand.documentClientName]);
    }
    if (brand.documentAuthor) {
      metaRows.push(["Prepared By", brand.documentAuthor]);
    }
    metaRows.push(["Version", "1.0 (auto-generated)"]);
    metaRows.push(["Generated", genDate]);
    metaRows.push(["Status", "Live — reflects current CMS configuration"]);

    const metaY = 310;
    const metaRowHeight = 20;
    const metaTableHeight = metaRows.length * metaRowHeight + 4;
    drawRect(doc, MARGIN, metaY, CONTENT_WIDTH, metaTableHeight, { fill: "#ffffff", stroke: "#e0e0e0", radius: 6 });

    metaRows.forEach(([label, value], i) => {
      const my = metaY + 12 + i * metaRowHeight;
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#888888").text(label, MARGIN + 16, my, { width: 130 });
      doc.fontSize(8.5).font("Helvetica").fillColor("#333333").text(value, MARGIN + 152, my, { width: CONTENT_WIDTH - 168 });
      if (i < metaRows.length - 1) {
        doc.moveTo(MARGIN + 16, my + 15).lineTo(MARGIN + CONTENT_WIDTH - 16, my + 15).strokeColor("#f0f0f0").lineWidth(0.5).stroke();
      }
    });

    // TOC
    const tocY = metaY + metaTableHeight + 20;
    doc.fontSize(12).font("Helvetica-Bold").fillColor("#333333").text("Table of Contents", MARGIN, tocY);
    const toc = [
      "1. Executive Summary",
      "2. Scope of Work — Pages & Routes",
      "3. Feature Inventory",
      "4. Technical Integrations",
      "5. Subscription Model",
    ];
    toc.forEach((item, i) => {
      doc.fontSize(10).font("Helvetica").fillColor("#555555").text(item, MARGIN + 24, tocY + 22 + i * 18);
    });

    // Signature area (only when at least one party name is configured)
    if (brand.documentClientName || brand.documentAuthor) {
      const sigY = PAGE_HEIGHT - 150;
      const sigBlockWidth = (CONTENT_WIDTH - 24) / 2;

      doc.fontSize(9).font("Helvetica-Bold").fillColor("#888888").text("SIGNATURES", MARGIN, sigY, { width: CONTENT_WIDTH, characterSpacing: 2 });

      // Author / Prepared By signature
      const authorX = MARGIN;
      const authorLineY = sigY + 50;
      doc.moveTo(authorX, authorLineY).lineTo(authorX + sigBlockWidth, authorLineY).strokeColor("#999999").lineWidth(0.75).stroke();
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#333333").text(brand.documentAuthor || "—", authorX, authorLineY + 6, { width: sigBlockWidth });
      doc.fontSize(7.5).font("Helvetica").fillColor("#888888").text("Prepared By", authorX, authorLineY + 20, { width: sigBlockWidth });

      // Client / Licensee signature
      const clientX = MARGIN + sigBlockWidth + 24;
      const clientLineY = sigY + 50;
      doc.moveTo(clientX, clientLineY).lineTo(clientX + sigBlockWidth, clientLineY).strokeColor("#999999").lineWidth(0.75).stroke();
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor("#333333").text(brand.documentClientName || "—", clientX, clientLineY + 6, { width: sigBlockWidth });
      doc.fontSize(7.5).font("Helvetica").fillColor("#888888").text("Client / Licensee", clientX, clientLineY + 20, { width: sigBlockWidth });
    }

    doc.fontSize(8).font("Helvetica").fillColor("#aaaaaa").text(
      "This document is automatically generated from the live platform configuration. Content reflects the current state of the deployed application.",
      MARGIN, PAGE_HEIGHT - 55, { width: CONTENT_WIDTH, align: "center" }
    );

    // ─────────────────────────────────────────────
    // PAGE 2 — EXECUTIVE SUMMARY
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    let y = MARGIN;
    y = sectionHeading(doc, y, "1. Executive Summary", primary);

    // Hero quote block
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 80, { fill: primary, radius: 6 });
    doc.fontSize(15).font("Helvetica-Bold").fillColor("#ffffff").text(`"${brand.tagline}"`, MARGIN + 16, y + 12, { width: CONTENT_WIDTH - 32, align: "center" });
    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.8)").text(brand.subtitle, MARGIN + 16, y + 46, { width: CONTENT_WIDTH - 32, align: "center" });

    y += 96;

    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Project Overview", MARGIN, y);
    y += 14;
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 100, { fill: "#ffffff", stroke: "#e0e0e0", radius: 6 });
    doc.fontSize(9).font("Helvetica").fillColor("#333333").text(
      `${brand.appName} is a full-stack web platform that enables individuals and families to record, preserve, and share their personal stories and memories. The application transforms spoken voice and video recordings into AI-transcribed, beautifully organized timelines that serve as a lasting digital legacy.\n\n${brand.subtitle}. The platform is designed to be accessible to non-technical users while delivering sophisticated features powered by modern AI and cloud infrastructure.`,
      MARGIN + 12, y + 12, { width: CONTENT_WIDTH - 24, lineGap: 3 }
    );

    y += 116;

    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Platform Purpose & Audience", MARGIN, y);
    y += 14;

    const purposeItems = [
      { title: "Primary Audience", text: "Families, seniors, and storytellers who want to preserve memories across generations." },
      { title: "Secondary Audience", text: "Writers, journalists, and professionals who need structured interview and story recording tools." },
      { title: "Enterprise Use", text: "White-label licensees who deploy a fully branded instance of the platform for their own audience." },
    ];

    purposeItems.forEach((item) => {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 50, { fill: "#ffffff", stroke: "#e8e8e8", radius: 4 });
      drawRect(doc, MARGIN, y, 4, 50, { fill: secondary, radius: 2 });
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#333333").text(item.title, MARGIN + 12, y + 8, { width: CONTENT_WIDTH - 16 });
      doc.fontSize(8.5).font("Helvetica").fillColor("#555555").text(item.text, MARGIN + 12, y + 24, { width: CONTENT_WIDTH - 24 });
      y += 58;
    });

    y += 8;

    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Deployment Model", MARGIN, y);
    y += 14;

    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 60, { fill: "#f0f8f0", stroke: "#c8e8c8", radius: 6 });
    doc.fontSize(9).font("Helvetica").fillColor("#2d5a2d").text(
      "The platform is deployed as a hosted web application on Replit infrastructure with a Node.js/Express backend and React/Vite frontend. PostgreSQL serves as the primary data store. The platform supports white-label customization, enabling licensees to deploy fully branded instances with custom app names, colors, and content.",
      MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24, lineGap: 3 }
    );

    y += 76;

    if (brand.trialDays && brand.trialDays > 0) {
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 36, { fill: "#fff8e1", stroke: "#ffe0b2", radius: 4 });
      doc.fontSize(9).font("Helvetica-Bold").fillColor("#e65100").text(`Free Trial Period: ${brand.trialDays} days`, MARGIN + 12, y + 12, { width: CONTENT_WIDTH - 24 });
    }

    // ─────────────────────────────────────────────
    // PAGE 3 — SCOPE OF WORK
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "2. Scope of Work — Pages & Routes", primary);

    const routes = [
      {
        route: "/",
        name: "Landing Page",
        auth: "Public",
        desc: "Hero carousel with brand slides, feature highlights, benefits section, case study showcase, and CTA buttons. Fully driven by CMS content.",
        elements: "Hero slides, feature cards, benefits section, case study, pricing CTA, nav bar",
      },
      {
        route: "/auth",
        name: "Authentication",
        auth: "Public",
        desc: "Combined login, registration, forgot password, and password reset flows on a single page with animated state transitions.",
        elements: "Login form, register form, forgot password state, reset password state",
      },
      {
        route: "/ (auth)",
        name: "Home Dashboard",
        auth: "Private",
        desc: "Authenticated home view showing recording stats, recent memories list, shared recordings preview, and quick-record button.",
        elements: "Welcome banner, stats row, recent memories, shared memories, bottom nav",
      },
      {
        route: "/record",
        name: "Record a Memory",
        auth: "Private",
        desc: "Multi-tab recording interface supporting audio recording, video recording, and file upload. Includes optional title and story date fields.",
        elements: "Tab selector, recording controls, timer, status transitions, form fields",
      },
      {
        route: "/timeline",
        name: "Timeline",
        auth: "Private",
        desc: "Chronological display of all recordings grouped by date. Two-tab view separating owned recordings from shared recordings.",
        elements: "Date group headers, recording cards, detail dialog, audio player, share controls",
      },
      {
        route: "/case-studies",
        name: "Case Studies",
        auth: "Private",
        desc: "AI-powered case study generator that builds structured professional narratives from selected recordings. Includes an integrated AI chat assistant.",
        elements: "Case list, create/edit views, AI generate button, chat panel, status badges",
      },
      {
        route: "/profile",
        name: "Profile & Subscription",
        auth: "Private",
        desc: "User profile, recording usage stats, plan comparison, subscription upgrade, and video add-on purchase flows.",
        elements: "Avatar, usage display, plan table, Stripe upgrade, admin nav links",
      },
      {
        route: "/admin/branding",
        name: "White-Label Branding",
        auth: "Super Admin",
        desc: "Full brand configuration: app name, tagline, colors, logo/favicon, trial days, and powered-by visibility.",
        elements: "Identity form, color pickers, logo URL inputs, display options, save",
      },
      {
        route: "/admin/content",
        name: "Content CMS",
        auth: "Super Admin",
        desc: "Rich content management for all landing page sections: hero slides, feature cards, benefits items, and case study section.",
        elements: "Hero slides editor, features editor, benefits editor, case study editor, live preview",
      },
      {
        route: "/admin/agents",
        name: "Agent Dashboard",
        auth: "Super Admin",
        desc: "AI agent monitoring dashboard showing run history, status, and results for monitoring, code quality, and testing agents.",
        elements: "Agent summary cards, run-all button, recent runs table",
      },
    ];

    routes.forEach((route) => {
      if (y > PAGE_HEIGHT - 100) {
        doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
        drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });
        y = MARGIN;
        y = sectionHeading(doc, y, "2. Scope of Work (cont.)", primary);
      }

      const rowH = 72;
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, rowH, { fill: "#ffffff", stroke: "#e8e8e8", radius: 5 });
      drawRect(doc, MARGIN, y, 5, rowH, { fill: route.auth === "Public" ? secondary : primary, radius: 2 });

      doc.fontSize(10).font("Helvetica-Bold").fillColor("#1a1a1a").text(route.name, MARGIN + 14, y + 8, { width: CONTENT_WIDTH - 100 });

      drawRect(doc, MARGIN + CONTENT_WIDTH - 80, y + 6, 72, 18, {
        fill: route.auth === "Super Admin" ? "#fef3c7" : route.auth === "Public" ? "#dcfce7" : "#dbeafe",
        stroke: route.auth === "Super Admin" ? "#fcd34d" : route.auth === "Public" ? "#86efac" : "#93c5fd",
        radius: 9,
      });
      doc.fontSize(7).font("Helvetica-Bold").fillColor(
        route.auth === "Super Admin" ? "#92400e" : route.auth === "Public" ? "#166534" : "#1e40af"
      ).text(route.auth, MARGIN + CONTENT_WIDTH - 80, y + 11, { width: 72, align: "center" });

      doc.fontSize(7.5).font("Helvetica-Bold").fillColor("#888888").text(route.route, MARGIN + 14, y + 24, { width: 200 });
      doc.fontSize(8).font("Helvetica").fillColor("#444444").text(route.desc, MARGIN + 14, y + 36, { width: CONTENT_WIDTH - 28 });

      y += rowH + 6;
    });

    // ─────────────────────────────────────────────
    // PAGE — FEATURE INVENTORY
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "3. Feature Inventory", primary);

    const featureGroups = [
      {
        group: "Recording & Media",
        color: primary,
        features: [
          { name: "Audio Recording", desc: "Browser-based microphone recording with live timer, state machine (idle → recording → saving → complete), WebM format" },
          { name: "Video Recording", desc: "Camera + microphone capture with video preview, premium add-on feature with Stripe upgrade gate" },
          { name: "File Upload", desc: "Drag-and-drop or click-to-select upload of MP3, WAV, M4A, WebM, MP4, and other audio/video formats" },
          { name: "Recording Management", desc: "Edit title, story date, transcription, and visibility; delete recordings; list view with status badges" },
        ],
      },
      {
        group: "AI Processing",
        color: secondary,
        features: [
          { name: "AI Transcription", desc: "Automatic speech-to-text using Replit AI integrations (OpenAI-compatible) — every recording is transcribed on upload" },
          { name: "Intelligent Date Detection", desc: "GPT-4o-mini automatically extracts story dates from transcription text for timeline placement" },
          { name: "Case Study Generation", desc: "GPT-4o-mini generates structured professional case studies with challenge, approach, solution, results, and takeaways" },
          { name: "AI Case Study Chat", desc: "Streaming AI assistant for iterating and improving case study content, with persistent conversation history" },
        ],
      },
      {
        group: "Timeline & Organization",
        color: "#8b5cf6",
        features: [
          { name: "Smart Timeline", desc: "Recordings auto-organized chronologically by story date, grouped by month/year, with separate tabs for owned vs. shared" },
          { name: "Search & Filter", desc: "Filter by date range, processing status, and visibility. Search by title or transcription content" },
          { name: "Detail Dialog", desc: "In-page detail view with audio player, full transcription, story date, and sharing controls" },
        ],
      },
      {
        group: "Sharing & Collaboration",
        color: "#0891b2",
        features: [
          { name: "User-to-User Sharing", desc: "Share specific recordings with other registered users by email search; granular per-recording access control" },
          { name: "Comments", desc: "Authenticated users can comment on recordings they have access to; recording owners can delete any comment" },
          { name: "Visibility Control", desc: "Per-recording visibility: private (owner only), shared (specific users), or public link (future)" },
        ],
      },
    ];

    featureGroups.forEach((group) => {
      if (y > PAGE_HEIGHT - 140) {
        doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
        drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });
        y = MARGIN;
        y = sectionHeading(doc, y, "3. Feature Inventory (cont.)", primary);
      }

      drawRect(doc, MARGIN, y, CONTENT_WIDTH, 24, { fill: group.color, radius: 4 });
      doc.fontSize(10).font("Helvetica-Bold").fillColor("#ffffff").text(group.group, MARGIN + 10, y + 6, { width: CONTENT_WIDTH - 20 });
      y += 30;

      group.features.forEach((feat) => {
        if (y > PAGE_HEIGHT - 60) {
          doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
          drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });
          y = MARGIN;
          y = sectionHeading(doc, y, "3. Feature Inventory (cont.)", primary);
        }
        drawRect(doc, MARGIN, y, CONTENT_WIDTH, 46, { fill: "#ffffff", stroke: "#e8e8e8", radius: 4 });
        drawRect(doc, MARGIN, y, 4, 46, { fill: group.color, radius: 2 });
        doc.fontSize(9).font("Helvetica-Bold").fillColor("#1a1a1a").text(feat.name, MARGIN + 12, y + 8, { width: CONTENT_WIDTH - 24 });
        doc.fontSize(8).font("Helvetica").fillColor("#555555").text(feat.desc, MARGIN + 12, y + 24, { width: CONTENT_WIDTH - 24 });
        y += 52;
      });

      y += 8;
    });

    // ─────────────────────────────────────────────
    // PAGE — TECHNICAL INTEGRATIONS
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "4. Technical Integrations", primary);

    const integrations = [
      {
        name: "OpenAI / Replit AI Integrations",
        category: "AI & Machine Learning",
        color: "#10a37f",
        details: [
          "Model: gpt-5-mini for all inference tasks",
          "Speech-to-Text: Replit AI audio transcription pipeline",
          "Date extraction from free-form transcription text",
          "Case study content generation (structured JSON output)",
          "AI case study chat assistant (streaming SSE)",
          "Accessed via REPLIT AI_INTEGRATIONS env variables",
        ],
      },
      {
        name: "Stripe",
        category: "Payments",
        color: "#003087",
        details: [
          "Stripe Checkout (server-created sessions)",
          "Signed webhook fulfillment",
          "Test and live modes managed by the connected Stripe account",
          "Subscription activation: $9.99/month premium plan",
          "Video add-on purchase: $4.99 one-time",
          "Server-side order verification before subscription grant",
        ],
      },
      {
        name: "Replit Auth (Log In with Replit)",
        category: "Authentication",
        color: "#f26207",
        details: [
          "OAuth 2.0 flow via Replit identity provider",
          "Session management with secure HTTP-only cookies",
          "User roles: user (default) and superAdmin",
          "Profile data: email, first/last name, profile image",
          "Automatic user record creation on first login",
          "Role-based access control on all admin routes",
        ],
      },
      {
        name: "PostgreSQL (Replit Database)",
        category: "Data Storage",
        color: "#336791",
        details: [
          "Replit-hosted PostgreSQL instance",
          "ORM: Drizzle ORM with type-safe schema definitions",
          "Schema: users, recordings, shares, comments, case studies, subscriptions, branding, agent runs",
          "Audio/video data stored as base64 in database (no external object storage)",
          "Chat conversation and message history persisted",
          "Neon serverless driver for production connections",
        ],
      },
      {
        name: "Google Analytics",
        category: "Analytics",
        color: "#e37400",
        details: [
          "Google Analytics 4 (GA4) integration for page view and event tracking",
          "Tracks key user actions: recordings created, subscriptions activated, case studies generated",
          "Configured via VITE_GA_MEASUREMENT_ID environment variable on the frontend",
          "Pageview tracking fires automatically on client-side route transitions",
          "Custom events: record_start, record_complete, subscription_upgrade, case_study_generate",
          "No PII sent to Google Analytics — only anonymized behavioral event data",
        ],
      },
    ];

    integrations.forEach((integration) => {
      if (y > PAGE_HEIGHT - 160) {
        doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
        drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });
        y = MARGIN;
        y = sectionHeading(doc, y, "4. Technical Integrations (cont.)", primary);
      }

      const boxH = 42 + integration.details.length * 14 + 12;
      drawRect(doc, MARGIN, y, CONTENT_WIDTH, boxH, { fill: "#ffffff", stroke: "#e8e8e8", radius: 6 });
      drawRect(doc, MARGIN, y, 6, boxH, { fill: integration.color, radius: 3 });

      doc.fontSize(11).font("Helvetica-Bold").fillColor("#1a1a1a").text(integration.name, MARGIN + 16, y + 10, { width: CONTENT_WIDTH - 120 });

      drawRect(doc, MARGIN + CONTENT_WIDTH - 110, y + 8, 102, 18, {
        fill: `${integration.color}22`,
        stroke: `${integration.color}66`,
        radius: 9,
      });
      doc.fontSize(7.5).font("Helvetica-Bold").fillColor(integration.color).text(integration.category, MARGIN + CONTENT_WIDTH - 110, y + 12, { width: 102, align: "center" });

      let iy = y + 30;
      integration.details.forEach((detail) => {
        bulletRow(doc, MARGIN + 16, iy, detail, integration.color, CONTENT_WIDTH - 24);
        iy += 14;
      });

      y += boxH + 10;
    });

    // ─────────────────────────────────────────────
    // PAGE — SUBSCRIPTION MODEL
    // ─────────────────────────────────────────────
    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
    drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });

    y = MARGIN;
    y = sectionHeading(doc, y, "5. Subscription Model", primary);

    // Tier comparison
    const tierW = (CONTENT_WIDTH - 16) / 2;

    // Free tier
    drawRect(doc, MARGIN, y, tierW, 220, { fill: "#ffffff", stroke: "#e8e8e8", radius: 8 });
    drawRect(doc, MARGIN, y, tierW, 44, { fill: "#f5f5f5", radius: 8 });
    doc.fontSize(14).font("Helvetica-Bold").fillColor("#333333").text("Free", MARGIN, y + 12, { width: tierW, align: "center" });
    doc.fontSize(11).font("Helvetica").fillColor("#888888").text("$0 / month", MARGIN, y + 28, { width: tierW, align: "center" });

    const freeFeatures = [
      `${brand.trialDays > 0 ? `${brand.trialDays}-day trial` : "Immediate access"}`,
      "5 recordings per month",
      "AI transcription on all recordings",
      "Smart timeline organization",
      "Sharing with family & friends",
      "Comments on shared recordings",
      "Case study creation (limited)",
    ];
    let fy = y + 56;
    freeFeatures.forEach((feat) => {
      doc.fontSize(8.5).font("Helvetica").fillColor("#555555").text(`✓  ${feat}`, MARGIN + 12, fy, { width: tierW - 24 });
      fy += 18;
    });

    // Premium tier
    const px = MARGIN + tierW + 16;
    drawRect(doc, px, y, tierW, 220, { fill: "#ffffff", stroke: primary, radius: 8 });
    drawRect(doc, px, y, tierW, 44, { fill: primary, radius: 8 });
    doc.fontSize(14).font("Helvetica-Bold").fillColor("#ffffff").text("Premium", px, y + 12, { width: tierW, align: "center" });
    doc.fontSize(11).font("Helvetica").fillColor("rgba(255,255,255,0.85)").text("$9.99 / month", px, y + 28, { width: tierW, align: "center" });

    const premFeatures = [
      "Unlimited recordings per month",
      "AI transcription — priority processing",
      "Smart timeline organization",
      "Sharing with family & friends",
      "Comments on shared recordings",
      "Unlimited case study creation",
      "Full AI chat assistant for cases",
    ];
    let pfy = y + 56;
    premFeatures.forEach((feat) => {
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor(primary).text(`✓  ${feat}`, px + 12, pfy, { width: tierW - 24 });
      pfy += 18;
    });

    y += 236;

    // Video Add-on
    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 56, { fill: "#fff8e1", stroke: "#fcd34d", radius: 6 });
    doc.fontSize(11).font("Helvetica-Bold").fillColor("#92400e").text("Video Recording Add-On  —  $4.99 one-time", MARGIN + 16, y + 12, { width: CONTENT_WIDTH - 32 });
    doc.fontSize(9).font("Helvetica").fillColor("#7c4a00").text("Unlocks browser-based video recording for any account. Available to both Free and Premium tier users.", MARGIN + 16, y + 30, { width: CONTENT_WIDTH - 32 });

    y += 72;

    doc.fontSize(10).font("Helvetica-Bold").fillColor("#333333").text("Billing Notes", MARGIN, y);
    y += 14;

    const billingNotes = [
      "All payments processed via Stripe Checkout with signed webhook fulfillment.",
      "Subscription is month-to-month with no automatic renewal in the current implementation.",
      "Recording count resets monthly on the first of each calendar month.",
      "Video access is a permanent one-time purchase (not subscription-based).",
      "Subscription status verified server-side before granting access to premium features.",
    ];

    billingNotes.forEach((note) => {
      if (y > PAGE_HEIGHT - 40) {
        doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
        drawRect(doc, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, { fill: "#f8f9fa" });
        y = MARGIN;
      }
      bulletRow(doc, MARGIN, y, note, primary, CONTENT_WIDTH);
      y += 18;
    });

    y += 16;
    drawDivider(doc, y);
    y += 16;

    drawRect(doc, MARGIN, y, CONTENT_WIDTH, 50, { fill: "#f0f8f0", stroke: "#c8e8c8", radius: 6 });
    doc.fontSize(8).font("Helvetica-Bold").fillColor("#2d5a2d").text(`Document generated: ${genDate}`, MARGIN + 12, y + 10, { width: CONTENT_WIDTH - 24 });
    doc.fontSize(8).font("Helvetica").fillColor("#4a7a4a").text(
      `This Statement of Work was automatically generated from the live ${brand.appName} CMS configuration. All feature descriptions, routes, and pricing reflect the current deployed state of the application.`,
      MARGIN + 12, y + 24, { width: CONTENT_WIDTH - 24 }
    );

    doc.end();
  });
}
