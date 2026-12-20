import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { chromium } from 'playwright-core'
import { VO_CUES } from './cues'

const FPS = 30
const WIDTH = 1920
const HEIGHT = 1080
const PORT = 4620
const here = import.meta.dir
const repo = path.join(here, '..', '..', '..')
const site = path.join(repo, 'apps', 'docs', '.vercel', 'output', 'static')
const chrome = path.join(
  process.env.HOME ?? '',
  '.cache/ms-playwright/chromium-1255/chrome-linux-arm64/chrome'
)
const framesDir = path.join(repo, 'out', 'release-620-frames')
const music = path.join(repo, 'out', 'release-620-music.wav')
const voDir = path.join(repo, 'out', 'release-620-vo')
const output = path.join(repo, 'out', 'logixlysia-6.20.mp4')

const args = process.argv.slice(2)
const stillsAt = args
  .filter(a => a.startsWith('--still='))
  .flatMap(a => a.slice('--still='.length).split(','))
  .map(Number)
const stillsDir = args.find(a => a.startsWith('--out='))?.slice(6) ?? framesDir

if (!existsSync(path.join(site, 'index.html'))) {
  throw new Error('Build the docs first: bun run --filter docs build')
}

const server = Bun.serve({
  fetch: request => {
    const { pathname } = new URL(request.url)
    const file = path.join(
      site,
      pathname.endsWith('/') ? `${pathname}index.html` : pathname
    )
    return existsSync(file)
      ? new Response(Bun.file(file))
      : new Response('not found', { status: 404 })
  },
  port: PORT
})

const emojiDir =
  process.env.EMOJI_FONT_DIR ??
  '/snap/gnome-core26/41/usr/share/fonts/truetype/noto'
const fontsConf = path.join(repo, 'out', 'release-620-fonts.conf')
mkdirSync(path.dirname(fontsConf), { recursive: true })
writeFileSync(
  fontsConf,
  `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><dir>${emojiDir}</dir></fontconfig>`
)

const browser = await chromium.launch({
  args: ['--force-color-profile=srgb', '--font-render-hinting=none'],
  env: { ...process.env, FONTCONFIG_FILE: fontsConf },
  executablePath: chrome
})
const page = await browser.newPage({
  colorScheme: 'light',
  deviceScaleFactor: 1,
  reducedMotion: 'reduce',
  viewport: { height: HEIGHT, width: WIDTH }
})
await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' })
await page.addStyleTag({ content: '*{caret-color:transparent!important}' })
await page.addScriptTag({
  content: readFileSync(path.join(here, 'stage.js'), 'utf-8')
})
await page.evaluate(() => document.fonts.ready)
const duration = await page.evaluate(
  () => (window as unknown as { __duration: number }).__duration
)

const seek = (t: number) =>
  page.evaluate(async time => {
    await (window as unknown as { __seek: (s: number) => unknown }).__seek(time)
  }, t)

const snap = async (frame: number, dir: string) => {
  await seek(frame / FPS)
  await page.screenshot({
    path: path.join(dir, `${String(frame).padStart(5, '0')}.png`),
    type: 'png'
  })
}

const snapInOrder = async (
  frames: number[],
  dir: string,
  index = 0
): Promise<void> => {
  const frame = frames[index]
  if (frame === undefined) {
    return
  }
  await snap(frame, dir)
  await snapInOrder(frames, dir, index + 1)
}

if (stillsAt.length > 0) {
  mkdirSync(stillsDir, { recursive: true })
  await snapInOrder(stillsAt, stillsDir)
} else {
  rmSync(framesDir, { force: true, recursive: true })
  mkdirSync(framesDir, { recursive: true })
  const total = Math.round(duration * FPS)
  await snapInOrder(
    Array.from({ length: total }, (_, frame) => frame),
    framesDir
  )
}

await browser.close()
server.stop()

const audioGraph = () => {
  const voiced = VO_CUES.filter(cue =>
    existsSync(path.join(voDir, `${cue.id}.mp3`))
  )
  const inputs = voiced.flatMap(cue => [
    '-i',
    path.join(voDir, `${cue.id}.mp3`)
  ])
  if (voiced.length === 0) {
    return {
      filter: '[1:a]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]',
      inputs
    }
  }
  const delays = voiced
    .map((cue, i) => {
      const ms = Math.round(cue.at * 1000)
      return `[${i + 2}:a]adelay=${ms}|${ms}[v${i}]`
    })
    .join(';')
  const voices = voiced.map((_, i) => `[v${i}]`).join('')
  const filter = [
    delays,
    `${voices}amix=inputs=${voiced.length}:normalize=0,asplit[vo][key]`,
    '[1:a][key]sidechaincompress=threshold=0.02:ratio=8:attack=30:release=450[bed]',
    '[bed][vo]amix=inputs=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]'
  ].join(';')
  return { filter, inputs }
}

if (stillsAt.length === 0 && ffmpeg) {
  const { filter, inputs } = audioGraph()
  const result = spawnSync(
    ffmpeg,
    [
      '-y',
      '-v',
      'error',
      '-framerate',
      String(FPS),
      '-i',
      path.join(framesDir, '%05d.png'),
      '-i',
      music,
      ...inputs,
      '-filter_complex',
      filter,
      '-map',
      '0:v',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-preset',
      'slow',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      '-movflags',
      '+faststart',
      output
    ],
    { stdio: 'inherit' }
  )
  if (result.status !== 0) {
    throw new Error(`ffmpeg exited with ${result.status}`)
  }
}
