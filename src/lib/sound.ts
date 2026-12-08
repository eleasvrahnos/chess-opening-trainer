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

/** A short low-passed noise burst: the soft contact of a piece on a wooden board. */
function knock(ac: AudioContext, at: number, cutoff: number, gain: number, dur = 0.05) {
  const len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  filter.Q.value = 0.7;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(at);
}

/** A quick, slightly falling sine that gives the knock a warm, woody body. */
function thud(ac: AudioContext, at: number, freq: number, gain: number, dur: number) {
  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, at);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.75, at + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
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
      thud(ac, t, 340, 0.3, 0.07);
      knock(ac, t, 1000, 0.7);
      break;
    case 'capture':
      thud(ac, t, 300, 0.32, 0.08);
      knock(ac, t, 1100, 0.85);
      thud(ac, t + 0.055, 260, 0.22, 0.08);
      knock(ac, t + 0.055, 800, 0.5);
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
