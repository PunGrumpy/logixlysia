import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Glob } from 'bun'

// The skill users install and the pages drifted from the package's exports,
// and nothing checked the links between pages. Every runtime export must be
// named in the skill and on a page, and every docs link and anchor must land.
// Exported types are out of scope: the declarations test keeps them compiling.
//
// Links are found in inline markdown form `[text](/docs/...)` and in `href`
// attributes of the home page and `pages/` components. Reference-style
// links, HTML or JSX links inside `.mdx`, relative links and heading ids
// pinned by hand are not read.

const DOCS_DIR = path.resolve(import.meta.dir, '..')
const REPO_DIR = path.resolve(DOCS_DIR, '../..')
const CONTENT_DIR = path.join(DOCS_DIR, 'content')
const SURFACE_SNAPSHOT =
  'packages/logixlysia/__tests__/api/__snapshots__/surface.test.ts.snap'
const SKILL = 'skills/logixlysia/SKILL.md'
const PACKAGE_NAME = 'logixlysia'
const README = 'packages/logixlysia/README.md'
const SITE_DOCS = 'https://logixlysia.vercel.app/docs/'
const DOCS_ROUTE = '/docs/'

// Exported for advanced assembly; api-reference.mdx says they may change
// between minor versions, so the skill does not teach them. A docs page
// must still name each one.
const NOT_IN_SKILL: Record<string, string> = {
  createPluginLogger:
    'building block of the plugin; may change between minor versions',
  createWsHandlerWrapper:
    'building block of the plugin; may change between minor versions',
  getOrCreateRequestId:
    'building block of the plugin; may change between minor versions',
  resolveRequestIdConfig:
    'building block of the plugin; may change between minor versions',
  resolveSampling:
    'building block of the plugin; may change between minor versions'
}

const SUBPATH_LINE = /^ {2}"(?<subpath>\.[^"]*)": \[$/u
const NAME_LINE = /^ {4}"(?<name>[^"]+)",$/u
const IDENTIFIER_CHAR = /[A-Za-z0-9_$]/u
const FENCE = /^ {0,3}(?<marker>`{3,}|~{3,})(?<rest>.*)$/u
const LINE_BREAK = /\r?\n/u
const HEADING = /^#{1,6}\s+(?<text>.*)$/u
const MARKUP = /[`*~]/gu
const NOT_SLUG_CHAR = /[^\p{L}\p{M}\p{N}\s_-]/gu
const TRAILING_DASHES = /-+$/u
const SLUG_SPACE = /\s/gu
const MARKDOWN_LINK = /\]\((?<target>[^)\s]+)(?:\s+"[^"]*")?\)/gu
const ASTRO_HREF = /href(?:=|:\s*)(?<quote>["'])(?<target>[^"']*)\k<quote>/gu
const MARKDOWN_FILE = /\.mdx?$/u
const TRAILING_SLASH = /\/$/u
const QUERY = /\?[^#]*/u

const readRepoFile = (relative: string): Promise<string> =>
  readFile(path.join(REPO_DIR, relative), 'utf-8')

const scan = async (pattern: string, cwd: string): Promise<string[]> => {
  const files = await Array.fromAsync(new Glob(pattern).scan({ cwd }))
  return files.toSorted()
}

const problems: string[] = []

// --- Exports -------------------------------------------------------------

const parseSurface = (snapshot: string): Map<string, string[]> => {
  const surface = new Map<string, string[]>()
  let names: string[] | undefined
  for (const line of snapshot.split(LINE_BREAK)) {
    const subpath = SUBPATH_LINE.exec(line)?.groups?.subpath
    if (subpath) {
      names = []
      surface.set(subpath, names)
      continue
    }
    const name = NAME_LINE.exec(line)?.groups?.name
    if (name && names) {
      names.push(name)
    }
  }
  return surface
}

const moduleOf = (subpath: string): string =>
  subpath === '.' ? PACKAGE_NAME : `${PACKAGE_NAME}/${subpath.slice(2)}`

const appears = (text: string, name: string): boolean => {
  let from = text.indexOf(name)
  while (from !== -1) {
    const before = text.charAt(from - 1)
    const after = text.charAt(from + name.length)
    if (!(IDENTIFIER_CHAR.test(before) || IDENTIFIER_CHAR.test(after))) {
      return true
    }
    from = text.indexOf(name, from + 1)
  }
  return false
}

const surface = parseSurface(await readRepoFile(SURFACE_SNAPSHOT))
const skill = await readRepoFile(SKILL)
const pageFiles = await scan('**/*.mdx', CONTENT_DIR)
const pageTexts = await Promise.all(
  pageFiles.map(file => readFile(path.join(CONTENT_DIR, file), 'utf-8'))
)

// A name exported from several subpaths is reported under the first one.
const moduleByName = new Map<string, string>()
for (const [subpath, names] of surface) {
  for (const name of names) {
    if (name !== 'default' && !moduleByName.has(name)) {
      moduleByName.set(name, moduleOf(subpath))
    }
  }
}

let missing = 0
for (const [name, module] of moduleByName) {
  if (!(name in NOT_IN_SKILL || appears(skill, name))) {
    problems.push(
      `${SKILL} does not name ${name} (${module}): add it to the "Exports by subpath" table`
    )
    missing += 1
  }
  if (!pageTexts.some(text => appears(text, name))) {
    problems.push(
      `no page under apps/docs/content names ${name} (${module}): document it on a page`
    )
    missing += 1
  }
}
for (const subpath of surface.keys()) {
  if (subpath !== '.' && !appears(skill, moduleOf(subpath))) {
    problems.push(`${SKILL} does not name the subpath ${moduleOf(subpath)}`)
    missing += 1
  }
}
for (const name of Object.keys(NOT_IN_SKILL)) {
  if (!moduleByName.has(name)) {
    problems.push(`NOT_IN_SKILL lists ${name}, which is no longer exported`)
    missing += 1
  }
}

// --- Links ---------------------------------------------------------------

interface Link {
  file: string
  line: number
  target: string
}

interface Fence {
  marker: string
  rest: string
}

const fenceOf = (line: string): Fence | undefined => {
  const groups = FENCE.exec(line)?.groups
  return groups && { marker: groups.marker ?? '', rest: groups.rest ?? '' }
}

// A fence closes on the same character, repeated at least as many times,
// with nothing after it. A fence line with an info string is content.
const closes = (fence: Fence, open: string): boolean =>
  fence.marker.startsWith(open.charAt(0)) &&
  fence.marker.length >= open.length &&
  fence.rest.trim() === ''

const linesOutsideFences = (text: string): [number, string][] => {
  const kept: [number, string][] = []
  let open: string | undefined
  for (const [index, line] of text.split(LINE_BREAK).entries()) {
    const fence = fenceOf(line)
    if (open === undefined) {
      if (fence === undefined) {
        kept.push([index + 1, line])
      } else {
        open = fence.marker
      }
    } else if (fence !== undefined && closes(fence, open)) {
      open = undefined
    }
  }
  return kept
}

const slug = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replaceAll(MARKUP, '')
    .replaceAll(NOT_SLUG_CHAR, '')
    .replaceAll(SLUG_SPACE, '-')
    .replace(TRAILING_DASHES, '')

// Blume slugs headings with github-slugger and drops trailing dashes. The
// rule above matches it for plain text and code spans, not for a heading
// that holds a tag. A repeated heading gets -1, -2 and so on, skipping any
// id an earlier heading already took.
const headingIds = (page: string): Set<string> => {
  const ids = new Set<string>()
  const repeats = new Map<string, number>()
  for (const [, line] of linesOutsideFences(page)) {
    const text = HEADING.exec(line)?.groups?.text
    if (text !== undefined) {
      const base = slug(text)
      let id = base
      let repeat = repeats.get(base) ?? 0
      while (ids.has(id)) {
        repeat += 1
        id = `${base}-${repeat}`
      }
      repeats.set(base, repeat)
      ids.add(id)
    }
  }
  return ids
}

const markdownLinks = (file: string, text: string): Link[] =>
  linesOutsideFences(text).flatMap(([line, content]) =>
    [...content.matchAll(MARKDOWN_LINK)].flatMap(match => {
      const target = match.groups?.target ?? ''
      const isDocs =
        target.startsWith(DOCS_ROUTE) || target.startsWith(SITE_DOCS)
      const isSamePage = target.startsWith('#') && file.endsWith('.mdx')
      return isDocs || isSamePage ? [{ file, line, target }] : []
    })
  )

const astroLinks = (file: string, text: string): Link[] =>
  text.split(LINE_BREAK).flatMap((content, index) =>
    [...content.matchAll(ASTRO_HREF)].flatMap(match => {
      const target = match.groups?.target ?? ''
      return target.startsWith(DOCS_ROUTE) || target.startsWith(SITE_DOCS)
        ? [{ file, line: index + 1, target }]
        : []
    })
  )

const linkFiles = [
  ...pageFiles.map(file => path.join('apps/docs/content', file)),
  README,
  SKILL,
  ...(await scan('apps/docs/components/home/*.astro', REPO_DIR)),
  ...(await scan('apps/docs/pages/*.astro', REPO_DIR))
]
const linkTexts = await Promise.all(linkFiles.map(readRepoFile))
const links = linkFiles.flatMap((file, index) => {
  const text = linkTexts[index] ?? ''
  return MARKDOWN_FILE.test(file)
    ? markdownLinks(file, text)
    : astroLinks(file, text)
})

const pagePath = (file: string): string =>
  path
    .relative(CONTENT_DIR, path.join(REPO_DIR, file))
    .replace(MARKDOWN_FILE, '')

const idsByPage = new Map<string, Set<string>>(
  pageFiles.map((file, index) => [
    file.replace(MARKDOWN_FILE, ''),
    headingIds(pageTexts[index] ?? '')
  ])
)

// Returns the content page a link points at, its own page for a bare anchor.
const resolvePage = (link: Link): string => {
  if (link.target.startsWith('#')) {
    return pagePath(link.file)
  }
  const route = link.target.startsWith(SITE_DOCS)
    ? link.target.slice(SITE_DOCS.length)
    : link.target.slice(DOCS_ROUTE.length)
  return (route.replace(QUERY, '').split('#')[0] ?? '').replace(
    TRAILING_SLASH,
    ''
  )
}

let broken = 0
for (const link of links) {
  const ids = idsByPage.get(resolvePage(link))
  const hash = link.target.indexOf('#')
  const anchor = hash === -1 ? '' : link.target.slice(hash + 1)
  const where = `${link.file}:${link.line}`
  if (!ids) {
    problems.push(`${where} no page: ${link.target}`)
    broken += 1
  } else if (anchor && !ids.has(anchor)) {
    problems.push(`${where} no anchor: ${link.target}`)
    broken += 1
  }
}

if (moduleByName.size === 0) {
  problems.push(
    `${SURFACE_SNAPSHOT} lists no exports: the snapshot format changed`
  )
}

for (const problem of problems) {
  console.log(problem)
}
console.log(`links: checked ${links.length}, broken ${broken}`)
console.log(
  `exports: checked ${moduleByName.size} names in ${surface.size} subpaths, ${missing} missing`
)
process.exit(problems.length > 0 ? 1 : 0)
