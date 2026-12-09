export type LegacyVoiceSample = {
  bytes: Buffer;
  fileName: string;
  contentType: string;
};

export type LegacyVoiceSpeech = {
  bytes: Buffer;
  contentType: "audio/mpeg";
  durationSeconds: number;
};

export interface LegacyVoiceProvider {
  createProfessionalVoice(name: string, language: string): Promise<string>;
  addSamples(voiceId: string, samples: LegacyVoiceSample[]): Promise<void>;
  getCaptcha(voiceId: string): Promise<{ dataUrl: string; contentType: string }>;
  verifyCaptcha(voiceId: string, audio: Buffer): Promise<boolean>;
  startTraining(voiceId: string): Promise<void>;
  getTrainingState(voiceId: string): Promise<string>;
  synthesizeVerbatim(voiceId: string, text: string): Promise<LegacyVoiceSpeech>;
  deleteVoice(voiceId: string): Promise<void>;
}

export class LegacyVoiceProviderUnavailableError extends Error {
  constructor(message = "Legacy Voice provider is not configured") {
    super(message);
    this.name = "LegacyVoiceProviderUnavailableError";
  }
}

export class ElevenLabsLegacyVoiceProvider implements LegacyVoiceProvider {
  private readonly apiKey: string | undefined;
  private readonly fetcher: typeof fetch;
  private readonly baseUrl: string;

  constructor(options: { apiKey?: string; fetcher?: typeof fetch; baseUrl?: string } = {}) {
    this.apiKey = options.apiKey ?? process.env.ELEVENLABS_API_KEY;
    this.fetcher = options.fetcher ?? fetch;
    this.baseUrl = options.baseUrl ?? "https://api.elevenlabs.io/v1";
  }

  private requireKey(): string {
    if (!this.apiKey?.trim()) throw new LegacyVoiceProviderUnavailableError();
    return this.apiKey.trim();
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("xi-api-key", this.requireKey());
    const response = await this.fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      // Do not include upstream response text; it may contain user data.
      throw new Error(`Voice provider request failed with status ${response.status}`);
    }
    return response;
  }

  async createProfessionalVoice(name: string, language: string): Promise<string> {
    const response = await this.request("/voices/pvc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: name.slice(0, 100), language }),
    });
    const data = await response.json() as { voice_id?: unknown };
    if (typeof data.voice_id !== "string" || data.voice_id.length > 255) {
      throw new Error("Voice provider returned an invalid voice identifier");
    }
    return data.voice_id;
  }

  async addSamples(voiceId: string, samples: LegacyVoiceSample[]): Promise<void> {
    if (samples.length === 0) throw new Error("At least one approved voice sample is required");
    const form = new FormData();
    for (const sample of samples) {
      form.append(
        "files",
        new Blob([sample.bytes as unknown as BlobPart], { type: sample.contentType }),
        sample.fileName,
      );
    }
    form.append("remove_background_noise", "false");
    await this.request(`/voices/pvc/${encodeURIComponent(voiceId)}/samples`, {
      method: "POST",
      body: form,
    });
  }

  async getCaptcha(voiceId: string): Promise<{ dataUrl: string; contentType: string }> {
    const response = await this.request(`/voices/pvc/${encodeURIComponent(voiceId)}/captcha`);
    const contentType = response.headers.get("content-type")?.split(";")[0].trim() || "image/png";
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > 2 * 1024 * 1024) {
      throw new Error("Voice provider returned an invalid verification challenge");
    }

    if (contentType.startsWith("image/")) {
      return { dataUrl: `data:${contentType};base64,${bytes.toString("base64")}`, contentType };
    }
    if (contentType === "application/json") {
      const data = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
      const encoded = [data.captcha_image, data.image, data.captcha].find(
        (value): value is string => typeof value === "string",
      );
      if (encoded && /^[A-Za-z0-9+/=_-]+$/.test(encoded)) {
        const image = Buffer.from(encoded, "base64");
        if (image.length > 0 && image.length <= 2 * 1024 * 1024) {
          return { dataUrl: `data:image/png;base64,${image.toString("base64")}`, contentType: "image/png" };
        }
      }
    }
    throw new Error("Voice provider returned an unsupported verification challenge");
  }

  async verifyCaptcha(voiceId: string, audio: Buffer): Promise<boolean> {
    if (audio.length === 0 || audio.length > 20 * 1024 * 1024) {
      throw new Error("Verification recording is empty or too large");
    }
    const form = new FormData();
    form.append("recording", new Blob([audio as unknown as BlobPart], { type: "audio/wav" }), "verification.wav");
    const response = await this.request(`/voices/pvc/${encodeURIComponent(voiceId)}/captcha`, {
      method: "POST",
      body: form,
    });
    const data = await response.json() as { status?: unknown };
    return data.status === "ok";
  }

  async startTraining(voiceId: string): Promise<void> {
    await this.request(`/voices/pvc/${encodeURIComponent(voiceId)}/train`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model_id: "eleven_multilingual_v2" }),
    });
  }

  async getTrainingState(voiceId: string): Promise<string> {
    const response = await this.request(`/voices/${encodeURIComponent(voiceId)}`);
    const data = await response.json() as {
      fine_tuning?: { state?: unknown };
    };
    const states = data.fine_tuning?.state;
    if (states && typeof states === "object" && !Array.isArray(states)) {
      const state = (states as Record<string, unknown>).eleven_multilingual_v2;
      if (state === "fine_tuned") return "succeeded";
      return typeof state === "string" ? state : "unknown";
    }
    return "unknown";
  }

  async synthesizeVerbatim(voiceId: string, text: string): Promise<LegacyVoiceSpeech> {
    if (!text.trim() || text.length > 4_000) throw new Error("Speech text is invalid");
    const response = await this.request(
      `/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text,
          model_id: "eleven_multilingual_v2",
          apply_text_normalization: "off",
        }),
      },
    );
    const data = await response.json() as {
      audio_base64?: unknown;
      alignment?: { character_end_times_seconds?: unknown[] };
      normalized_alignment?: { character_end_times_seconds?: unknown[] };
    };
    if (typeof data.audio_base64 !== "string" || !/^[A-Za-z0-9+/=_-]+$/.test(data.audio_base64)) {
      throw new Error("Voice provider did not return playable audio");
    }
    const endTimes = [
      ...(data.alignment?.character_end_times_seconds ?? []),
      ...(data.normalized_alignment?.character_end_times_seconds ?? []),
    ].filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
    const durationSeconds = Math.ceil(Math.max(...endTimes, 0));
    const bytes = Buffer.from(data.audio_base64, "base64");
    if (!durationSeconds || bytes.length === 0 || bytes.length > 20 * 1024 * 1024) {
      throw new Error("Voice provider returned audio without billable duration metadata");
    }
    return { bytes, contentType: "audio/mpeg", durationSeconds };
  }

  async deleteVoice(voiceId: string): Promise<void> {
    try {
      await this.request(`/voices/${encodeURIComponent(voiceId)}`, { method: "DELETE" });
    } catch (error) {
      if (error instanceof Error && /status 404/.test(error.message)) return;
      throw error;
    }
  }
}
