export type SoundName = 'move' | 'capture' | 'castle' | 'check' | 'promote' | 'end';

let ctx: AudioContext | null = null;
let muted = false;

function getContext(): AudioContext | null {
  if (ctx === null) {
    const Ctor = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

// Browsers require a user gesture before audio can start.
export function unlockAudio(): void {
  getContext();
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
}

function tone(c: AudioContext, freq: number, start: number, duration: number, type: OscillatorType, volume: number): void {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const t = c.currentTime + start;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(gain).connect(c.destination);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

export function playSound(name: SoundName): void {
  if (muted) return;
  const c = getContext();
  if (c === null) return;
  switch (name) {
    case 'move':
      tone(c, 300, 0, 0.08, 'triangle', 0.3);
      break;
    case 'capture':
      tone(c, 180, 0, 0.12, 'square', 0.25);
      tone(c, 120, 0.02, 0.12, 'sawtooth', 0.2);
      break;
    case 'castle':
      tone(c, 300, 0, 0.08, 'triangle', 0.3);
      tone(c, 380, 0.1, 0.08, 'triangle', 0.3);
      break;
    case 'check':
      tone(c, 700, 0, 0.1, 'square', 0.2);
      tone(c, 700, 0.14, 0.1, 'square', 0.2);
      break;
    case 'promote':
      tone(c, 400, 0, 0.08, 'triangle', 0.3);
      tone(c, 500, 0.08, 0.08, 'triangle', 0.3);
      tone(c, 650, 0.16, 0.12, 'triangle', 0.3);
      break;
    case 'end':
      tone(c, 523, 0, 0.2, 'sine', 0.3);
      tone(c, 392, 0.2, 0.2, 'sine', 0.3);
      tone(c, 262, 0.4, 0.4, 'sine', 0.3);
      break;
  }
}
