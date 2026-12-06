export type SoundKind = 'move' | 'capture' | 'error' | 'success' | 'alternative';

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function knock(ac: AudioContext, at: number, freq: number, gain: number) {
  const len = Math.floor(ac.sampleRate * 0.08);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 1.2;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(at);
}

function tone(ac: AudioContext, at: number, freq: number, dur: number, type: OscillatorType, gain: number) {
  const osc = ac.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

export function playSound(kind: SoundKind) {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime;
  switch (kind) {
    case 'move':
      knock(ac, t, 1400, 1.6);
      break;
    case 'capture':
      knock(ac, t, 900, 2);
      knock(ac, t + 0.045, 1600, 1.2);
      break;
    case 'error':
      tone(ac, t, 220, 0.14, 'square', 0.05);
      tone(ac, t + 0.12, 165, 0.2, 'square', 0.05);
      break;
    case 'alternative':
      tone(ac, t, 440, 0.15, 'triangle', 0.08);
      break;
    case 'success':
      [523.25, 659.25, 783.99].forEach((f, i) => tone(ac, t + i * 0.08, f, 0.25, 'sine', 0.12));
      break;
  }
}
