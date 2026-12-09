import PDFDocument from "pdfkit";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  AlignmentType,
  BorderStyle,
  PageBreak,
} from "docx";
import type { Recording } from "@shared/schema";
import type { BrandConfig } from "@shared/brand-config";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 50;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

function formatDate(d: Date | string | null | undefined): string {
  if (!d) return "Unknown date";
  const date = new Date(d);
  return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

function getTranscript(recording: Recording): string {
  return recording.transcriptEdited ?? recording.transcriptOriginal ?? recording.transcription ?? "";
}

function getTitle(recording: Recording): string {
  if (recording.title && recording.title !== "Untitled Recording" && recording.title !== "Untitled Video") {
    return recording.title;
  }
  return recording.aiTitle || recording.title || "Untitled";
}

async function fetchLogoBuffer(logoUrl: string | null | undefined): Promise<Buffer | null> {
  if (!logoUrl) return null;
  try {
    const res = await fetch(logoUrl);
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
  } catch {
    return null;
  }
}


function makeDocxLogoParagraph(
  logoBuffer: Buffer | null,
  appName: string,
  primary: string,
  align: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT
): Paragraph {
  if (logoBuffer) {
    try {
      return new Paragraph({
        children: [
          new ImageRun({
            data: logoBuffer,
            transformation: { width: 120, height: 40 },
            type: "png",
          }),
        ],
        alignment: align,
        spacing: { after: 200 },
      });
    } catch {
    }
  }
  return new Paragraph({
    children: [new TextRun({ text: appName, bold: true, size: 24, color: primary })],
    alignment: align,
    spacing: { after: 200 },
  });
}

export function generateTxt(recording: Recording): string {
  const lines: string[] = [];
  lines.push(getTitle(recording));
  lines.push("=".repeat(getTitle(recording).length));
  lines.push("");
  lines.push(`Date: ${formatDate(recording.storyDate || recording.recordedAt)}`);
  lines.push(`Recorded: ${formatDate(recording.recordedAt)}`);
  lines.push("");
  if (recording.aiSummary) {
    lines.push("Summary");
    lines.push("-------");
    lines.push(recording.aiSummary);
    lines.push("");
  }
  const transcript = getTranscript(recording);
  if (transcript) {
    lines.push("Transcript");
    lines.push("----------");
    lines.push(transcript);
    lines.push("");
  }
  return lines.join("\n");
}

export function generateSrt(recording: Recording): string {
  const segments = recording.transcriptSegments as Array<{
    id: number;
    start: number;
    end: number;
    text: string;
  }> | null;

  if (!segments || segments.length === 0) {
    const transcript = getTranscript(recording);
    if (!transcript) return "";
    return `1\n00:00:00,000 --> 00:00:10,000\n${transcript}\n`;
  }

  function toSrtTime(secs: number): string {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = Math.floor(secs % 60);
    const ms = Math.round((secs % 1) * 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
  }

  return segments
    .map((seg, i) => `${i + 1}\n${toSrtTime(seg.start)} --> ${toSrtTime(seg.end)}\n${seg.text}\n`)
    .join("\n");
}

export async function generatePdf(
  recording: Recording,
  brand: BrandConfig
): Promise<Buffer> {
  const logoBuffer = await fetchLogoBuffer(brand.logoUrl);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const primary = brand.primaryColor || "#2196F3";

    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margins: { top: 0, left: 0, right: 0, bottom: 0 },
      autoFirstPage: false,
      info: {
        Title: getTitle(recording),
        Author: brand.appName,
      },
    });

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });

    doc.rect(0, 0, PAGE_WIDTH, 180).fill(primary);

    if (logoBuffer) {
      try {
        doc.image(logoBuffer, MARGIN, 28, { height: 36, fit: [120, 36] });
      } catch {}
    } else {
      doc.fontSize(11).font("Helvetica-Bold").fillColor("rgba(255,255,255,0.9)")
        .text(brand.appName, MARGIN, 30, { width: CONTENT_WIDTH });
    }

    doc.fontSize(22).font("Helvetica-Bold").fillColor("#ffffff")
      .text(getTitle(recording), MARGIN, 80, { width: CONTENT_WIDTH, align: "left" });
    doc.fontSize(10).font("Helvetica").fillColor("rgba(255,255,255,0.7)")
      .text(brand.appName, MARGIN, 148, { width: CONTENT_WIDTH });

    let y = 200;

    doc.fontSize(10).font("Helvetica").fillColor("#666666")
      .text(`Story date: ${formatDate(recording.storyDate || recording.recordedAt)}`, MARGIN, y);
    y += 16;
    doc.text(`Recorded: ${formatDate(recording.recordedAt)}`, MARGIN, y);
    y += 30;

    if (recording.aiSummary) {
      doc.rect(MARGIN, y, CONTENT_WIDTH, 1).fill("#e0e0e0");
      y += 12;
      doc.fontSize(11).font("Helvetica-Bold").fillColor(primary)
        .text("Summary", MARGIN, y);
      y += 18;
      doc.fontSize(10).font("Helvetica-Oblique").fillColor("#333333")
        .text(recording.aiSummary, MARGIN, y, { width: CONTENT_WIDTH, align: "left" });
      y = doc.y + 20;
    }

    const transcript = getTranscript(recording);
    if (transcript) {
      doc.rect(MARGIN, y, CONTENT_WIDTH, 1).fill("#e0e0e0");
      y += 12;
      doc.fontSize(11).font("Helvetica-Bold").fillColor(primary)
        .text("Transcript", MARGIN, y);
      y += 18;
      doc.fontSize(10).font("Helvetica").fillColor("#333333")
        .text(transcript, MARGIN, y, { width: CONTENT_WIDTH, align: "left" });
    }

    doc.end();
  });
}

export async function generateDocx(
  recording: Recording,
  brand: BrandConfig
): Promise<Buffer> {
  const logoBuffer = await fetchLogoBuffer(brand.logoUrl);
  const primary = (brand.primaryColor || "#2196F3").replace("#", "");
  const transcript = getTranscript(recording);
  const title = getTitle(recording);

  const children: Paragraph[] = [];

  children.push(
    makeDocxLogoParagraph(logoBuffer, brand.appName, primary, AlignmentType.LEFT),
    new Paragraph({
      children: [new TextRun({ text: title, bold: true, size: 36, color: primary })],
      spacing: { after: 200 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 2, color: primary } },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: "Story date: ", bold: true }),
        new TextRun({ text: formatDate(recording.storyDate || recording.recordedAt) }),
      ],
    }),
    new Paragraph({
      children: [
        new TextRun({ text: "Recorded: ", bold: true }),
        new TextRun({ text: formatDate(recording.recordedAt) }),
      ],
      spacing: { after: 300 },
    })
  );

  if (recording.aiSummary) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: "Summary", bold: true, size: 26, color: primary })],
        spacing: { before: 200, after: 100 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 1, color: "e0e0e0" } },
      }),
      new Paragraph({
        children: [new TextRun({ text: recording.aiSummary, italics: true })],
        spacing: { after: 300 },
      })
    );
  }

  if (transcript) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: "Transcript", bold: true, size: 26, color: primary })],
        spacing: { before: 200, after: 100 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 1, color: "e0e0e0" } },
      })
    );

    for (const line of transcript.split("\n")) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: line || " " })],
          spacing: { after: 80 },
        })
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children,
      },
    ],
  });

  return await Packer.toBuffer(doc);
}

export async function generateMemoirPdf(
  recordings: Recording[],
  brand: BrandConfig,
  options: { includeSummary: boolean; includeCover: boolean }
): Promise<Buffer> {
  const logoBuffer = await fetchLogoBuffer(brand.logoUrl);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const primary = brand.primaryColor || "#2196F3";
    const sorted = [...recordings].sort((a, b) => {
      const da = new Date(a.storyDate || a.recordedAt).getTime();
      const db = new Date(b.storyDate || b.recordedAt).getTime();
      return da - db;
    });

    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margins: { top: 0, left: 0, right: 0, bottom: 0 },
      autoFirstPage: false,
      info: {
        Title: `${brand.appName} — Memoir`,
        Author: brand.appName,
      },
    });

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    if (options.includeCover) {
      doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });
      doc.rect(0, 0, PAGE_WIDTH, PAGE_HEIGHT).fill(primary);

      const logoY = PAGE_HEIGHT / 2 - 120;
      if (logoBuffer) {
        try {
          doc.image(logoBuffer, PAGE_WIDTH / 2 - 60, logoY, { height: 48, fit: [120, 48] });
        } catch {}
      }

      doc.fontSize(36).font("Helvetica-Bold").fillColor("#ffffff")
        .text("Memoir", MARGIN, PAGE_HEIGHT / 2 - 60, { width: CONTENT_WIDTH, align: "center" });
      doc.fontSize(14).font("Helvetica").fillColor("rgba(255,255,255,0.8)")
        .text(brand.appName, MARGIN, PAGE_HEIGHT / 2, { width: CONTENT_WIDTH, align: "center" });
      doc.fontSize(11).fillColor("rgba(255,255,255,0.6)")
        .text(`${sorted.length} recording${sorted.length !== 1 ? "s" : ""}`, MARGIN, PAGE_HEIGHT / 2 + 30, {
          width: CONTENT_WIDTH,
          align: "center",
        });
      if (sorted.length > 0) {
        const first = formatDate(sorted[0].storyDate || sorted[0].recordedAt);
        const last = formatDate(sorted[sorted.length - 1].storyDate || sorted[sorted.length - 1].recordedAt);
        doc.fontSize(10).fillColor("rgba(255,255,255,0.5)")
          .text(first === last ? first : `${first} – ${last}`, MARGIN, PAGE_HEIGHT / 2 + 60, {
            width: CONTENT_WIDTH,
            align: "center",
          });
      }
    }

    for (const recording of sorted) {
      const title = getTitle(recording);
      const transcript = getTranscript(recording);

      doc.addPage({ size: [PAGE_WIDTH, PAGE_HEIGHT], margins: { top: 0, left: 0, right: 0, bottom: 0 } });

      doc.rect(0, 0, PAGE_WIDTH, 120).fill(primary);

      if (logoBuffer) {
        try {
          doc.image(logoBuffer, MARGIN, 12, { height: 24, fit: [80, 24] });
        } catch {}
      } else {
        doc.fontSize(8).font("Helvetica").fillColor("rgba(255,255,255,0.7)")
          .text(brand.appName, MARGIN, 16, { width: CONTENT_WIDTH / 2 });
      }

      doc.fontSize(16).font("Helvetica-Bold").fillColor("#ffffff")
        .text(title, MARGIN, 42, { width: CONTENT_WIDTH });
      doc.fontSize(9).font("Helvetica").fillColor("rgba(255,255,255,0.75)")
        .text(formatDate(recording.storyDate || recording.recordedAt), MARGIN, 90, { width: CONTENT_WIDTH });

      let y = 140;

      if (options.includeSummary && recording.aiSummary) {
        doc.rect(MARGIN, y, CONTENT_WIDTH, 1).fill("#e0e0e0");
        y += 12;
        doc.fontSize(10).font("Helvetica-Bold").fillColor(primary).text("Summary", MARGIN, y);
        y += 16;
        doc.fontSize(10).font("Helvetica-Oblique").fillColor("#333333")
          .text(recording.aiSummary, MARGIN, y, { width: CONTENT_WIDTH });
        y = doc.y + 20;
      }

      if (transcript) {
        doc.rect(MARGIN, y, CONTENT_WIDTH, 1).fill("#e0e0e0");
        y += 12;
        doc.fontSize(10).font("Helvetica-Bold").fillColor(primary).text("Transcript", MARGIN, y);
        y += 16;
        doc.fontSize(10).font("Helvetica").fillColor("#333333")
          .text(transcript, MARGIN, y, { width: CONTENT_WIDTH });
      }

      doc.rect(MARGIN, PAGE_HEIGHT - 30, CONTENT_WIDTH, 0.5).fill("#e0e0e0");
      doc.fontSize(8).font("Helvetica").fillColor("#aaaaaa")
        .text(brand.appName, MARGIN, PAGE_HEIGHT - 22, { width: CONTENT_WIDTH, align: "right" });
    }

    doc.end();
  });
}

export async function generateMemoirDocx(
  recordings: Recording[],
  brand: BrandConfig,
  options: { includeSummary: boolean; includeCover: boolean }
): Promise<Buffer> {
  const logoBuffer = await fetchLogoBuffer(brand.logoUrl);
  const primary = (brand.primaryColor || "#2196F3").replace("#", "");
  const sorted = [...recordings].sort((a, b) => {
    const da = new Date(a.storyDate || a.recordedAt).getTime();
    const db = new Date(b.storyDate || b.recordedAt).getTime();
    return da - db;
  });

  const children: Paragraph[] = [];

  if (options.includeCover) {
    const coverLogo = makeDocxLogoParagraph(logoBuffer, brand.appName, primary, AlignmentType.CENTER);
    children.push(
      new Paragraph({ children: [], spacing: { before: 1600 } }),
      coverLogo,
      new Paragraph({
        children: [new TextRun({ text: "Memoir", bold: true, size: 60, color: primary })],
        alignment: AlignmentType.CENTER,
        spacing: { after: 400 },
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: `${sorted.length} recording${sorted.length !== 1 ? "s" : ""}`,
            size: 22,
            color: "999999",
          }),
        ],
        alignment: AlignmentType.CENTER,
        spacing: { after: 3000 },
      }),
      new Paragraph({ children: [new PageBreak()] })
    );
  }

  for (let i = 0; i < sorted.length; i++) {
    const recording = sorted[i];
    const title = getTitle(recording);
    const transcript = getTranscript(recording);

    if (i > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    children.push(
      new Paragraph({
        children: [new TextRun({ text: brand.appName, size: 18, color: "999999" })],
        spacing: { after: 80 },
      }),
      new Paragraph({
        children: [new TextRun({ text: title, bold: true, size: 32, color: primary })],
        spacing: { after: 150 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 2, color: primary } },
      }),
      new Paragraph({
        children: [
          new TextRun({ text: "Date: ", bold: true }),
          new TextRun({ text: formatDate(recording.storyDate || recording.recordedAt) }),
        ],
        spacing: { after: 300 },
      })
    );

    if (options.includeSummary && recording.aiSummary) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: "Summary", bold: true, size: 24, color: primary })],
          spacing: { before: 200, after: 100 },
        }),
        new Paragraph({
          children: [new TextRun({ text: recording.aiSummary, italics: true })],
          spacing: { after: 300 },
        })
      );
    }

    if (transcript) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: "Transcript", bold: true, size: 24, color: primary })],
          spacing: { before: 200, after: 100 },
        })
      );
      for (const line of transcript.split("\n")) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: line || " " })],
            spacing: { after: 60 },
          })
        );
      }
    }
  }

  const doc = new Document({
    sections: [{ properties: {}, children }],
  });

  return await Packer.toBuffer(doc);
}
