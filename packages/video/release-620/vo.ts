import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { VO_CUES } from './cues'

const VOICE = process.env.VO_VOICE_ID ?? 'JBFqnCBsd6RMkjVDRZzb'
const MODEL = process.env.VO_MODEL_ID ?? 'eleven_v4'
const KEY_FILE = process.env.ELEVENLABS_KEY_FILE

if (!KEY_FILE) {
  throw new Error('Set ELEVENLABS_KEY_FILE to a file that holds the API key')
}
const key = readFileSync(KEY_FILE, 'utf-8').trim()
const outDir = path.join(
  import.meta.dir,
  '..',
  '..',
  '..',
  'out',
  'release-620-vo'
)
mkdirSync(outDir, { recursive: true })

const speak = async (index: number) => {
  const cue = VO_CUES[index]
  if (!cue) {
    throw new Error(`No cue at ${index}`)
  }
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${VOICE}?output_format=mp3_44100_128`,
    {
      body: JSON.stringify({
        model_id: MODEL,
        next_text: VO_CUES[index + 1]?.text,
        previous_text: VO_CUES[index - 1]?.text,
        text: cue.text
      }),
      headers: { 'Content-Type': 'application/json', 'xi-api-key': key },
      method: 'POST'
    }
  )
  if (!response.ok) {
    throw new Error(
      `ElevenLabs ${response.status} for ${cue.id}: ${await response.text()}`
    )
  }
  const audio = Buffer.from(await response.arrayBuffer())
  writeFileSync(path.join(outDir, `${cue.id}.mp3`), audio)
}

await Promise.all(VO_CUES.map((_, index) => speak(index)))
