import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const LIMIT_KIB = 200
const ROTATED = 'app.log.2026-01-02-03-04-05-123-1000'

const script = `
import { archivesSettled, queueArchive } from ${JSON.stringify(path.resolve(import.meta.dir, '../../src/output/rotation-manager'))}
process.on('SIGXFSZ', () => {})
const [live, rotated] = process.argv.slice(2)
queueArchive(live, rotated, { compress: true }, error => console.log(String(error)))
await archivesSettled(live)
`

// Text gzip cannot shrink below the limit, the same bytes in every run.
const incompressible = (bytes: number): Buffer => {
  const parts: Buffer[] = []
  for (let index = 0; index * 32 < bytes; index += 1) {
    parts.push(createHash('sha256').update(`line-${index}`).digest())
  }
  return Buffer.concat(parts).subarray(0, bytes)
}

// RLIMIT_FSIZE ends a file as a full disk does: the write that reaches the
// limit is cut short, and only a further write fails. The archive passes the
// limit inside its last chunk, so there is no further write unless the sink
// makes one for the rest.
test('an archive whose last write is cut short does not replace the rotated file', async () => {
  const dir = await createTempDir()
  try {
    const content = incompressible(LIMIT_KIB * 1024 + 10)
    const rotated = path.join(dir, ROTATED)
    const child = path.join(dir, 'child.ts')
    await writeFile(rotated, content)
    await writeFile(child, script)

    const run = Bun.spawn(
      [
        'bash',
        '-c',
        `ulimit -f ${LIMIT_KIB}; exec "$@"`,
        'bash',
        process.execPath,
        child,
        path.join(dir, 'app.log'),
        rotated
      ],
      { stderr: 'pipe', stdout: 'pipe' }
    )
    const reported = await new Response(run.stdout).text()
    expect(await run.exited).toBe(0)

    const names = await readdir(dir)
    expect(names.filter(name => name.startsWith('app.log.'))).toEqual([ROTATED])
    const kept = await readFile(rotated)
    expect(kept.equals(content)).toBe(true)
    expect(reported).toContain('EFBIG')
  } finally {
    await removeTempDir(dir)
  }
})
