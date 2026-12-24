/** Short tones made on the spot. Browsers allow sound only after the person has used the page; until then they stay silent. */

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  context ??= new AudioContext();
  if (context.state === "suspended") void context.resume().catch(() => undefined);
  return context.state === "running" ? context : null;
}

function tone(at: AudioContext, frequency: number, from: number, seconds: number, volume: number): void {
  const oscillator = at.createOscillator();
  const gain = at.createGain();
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0, at.currentTime + from);
  gain.gain.linearRampToValueAtTime(volume, at.currentTime + from + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at.currentTime + from + seconds);
  oscillator.connect(gain).connect(at.destination);
  oscillator.start(at.currentTime + from);
  oscillator.stop(at.currentTime + from + seconds);
}

export function ping(): void {
  const at = audio();
  if (!at) return;
  tone(at, 660, 0, 0.18, 0.06);
  tone(at, 880, 0.09, 0.25, 0.06);
}

/** Rings until the returned function is called. */
export function ring(kind: "incoming" | "outgoing"): () => void {
  const once = () => {
    const at = audio();
    if (!at) return;
    if (kind === "incoming") for (const [index, frequency] of [523, 659, 784, 659].entries()) tone(at, frequency, index * 0.18, 0.3, 0.1);
    else tone(at, 440, 0, 1.1, 0.04);
  };
  once();
  const timer = setInterval(once, kind === "incoming" ? 2_200 : 3_500);
  return () => clearInterval(timer);
}
