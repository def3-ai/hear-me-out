import fs from "fs";
import path from "path";
import OpenAI from "openai";
import type { FindingSeverity } from "@shared/schema";

const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

export interface CodeQualityFinding {
  severity: FindingSeverity;
  category: string;
  title: string;
  detail: string;
  metric?: string;
}

const CRITICAL_FILES = [
  "server/routes.ts",
  "server/storage.ts",
  "shared/schema.ts",
  "server/index.ts",
  "client/src/pages/record.tsx",
  "client/src/pages/home.tsx",
  "client/src/hooks/use-auth.ts",
];

function toFindingSeverity(raw: string): FindingSeverity {
  if (raw === "critical" || raw === "warning" || raw === "info") return raw;
  return "info";
}

function readFileSafe(filePath: string): string | null {
  try {
    const fullPath = path.resolve(process.cwd(), filePath);
    if (!fs.existsSync(fullPath)) return null;
    const content = fs.readFileSync(fullPath, "utf-8");
    return content.slice(0, 6000);
  } catch {
    return null;
  }
}

export async function runCodeQualityAgent(): Promise<{ findings: CodeQualityFinding[]; summary: string }> {
  const findings: CodeQualityFinding[] = [];
  let criticalCount = 0;
  let warningCount = 0;
  let infoCount = 0;

  for (const filePath of CRITICAL_FILES) {
    const content = readFileSafe(filePath);
    if (!content) {
      findings.push({
        severity: "warning",
        category: "file_access",
        title: `File not found: ${filePath}`,
        detail: `Could not read ${filePath} for analysis`,
      });
      warningCount++;
      continue;
    }

    try {
      const response = await openai.chat.completions.create({
        model: "gpt-5-mini",
        messages: [
          {
            role: "system",
            content: `You are an expert code reviewer analyzing a Node.js/TypeScript full-stack application. Review the provided source file for:
1. Security vulnerabilities (SQL injection, XSS, auth bypass, exposed secrets)
2. Performance issues (N+1 queries, blocking operations, memory leaks)
3. Bugs and logic errors
4. Maintainability concerns (overly complex code, missing error handling)

Return ONLY a valid JSON object with this structure:
{
  "findings": [
    {
      "severity": "critical|warning|info",
      "category": "security|performance|bug|maintainability",
      "title": "Brief issue title (max 100 chars)",
      "detail": "Specific explanation with line references if possible (max 400 chars)"
    }
  ]
}

Return an empty findings array if the file looks clean. Focus on real issues only.`,
          },
          {
            role: "user",
            content: `File: ${filePath}\n\n\`\`\`typescript\n${content}\n\`\`\``,
          },
        ],
        response_format: { type: "json_object" },
        max_completion_tokens: 1024,
      });

      const raw = response.choices[0]?.message?.content || "{}";
      const parsed = JSON.parse(raw);
      const fileFindings: { severity: string; category: string; title: string; detail: string }[] = parsed.findings || [];

      for (const f of fileFindings) {
        const severity = toFindingSeverity(f.severity);
        findings.push({
          severity,
          category: f.category || "general",
          title: f.title || "Unknown finding",
          detail: `[${filePath}] ${f.detail || ""}`,
          metric: filePath,
        });
        if (severity === "critical") criticalCount++;
        else if (severity === "warning") warningCount++;
        else infoCount++;
      }

      if (fileFindings.length === 0) {
        infoCount++;
        findings.push({
          severity: "info",
          category: "general",
          title: `${filePath} — No issues found`,
          detail: "File reviewed and looks clean",
          metric: filePath,
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unknown error during analysis";
      findings.push({
        severity: "warning",
        category: "analysis_error",
        title: `Failed to analyze ${filePath}`,
        detail: message,
        metric: filePath,
      });
      warningCount++;
    }
  }

  const summary = `Analyzed ${CRITICAL_FILES.length} files: ${criticalCount} critical, ${warningCount} warnings, ${infoCount} info`;
  return { findings, summary };
}
