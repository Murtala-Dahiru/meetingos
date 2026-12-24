/**
 * Turning a recording into text needs a speech-to-text service. None is
 * connected, so the interface says exactly that instead of offering a button
 * that fails. Add an adapter here and set TRANSCRIPTION_PROVIDER to use one;
 * its text is stored as MeetingTranscript rows, which every reader already
 * understands.
 */
export interface TranscriptionProvider {
  transcribe(input: { file: ReadableStream<Uint8Array>; mimeType: string }): Promise<{ text: string }>;
}

const PROVIDERS: Record<string, TranscriptionProvider> = {};

export function transcriptionProvider(): TranscriptionProvider | null {
  return PROVIDERS[process.env.TRANSCRIPTION_PROVIDER ?? ""] ?? null;
}
