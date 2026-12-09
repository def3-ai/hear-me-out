import type { Express, Request, Response } from "express";
import { openai } from "./client";

export function registerImageRoutes(app: Express): void {
  app.post("/api/generate-image", async (req: Request, res: Response) => {
    try {
      const { prompt, size = "1024x1024" } = req.body;

      if (!prompt) {
        return res.status(400).json({ error: "Prompt is required" });
      }

      const validSizes = ["1024x1024", "1024x1792", "1792x1024"];
      const safeSize = validSizes.includes(size) ? size : "1024x1024";

      const response = await openai.images.generate({
        model: "dall-e-3",
        prompt,
        n: 1,
        size: safeSize as "1024x1024" | "1024x1792" | "1792x1024",
      });

      const imageData = response.data?.[0];
      if (!imageData) {
        return res.status(502).json({ error: "Image provider returned no image data" });
      }
      res.json({
        url: imageData.url,
        b64_json: imageData.b64_json,
      });
    } catch (error) {
      console.error("Error generating image:", error);
      res.status(500).json({ error: "Failed to generate image" });
    }
  });
}

