import type { Express, Request, Response } from "express";

const PUBLIC_SITE_URL = "https://justhearmeout.app";

const sitemapEntries = ["/", "/pricing", "/auth", "/redeem"];

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapEntries.map((route) => `  <url><loc>${PUBLIC_SITE_URL}${route}</loc></url>`).join("\n")}
</urlset>
`;

const robotsTxt = `User-agent: *
Allow: /
Allow: /pricing
Allow: /auth
Allow: /redeem
Allow: /shared/recording/

Disallow: /api/
Disallow: /admin/
Disallow: /app/
Disallow: /record
Disallow: /spaces/

Sitemap: ${PUBLIC_SITE_URL}/sitemap.xml
`;

export function registerSeoRoutes(app: Express) {
  app.get("/robots.txt", (_req: Request, res: Response) => {
    res.type("text/plain").send(robotsTxt);
  });

  app.get("/sitemap.xml", (_req: Request, res: Response) => {
    res.type("application/xml").send(sitemapXml);
  });
}