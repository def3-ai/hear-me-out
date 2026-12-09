/** External services are replaced at the test bundle boundary, not in app code. */
export const sendWelcomeEmail = async () => {};
export const sendLegacyVoiceActivationDecision = async () => false;
export const sendLegacyVoiceContactInvite = async () => false;
export const sendPasswordResetEmail = async () => {};
export const sendGiftEmail = async () => {};
export const sendMemoirShareEmail = async () => {};
export const sendAccountDeletionScheduledEmail = async () => {};
export const sendAccountDeletionCancelledEmail = async () => {};
export const getCanonicalAppUrl = () => "http://127.0.0.1:5117";
export const runAllAgents = async () => {};
export const chatStorage = {};
export const validateMediaBuffer = (buffer: Buffer) => {
  if (!buffer.length) throw new Error("Empty media");
};
export const convertWebmToWav = async (buffer: Buffer) => buffer;
export const speechToTextWithSegments = async (buffer: Buffer) => {
  // Delay allows assertions of the processing state without relying on a timer in the test.
  await new Promise(resolve => setTimeout(resolve, 150));
  if (buffer.toString().includes("FAIL_TRANSCRIPTION")) throw new Error("Synthetic STT outage");
  return { text: "A family memory from our summer holiday.",
    segments: [{ id: 0, start: 0, end: 2, text: "A family memory from our summer holiday." }] };
};
export const speechToText = async (buffer: Buffer) => (await speechToTextWithSegments(buffer)).text;

const failedOnce = new Set<string>();
export default class OpenAI {
  chat = { completions: { create: async (options: any) => {
    const text = String(options.messages.at(-1).content);
    if (text.includes("RETRY_ONCE") && !failedOnce.has(text)) {
      failedOnce.add(text);
      throw new Error("Synthetic enrichment outage");
    }
    return { choices: [{ message: { content: JSON.stringify({
      title: "Summer family memories", summary: "A family remembers their holiday.",
      date: "2020-07-01", speakers: [], entities: { people: [], places: [], dates: [] },
    }) } }] };
  } } };
}
