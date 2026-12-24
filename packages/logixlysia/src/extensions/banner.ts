import { createRequire } from 'node:module'

// The path is a literal in the call, so that a bundler can inline the file.
const elysiaVersion = ((): string | undefined => {
  try {
    const require = createRequire(import.meta.url)
    return (require('elysia/package.json') as { version?: string }).version
  } catch {
    // Not there to read: the banner goes without a version.
  }
})()

const ownVersion = ((): string | undefined => {
  let require: NodeJS.Require | undefined
  for (const path of ['../package.json', '../../package.json']) {
    try {
      // A CommonJS bundle leaves import.meta.url undefined, so this throws there.
      require ??= createRequire(import.meta.url)
      const pkg = require(path) as { name?: string; version?: string }
      if (pkg.name === 'logixlysia') {
        return pkg.version
      }
    } catch {
      // Not at this depth; try the next one.
    }
  }
})()

export const renderBanner = (url: string | null): string => {
  const title = elysiaVersion ? `Elysia v${elysiaVersion}` : 'Elysia'
  const urlLine = url ? `🦊  ${url}` : ''
  const ownLine = ownVersion ? `     logixlysia v${ownVersion}` : ''
  const width = Math.max(title.length, urlLine.length, ownLine.length) + 4

  const center = (text: string): string =>
    `${' '.repeat(Math.floor((width - text.length) / 2))}${text}`
  const rows = ['', center(title), '']
  if (urlLine) {
    rows.push(`  ${urlLine}`)
  }
  if (ownLine) {
    rows.push(urlLine ? `  ${ownLine}` : center(ownLine.trim()))
  }
  rows.push('')

  const edge = '─'.repeat(width)
  return [
    `┌${edge}┐`,
    ...rows.map(row => `│${row.padEnd(width)}│`),
    `└${edge}┘`
  ].join('\n')
}
