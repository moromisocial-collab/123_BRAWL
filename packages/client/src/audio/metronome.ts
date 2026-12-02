/**
 * 拍の音（仮）。8拍子のテンポを耳で確かめるための、簡単な電子音。
 * 本番の BGM と効果音は段階7で作る。素材は使わず、その場で音を合成する。
 */

/** 拍の役目。count は 1・2・3 の何番目か。action は動く拍の何拍目か */
export type BeatSound =
  | { kind: "watch" }
  | { kind: "think" }
  | { kind: "count"; index: number }
  | { kind: "lock" }
  | { kind: "action"; index: number };

/** 音の高さと長さ（仮） */
const TONE = {
  volume: 0.22,
  watchHz: 150,
  thinkHz: 220,
  countHz: [523, 659, 784],
  lockHz: 98,
  actionHz: 196,
};

let context: AudioContext | null = null;
let muted = false;

/** ブラウザは、利用者が操作するまで音を出せない。最初のクリックやキー入力で呼ぶ */
export function unlockAudio(): void {
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") void context.resume();
  } catch {
    context = null;
  }
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
}

function tone(
  ctx: AudioContext,
  options: { hz: number; endHz?: number; ms: number; type: OscillatorType; gain: number },
): void {
  const now = ctx.currentTime;
  const seconds = options.ms / 1000;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = options.type;
  oscillator.frequency.setValueAtTime(options.hz, now);
  if (options.endHz) {
    oscillator.frequency.exponentialRampToValueAtTime(options.endHz, now + seconds);
  }
  gain.gain.setValueAtTime(options.gain * TONE.volume, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(now);
  oscillator.stop(now + seconds);
}

/** その拍の音を鳴らす */
export function playBeat(sound: BeatSound): void {
  const ctx = context;
  if (!ctx || muted || ctx.state !== "running") return;
  switch (sound.kind) {
    case "watch":
      tone(ctx, { hz: TONE.watchHz, endHz: 60, ms: 90, type: "sine", gain: 0.7 });
      break;
    case "think":
      tone(ctx, { hz: TONE.thinkHz, endHz: 80, ms: 90, type: "sine", gain: 0.9 });
      break;
    case "count": {
      const hz = TONE.countHz[Math.min(sound.index, TONE.countHz.length - 1)] ?? 523;
      tone(ctx, { hz, ms: 140, type: "square", gain: 0.55 });
      tone(ctx, { hz: TONE.thinkHz, endHz: 80, ms: 90, type: "sine", gain: 0.9 });
      break;
    }
    case "lock":
      tone(ctx, { hz: TONE.lockHz, endHz: 40, ms: 320, type: "triangle", gain: 1.6 });
      tone(ctx, { hz: 1046, ms: 200, type: "square", gain: 0.45 });
      break;
    case "action":
      // 動く小節の頭だけ、少し強く打つ
      tone(ctx, {
        hz: TONE.actionHz,
        endHz: 70,
        ms: 150,
        type: "triangle",
        gain: sound.index === 0 ? 1.4 : 1.0,
      });
      break;
  }
}
