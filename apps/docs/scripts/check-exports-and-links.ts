import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { FolderMetaDefinition } from 'blume'
import { Glob } from 'bun'
import type { MintlifyConfig } from './pages'
import {
  blumePages,
  findLinks,
  headingIds,
  linkProblems,
  mintlifyPages,
  navProblems,
  pagePath
} from './pages'

// The skill users install and the pages drifted from the package's exports,
// and nothing checked the links between pages. Every runtime export must be
// named in the skill and on a page, and every docs link and anchor must land.
// Exported types are out of scope: the declarations test keeps them compiling.
//
// Links are found in inline markdown form `[text](/docs/...)` and in `href`
// attributes of the home page and `pages/` components. Reference-style
// links, HTML or JSX links inside `.mdx`, relative links and heading ids
// pinned by hand are not read.
//
// Blume orders the sidebar with content/**/meta.ts and the Mintlify mirror
// with content/docs.json. Every page must be in both, every entry must be a
// page, and both must list the pages in the same order.

const DOCS_DIR = path.resolve(import.meta.dir, '..')
const REPO_DIR = path.resolve(DOCS_DIR, '../..')
const CONTENT_DIR = path.join(DOCS_DIR, 'content')
const SURFACE_SNAPSHOT =
  'packages/logixlysia/__tests__/api/__snapshots__/surface.test.ts.snap'
const SKILL = 'skills/logixlysia/SKILL.md'
const PACKAGE_NAME = 'logixlysia'
const README = 'packages/logixlysia/README.md'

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
const LINE_BREAK = /\r?\n/u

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

const contentFiles = pageFiles.map(file => path.join('apps/docs/content', file))
const linkFiles = [
  ...contentFiles,
  README,
  SKILL,
  ...(await scan('apps/docs/components/home/*.astro', REPO_DIR)),
  ...(await scan('apps/docs/pages/*.astro', REPO_DIR))
]
const linkTexts = await Promise.all(linkFiles.map(readRepoFile))
const links = linkFiles.flatMap((file, index) =>
  findLinks(file, linkTexts[index] ?? '')
)

const pages = contentFiles.map(pagePath)
const idsByPage = new Map(
  pages.map((page, index) => [page, headingIds(pageTexts[index] ?? '')])
)

const brokenLinks = linkProblems(links, idsByPage)
problems.push(...brokenLinks)

// --- Navigation ----------------------------------------------------------

const docsJson: MintlifyConfig = JSON.parse(
  await readFile(path.join(CONTENT_DIR, 'docs.json'), 'utf-8')
)
const readMetaPages = async (file: string): Promise<[string, string[]]> => {
  const module: { default: FolderMetaDefinition } = await import(
    path.join(CONTENT_DIR, file)
  )
  const meta =
    typeof module.default === 'function'
      ? await module.default()
      : module.default
  const folder = path.dirname(file)
  return [folder === '.' ? '' : folder, meta.pages ?? []]
}
const metaFiles = await scan('**/meta.ts', CONTENT_DIR)
const pagesByFolder = new Map(await Promise.all(metaFiles.map(readMetaPages)))

const navIssues = navProblems(
  pages,
  { name: 'apps/docs/content/**/meta.ts', pages: blumePages(pagesByFolder) },
  { name: 'apps/docs/content/docs.json', pages: mintlifyPages(docsJson) }
)
problems.push(...navIssues)

if (moduleByName.size === 0) {
  problems.push(
    `${SURFACE_SNAPSHOT} lists no exports: the snapshot format changed`
  )
}

for (const problem of problems) {
  console.log(problem)
}
console.log(`links: checked ${links.length}, broken ${brokenLinks.length}`)
console.log(
  `nav: checked ${pages.length} pages, ${navIssues.length} mismatched`
)
console.log(
  `exports: checked ${moduleByName.size} names in ${surface.size} subpaths, ${missing} missing`
)
process.exit(problems.length > 0 ? 1 : 0)
