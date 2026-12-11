import path from 'node:path'

// How check-exports-and-links.ts reads docs pages: the ids their headings
// get, the docs links in a file, and the two navigation sources. Nothing
// here touches the disk, so the rules can be tested on their own.

export interface Link {
  file: string
  line: number
  target: string
}

/** One navigation source: its name in messages and its pages in order. */
export interface Nav {
  name: string
  pages: readonly string[]
}

interface NavGroup {
  pages?: (string | NavGroup)[]
}

/** The part of Mintlify's docs.json that orders pages. */
export interface MintlifyConfig {
  navigation?: { groups?: NavGroup[] }
}

const CONTENT = 'apps/docs/content'
const SITE_DOCS = 'https://logixlysia.vercel.app/docs/'
const DOCS_ROUTE = '/docs/'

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

// --- Headings and links --------------------------------------------------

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
export const headingIds = (page: string): Set<string> => {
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

const isDocsTarget = (target: string): boolean =>
  target.startsWith(DOCS_ROUTE) || target.startsWith(SITE_DOCS)

const markdownLinks = (file: string, text: string): Link[] =>
  linesOutsideFences(text).flatMap(([line, content]) =>
    [...content.matchAll(MARKDOWN_LINK)].flatMap(match => {
      const target = match.groups?.target ?? ''
      const isSamePage = target.startsWith('#') && file.endsWith('.mdx')
      return isDocsTarget(target) || isSamePage ? [{ file, line, target }] : []
    })
  )

const astroLinks = (file: string, text: string): Link[] =>
  text.split(LINE_BREAK).flatMap((content, index) =>
    [...content.matchAll(ASTRO_HREF)].flatMap(match => {
      const target = match.groups?.target ?? ''
      return isDocsTarget(target) ? [{ file, line: index + 1, target }] : []
    })
  )

/**
 * The docs links in a repo file: inline markdown links in `.md` and `.mdx`,
 * `href` attributes anywhere else. A bare `#anchor` counts only in a page.
 */
export const findLinks = (file: string, text: string): Link[] =>
  MARKDOWN_FILE.test(file) ? markdownLinks(file, text) : astroLinks(file, text)

/** A content page's path under apps/docs/content, without its extension. */
export const pagePath = (file: string): string =>
  path.relative(CONTENT, file).replace(MARKDOWN_FILE, '')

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

/** One line per link whose page or anchor does not exist. */
export const linkProblems = (
  links: readonly Link[],
  idsByPage: ReadonlyMap<string, ReadonlySet<string>>
): string[] =>
  links.flatMap(link => {
    const ids = idsByPage.get(resolvePage(link))
    const hash = link.target.indexOf('#')
    const anchor = hash === -1 ? '' : link.target.slice(hash + 1)
    const where = `${link.file}:${link.line}`
    if (!ids) {
      return [`${where} no page: ${link.target}`]
    }
    if (anchor && !ids.has(anchor)) {
      return [`${where} no anchor: ${link.target}`]
    }
    return []
  })

// --- Navigation ----------------------------------------------------------

const flattenGroups = (entries: readonly (string | NavGroup)[]): string[] =>
  entries.flatMap(entry =>
    typeof entry === 'string' ? [entry] : flattenGroups(entry.pages ?? [])
  )

/** Mintlify's pages in sidebar order, nested groups included. */
export const mintlifyPages = (config: MintlifyConfig): string[] =>
  flattenGroups(config.navigation?.groups ?? [])

/**
 * Blume's pages in sidebar order, from each folder's meta.ts `pages` keyed by
 * folder ('' for the content root). An entry naming a folder with its own
 * meta.ts stands for that folder's pages.
 */
export const blumePages = (
  pagesByFolder: ReadonlyMap<string, readonly string[]>,
  folder = ''
): string[] =>
  (pagesByFolder.get(folder) ?? []).flatMap(entry => {
    const page = folder ? `${folder}/${entry}` : entry
    return pagesByFolder.has(page) ? blumePages(pagesByFolder, page) : [page]
  })

const listedInBoth = (nav: Nav, other: Nav): string[] =>
  nav.pages.filter(page => other.pages.includes(page))

/**
 * Every page must be in both navs exactly once, every nav entry must be a
 * page, and the two must list the pages they share in the same order.
 */
export const navProblems = (
  pages: readonly string[],
  first: Nav,
  second: Nav
): string[] => {
  const problems: string[] = []
  const existing = new Set(pages)
  for (const nav of [first, second]) {
    const seen = new Set<string>()
    for (const entry of nav.pages) {
      if (!existing.has(entry)) {
        problems.push(`${nav.name} lists ${entry}, which is not a page`)
      } else if (seen.has(entry)) {
        problems.push(`${nav.name} lists ${entry} twice`)
      }
      seen.add(entry)
    }
    for (const page of pages) {
      if (!seen.has(page)) {
        problems.push(`${nav.name} does not list the page ${page}`)
      }
    }
  }
  const firstOrder = listedInBoth(first, second)
  const secondOrder = listedInBoth(second, first)
  const at = firstOrder.findIndex((page, index) => page !== secondOrder[index])
  if (at !== -1) {
    problems.push(
      `${first.name} and ${second.name} order pages differently: at position ${at + 1} ${first.name} has ${firstOrder[at]}, ${second.name} has ${secondOrder[at]}`
    )
  }
  return problems
}
