import assert from "node:assert/strict";
import test from "node:test";
import {
  canLegacyVoiceOwnerConfigure,
  canRequestLegacyVoiceActivation,
  estimateLegacyVoiceChargeCents,
  findVerbatimLegacyVoiceExcerpts,
  isDisallowedLegacyVoiceSpeechCommand,
  isLegacyVoiceCaptchaFresh,
  isLegacyVoiceRecordingEligible,
  makeLegacyVoiceConsentStatement,
  parseLegacyVoiceRateCents,
  sha256Text,
} from "../../server/legacy-voice-domain";
import { emitLegacyVoiceMeterEvent } from "../../server/legacy-voice-billing";
import { searchMemoryTranscripts } from "../../server/memory-search";
import { ElevenLabsLegacyVoiceProvider } from "../../server/legacy-voice-provider";
import { readFile } from "node:fs/promises";

test("consent is specific to the authenticated speaker and locked memorial profiles", () => {
  const statement = makeLegacyVoiceConsentStatement("Avery Rivera");
  assert.match(statement, /^I, Avery Rivera, agree/);
  assert.match(statement, /after I pass away/);
  assert.notEqual(sha256Text(statement), sha256Text(makeLegacyVoiceConsentStatement("Jordan Rivera")));
  assert.equal(canLegacyVoiceOwnerConfigure("speaker-1", "speaker-1", "setup"), true);
  assert.equal(canLegacyVoiceOwnerConfigure("speaker-1", "someone-else", "setup"), false);
  assert.equal(canLegacyVoiceOwnerConfigure("speaker-1", "speaker-1", "memorial"), false);
});

test("recording scope excludes guest audio and recordings owned or contributed by someone else", () => {
  const ownRecording = {
    ownerId: "speaker-1",
    spaceId: null,
    contributorId: null,
    guestSubmissionKey: null,
  };
  assert.equal(isLegacyVoiceRecordingEligible(ownRecording, "speaker-1"), true);
  assert.equal(isLegacyVoiceRecordingEligible(ownRecording, "speaker-2"), false);
  assert.equal(isLegacyVoiceRecordingEligible({
    ...ownRecording,
    spaceId: 8,
    contributorId: null,
  }, "speaker-1"), true);
  assert.equal(isLegacyVoiceRecordingEligible({
    ...ownRecording,
    guestSubmissionKey: "invite-scoped",
  }, "speaker-1"), false);
  assert.equal(isLegacyVoiceRecordingEligible({
    ...ownRecording,
    spaceId: 8,
    contributorId: "guest:submission",
  }, "speaker-1"), false);
});

test("activation requires a ready voice, ready profile, and claimed named contact", () => {
  assert.equal(canRequestLegacyVoiceActivation("ready", "ready", "claimed"), true);
  assert.equal(canRequestLegacyVoiceActivation("setup", "ready", "claimed"), false);
  assert.equal(canRequestLegacyVoiceActivation("ready", "training", "claimed"), false);
  assert.equal(canRequestLegacyVoiceActivation("ready", "ready", "invited"), false);
});

test("answers are exact transcript excerpts or a no-match, never newly composed text", () => {
  const memories = [{
    recordingId: 17,
    title: "Family trip",
    transcript: "We went to the coast in July. My favorite part was walking with the family at sunset. I remember the blue house.",
  }];
  const excerpts = findVerbatimLegacyVoiceExcerpts("What did you like about the coast?", memories);
  assert.ok(excerpts.length > 0);
  for (const item of excerpts) {
    assert.ok(memories[0].transcript.includes(item.excerpt));
  }
  assert.deepEqual(findVerbatimLegacyVoiceExcerpts("What was the recipe for lasagna?", memories), []);
});

test("Legacy Voice uses the same Ask My Memories keyword retrieval before excerpt approval", () => {
  const ranked = searchMemoryTranscripts("coast sunset", [
    { id: 1, title: "Family trip", transcription: "We went to the coast. We walked at sunset." },
    { id: 2, title: "Garden", transcription: "I planted tomatoes in the spring." },
  ]);
  assert.deepEqual(ranked.map(item => item.recording.id), [1]);
  assert.equal(ranked[0]?.score, 2);
});

test("arbitrary speech commands are blocked while ordinary memory questions are allowed", () => {
  assert.equal(isDisallowedLegacyVoiceSpeechCommand("Say this: I forgive you."), true);
  assert.equal(isDisallowedLegacyVoiceSpeechCommand("Read aloud the following paragraph"), true);
  assert.equal(isDisallowedLegacyVoiceSpeechCommand("What did you say about family?"), false);
});

test("generated replies have no download, share, read-aloud, or export routes", async () => {
  const routes = await readFile("server/legacy-voice-routes.ts", "utf8");
  const registered = [...routes.matchAll(/app\.(?:get|post|put|patch|delete)\("([^"]+)"/g)].map(match => match[1]);
  assert.ok(registered.includes("/api/legacy-voice/profiles/:profileId/conversation/ask"));
  assert.equal(registered.some(route => /download|export|read-aloud|\/share/.test(route)), false);
  const ui = await readFile("client/src/pages/legacy-voice-contact.tsx", "utf8");
  assert.match(ui, /controlsList="nodownload noplaybackrate"/);
  assert.match(ui, /URL\.revokeObjectURL/);
  assert.doesNotMatch(ui, /download\s*=/);
});

test("provider requires actual verification and recognizes model-specific readiness", async () => {
  let verified = false;
  let speechInput: any;
  const provider = new ElevenLabsLegacyVoiceProvider({
    apiKey: "synthetic-provider-test-key",
    fetcher: async (url, init) => {
      if (String(url).endsWith("/captcha")) return Response.json({ status: verified ? "ok" : "failed" });
      if (String(url).includes("/with-timestamps")) {
        speechInput = JSON.parse(String(init?.body));
        return Response.json({
          audio_base64: Buffer.from("synthetic voice").toString("base64"),
          alignment: { character_end_times_seconds: [0.5, 2.2] },
        });
      }
      return Response.json({ fine_tuning: { state: { eleven_multilingual_v2: "fine_tuned" } } });
    },
  });
  assert.equal(await provider.verifyCaptcha("test", Buffer.from("voice")), false);
  verified = true;
  assert.equal(await provider.verifyCaptcha("test", Buffer.from("voice")), true);
  assert.equal(await provider.getTrainingState("test"), "succeeded");
  assert.equal((await provider.synthesizeVerbatim("test", "My recorded words.")).durationSeconds, 3);
  assert.equal(speechInput.text, "My recorded words.");
  assert.equal(speechInput.apply_text_normalization, "off");
});

test("usage estimate and metered event charge actual generated seconds", async () => {
  assert.equal(estimateLegacyVoiceChargeCents(61, 30), 31);
  assert.equal(parseLegacyVoiceRateCents("30"), 30);
  assert.equal(parseLegacyVoiceRateCents("0"), null);
  assert.equal(isLegacyVoiceCaptchaFresh(new Date("2026-11-14T12:00:00Z"), new Date("2026-11-14T12:01:00Z")), true);

  let meterEvent: Record<string, unknown> | undefined;
  let requestOptions: Record<string, unknown> | undefined;
  const stripe = {
    billing: {
      meterEvents: {
        create: async (event: Record<string, unknown>, options: Record<string, unknown>) => {
          meterEvent = event;
          requestOptions = options;
          return { identifier: event.identifier };
        },
      },
    },
  };
  await emitLegacyVoiceMeterEvent(stripe as never, {
    customerId: "cus_test",
    durationSeconds: 43,
    identifier: "legacy-voice-test-event",
    timestamp: 1_795_200_000,
  });
  assert.equal(meterEvent?.event_name, "legacy_voice_generated_audio_seconds");
  assert.deepEqual(meterEvent?.payload, { stripe_customer_id: "cus_test", value: "43" });
  assert.deepEqual(requestOptions, { idempotencyKey: "legacy-voice-meter-legacy-voice-test-event" });
});
