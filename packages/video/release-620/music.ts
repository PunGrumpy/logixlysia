import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const RATE = 44_100
const SECONDS = 34.5
const BPM = 96
const BEAT = 60 / BPM
const BAR = BEAT * 4
const PEAK = 0.89
const BOUNDARIES = [4, 12, 18.5, 25.5, 30] as const
const BUILD_FROM = 25.5
const HIT_AT = 30
const GROOVE_FROM = 4
const TWO_PI = Math.PI * 2

const midi = (note: number) => 440 * 2 ** ((note - 69) / 12)

const CHORDS: readonly (readonly number[])[] = [
  [57, 64, 67, 71, 72],
  [53, 60, 64, 67, 69],
  [48, 55, 60, 64, 67],
  [55, 59, 62, 66, 69]
]
const ROOTS = [45, 41, 36, 43] as const

const length = Math.round(SECONDS * RATE)
const left = new Float32Array(length)
const right = new Float32Array(length)

let seed = 7
const noise = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
  return seed / 1_073_741_824 - 1
}

const chordAt = (t: number) => {
  const index = Math.floor(t / (BAR * 2)) % CHORDS.length
  return { notes: CHORDS[index] ?? [], root: ROOTS[index] ?? 45 }
}

const smooth = (x: number) => {
  const c = Math.min(1, Math.max(0, x))
  return c * c * (3 - 2 * c)
}

const padLevel = (t: number) => {
  const intro = smooth(t / 3)
  const outro = 1 - smooth((t - (SECONDS - 3)) / 3)
  return 0.07 * intro * outro
}

const addPad = () => {
  for (let i = 0; i < length; i += 1) {
    const t = i / RATE
    const { notes } = chordAt(t)
    const level = padLevel(t)
    let l = 0
    let r = 0
    for (const note of notes) {
      const f = midi(note)
      const drift = 1 + 0.0025 * Math.sin(TWO_PI * 0.13 * t + note)
      l += Math.sin(TWO_PI * f * t * drift) + 0.3 * Math.sin(TWO_PI * 2 * f * t)
      r +=
        Math.sin((TWO_PI * f * t) / drift) + 0.3 * Math.sin(TWO_PI * 2 * f * t)
    }
    left[i] += (l / notes.length) * level
    right[i] += (r / notes.length) * level
  }
}

const addVoice = (
  start: number,
  dur: number,
  render: (u: number, local: number) => number,
  pan = 0
) => {
  const from = Math.max(0, Math.round(start * RATE))
  const to = Math.min(length, Math.round((start + dur) * RATE))
  for (let i = from; i < to; i += 1) {
    const local = (i - from) / RATE
    const sample = render(local / dur, local)
    left[i] += sample * (1 - pan) * 0.5 * 2
    right[i] += sample * (1 + pan) * 0.5 * 2
  }
}

const pluck = (f: number, gain: number) => (_u: number, local: number) =>
  gain *
  Math.exp(-local * 6) *
  (Math.sin(TWO_PI * f * local) + 0.25 * Math.sin(TWO_PI * 3 * f * local))

const kick = (gain: number) => (_u: number, local: number) => {
  const f = 45 + 90 * Math.exp(-local * 30)
  return gain * Math.exp(-local * 9) * Math.sin(TWO_PI * f * local)
}

const hat = (gain: number) => (_u: number, local: number) =>
  gain * Math.exp(-local * 60) * noise()

const whoosh = (gain: number) => (u: number) =>
  gain * Math.sin(Math.PI * u) ** 2 * noise()

const buildLevel = (t: number) =>
  smooth((t - BUILD_FROM) / (HIT_AT - BUILD_FROM))

const addGroove = () => {
  const ARP = [0, 2, 1, 3, 2, 4, 1, 3] as const
  for (let t = GROOVE_FROM; t < HIT_AT; t += BEAT / 2) {
    const step = Math.round((t - GROOVE_FROM) / (BEAT / 2))
    const { notes } = chordAt(t)
    const note = (notes[ARP[step % ARP.length] ?? 0] ?? 60) + 12
    const pan = step % 2 === 0 ? -0.4 : 0.4
    addVoice(t, 0.6, pluck(midi(note), 0.035 + 0.02 * buildLevel(t)), pan)
  }
  for (let t = GROOVE_FROM; t < HIT_AT; t += BEAT) {
    const beat = Math.round((t - GROOVE_FROM) / BEAT)
    if (beat % 2 === 0) {
      addVoice(t, 0.5, kick(0.16 + 0.08 * buildLevel(t)))
    }
    const { root } = chordAt(t)
    addVoice(
      t,
      BEAT,
      (u, local) =>
        0.05 *
        Math.exp(-local * 3) *
        Math.sin(TWO_PI * midi(root - 12) * local) *
        (1 - u)
    )
  }
  for (let t = BUILD_FROM; t < HIT_AT; t += BEAT / 4) {
    addVoice(t, 0.08, hat(0.05 * buildLevel(t)), 0.2)
  }
}

const addHit = () => {
  addVoice(HIT_AT, 2.5, kick(0.35))
  const notes = CHORDS[0] ?? []
  for (const note of notes) {
    addVoice(HIT_AT, SECONDS - HIT_AT, (u, local) => {
      const f = midi(note)
      return (
        0.05 *
        Math.exp(-local * 0.9) *
        (1 - smooth((u - 0.7) / 0.3)) *
        (Math.sin(TWO_PI * f * local) + 0.4 * Math.sin(TWO_PI * 2 * f * local))
      )
    })
  }
}

const addTransitions = () => {
  for (const at of BOUNDARIES) {
    addVoice(at - 0.45, 0.6, whoosh(0.05))
  }
}

const lowpass = (data: Float32Array, cutoff: number) => {
  const a = 1 - Math.exp((-TWO_PI * cutoff) / RATE)
  let y = 0
  for (let i = 0; i < data.length; i += 1) {
    y += a * ((data[i] ?? 0) - y)
    data[i] = y
  }
}

const normalize = () => {
  let max = 0
  for (let i = 0; i < length; i += 1) {
    max = Math.max(max, Math.abs(left[i] ?? 0), Math.abs(right[i] ?? 0))
  }
  const scale = PEAK / max
  for (let i = 0; i < length; i += 1) {
    left[i] = Math.tanh((left[i] ?? 0) * scale * 1.1) / Math.tanh(1.1)
    right[i] = Math.tanh((right[i] ?? 0) * scale * 1.1) / Math.tanh(1.1)
  }
}

const toWav = () => {
  const bytes = length * 4
  const buffer = Buffer.alloc(44 + bytes)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + bytes, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(2, 22)
  buffer.writeUInt32LE(RATE, 24)
  buffer.writeUInt32LE(RATE * 4, 28)
  buffer.writeUInt16LE(4, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(bytes, 40)
  for (let i = 0; i < length; i += 1) {
    buffer.writeInt16LE(Math.round((left[i] ?? 0) * 32_767), 44 + i * 4)
    buffer.writeInt16LE(Math.round((right[i] ?? 0) * 32_767), 46 + i * 4)
  }
  return buffer
}

addPad()
addGroove()
addHit()
addTransitions()
lowpass(left, 7000)
lowpass(right, 7000)
normalize()

const out = path.join(import.meta.dir, '..', '..', '..', 'out')
mkdirSync(out, { recursive: true })
writeFileSync(path.join(out, 'release-620-music.wav'), toWav())
