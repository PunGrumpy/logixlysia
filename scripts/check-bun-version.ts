import { readFileSync } from 'node:fs'

export const bunVersionWarning = (
  packageManager: string | undefined,
  running: string
): string | undefined => {
  const pinned = /^bun@(?<version>[^+]+)/u.exec(packageManager ?? '')?.groups
    ?.version
  if (pinned === undefined || pinned === running) {
    return undefined
  }
  return `check-bun-version: running Bun ${running}, but CI runs ${pinned}, so a green run here can still fail there. To run the pinned one: bunx bun@${pinned} run check\n`
}

if (import.meta.main) {
  const manifest: unknown = JSON.parse(readFileSync('package.json', 'utf-8'))
  const packageManager =
    typeof manifest === 'object' &&
    manifest !== null &&
    'packageManager' in manifest &&
    typeof manifest.packageManager === 'string'
      ? manifest.packageManager
      : undefined
  const warning = bunVersionWarning(packageManager, Bun.version)
  if (warning) {
    process.stderr.write(warning)
  }
}
