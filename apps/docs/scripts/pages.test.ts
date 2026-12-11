import { describe, expect, test } from 'bun:test'
import {
  blumePages,
  findLinks,
  headingIds,
  linkProblems,
  mintlifyPages,
  navProblems
} from './pages'

const PAGE = 'apps/docs/content/features/sampling.mdx'

const lines = (...text: string[]): string => text.join('\n')

const targets = (file: string, text: string): string[] =>
  findLinks(file, text).map(link => link.target)

// Expected ids are github-slugger's (what Blume uses), less trailing dashes.
describe('headingIds', () => {
  test('slugs headings the way Blume does', () => {
    const page = lines(
      '# `log.fork()` links background work',
      '## What’s new in 2.0?',
      '### Options:',
      '## Redact & mask',
      '## **Bold** and ~~struck~~ text',
      '## Ça marche',
      '## snake_case_name',
      '## Why not X? -'
    )
    expect([...headingIds(page)]).toEqual([
      'logfork-links-background-work',
      'whats-new-in-20',
      'options',
      'redact--mask',
      'bold-and-struck-text',
      'ça-marche',
      'snake_case_name',
      'why-not-x'
    ])
  })

  test('numbers repeated headings, skipping ids already taken', () => {
    const page = lines('## Usage-1', '## Usage', '## Usage', '## Usage')
    expect([...headingIds(page)]).toEqual([
      'usage-1',
      'usage',
      'usage-2',
      'usage-3'
    ])
  })

  test('only counts a hash followed by a space as a heading', () => {
    expect([
      ...headingIds(lines('#hashtag', '####### seven', '# Real'))
    ]).toEqual(['real'])
  })

  test('skips headings inside backtick and tilde fences', () => {
    const page = lines(
      '```md',
      '# In backticks',
      '```',
      '~~~',
      '# In tildes',
      '~~~',
      '# After'
    )
    expect([...headingIds(page)]).toEqual(['after'])
  })

  test('a shorter or different fence does not close an open one', () => {
    const page = lines(
      '````md',
      '```ts',
      '# Nested',
      '```',
      '~~~~',
      '# Still inside',
      '````',
      '# After'
    )
    expect([...headingIds(page)]).toEqual(['after'])
  })

  test('a fence line with an info string does not close the fence', () => {
    const page = lines('```ts', '```js', '# Inside', '```', '# After')
    expect([...headingIds(page)]).toEqual(['after'])
  })

  test('a fence indented four spaces is not a fence', () => {
    const page = lines('    ```', '# Outside', '   ```', '# Inside', '```')
    expect([...headingIds(page)]).toEqual(['outside'])
  })

  test('an unclosed fence runs to the end of the page', () => {
    expect([...headingIds(lines('# Before', '```', '# Lost'))]).toEqual([
      'before'
    ])
  })
})

describe('findLinks', () => {
  test('reads docs links, site links and same-page anchors in a page', () => {
    const text = lines(
      'See [usage](/docs/usage) and [rotation](/docs/features/log-rotation#size "Size").',
      'Also [the site](https://logixlysia.vercel.app/docs/faq) and [below](#options).'
    )
    expect(findLinks(PAGE, text)).toEqual([
      { file: PAGE, line: 1, target: '/docs/usage' },
      { file: PAGE, line: 1, target: '/docs/features/log-rotation#size' },
      {
        file: PAGE,
        line: 2,
        target: 'https://logixlysia.vercel.app/docs/faq'
      },
      { file: PAGE, line: 2, target: '#options' }
    ])
  })

  test('does not read relative, external or fenced links', () => {
    const text = lines(
      '[sibling](./filtering) [up](../usage) [npm](https://npmjs.com)',
      '```md',
      '[fenced](/docs/usage)',
      '```'
    )
    expect(targets(PAGE, text)).toEqual([])
  })

  test('reads a bare anchor only in a docs page', () => {
    expect(targets('packages/logixlysia/README.md', '[x](#install)')).toEqual(
      []
    )
  })

  test('reads href attributes in components', () => {
    const text = lines(
      '<a href="/docs/usage">Usage</a>',
      "{ href: '/docs/faq' }",
      '<a href="https://github.com">GitHub</a>'
    )
    expect(findLinks('apps/docs/components/home/cta.astro', text)).toEqual([
      {
        file: 'apps/docs/components/home/cta.astro',
        line: 1,
        target: '/docs/usage'
      },
      {
        file: 'apps/docs/components/home/cta.astro',
        line: 2,
        target: '/docs/faq'
      }
    ])
  })
})

describe('linkProblems', () => {
  const idsByPage = new Map([
    ['usage', new Set(['install'])],
    ['features/sampling', new Set(['rates'])]
  ])
  const problemsFor = (target: string, file = PAGE): string[] =>
    linkProblems([{ file, line: 3, target }], idsByPage)

  test('accepts links that land, in every form the site serves', () => {
    for (const target of [
      '/docs/usage',
      '/docs/usage/',
      '/docs/usage#install',
      '/docs/usage?tab=bun#install',
      'https://logixlysia.vercel.app/docs/usage#install',
      '#rates'
    ]) {
      expect(problemsFor(target)).toEqual([])
    }
  })

  test('reports a missing page and a missing anchor with their place', () => {
    expect(problemsFor('/docs/nope')).toEqual([`${PAGE}:3 no page: /docs/nope`])
    expect(problemsFor('/docs/usage#nope')).toEqual([
      `${PAGE}:3 no anchor: /docs/usage#nope`
    ])
    expect(problemsFor('#install')).toEqual([`${PAGE}:3 no anchor: #install`])
  })
})

const pages = ['introduction', 'usage', 'faq']
const blume = (...list: string[]) => ({ name: 'meta.ts', pages: list })
const mintlify = (...list: string[]) => ({ name: 'docs.json', pages: list })

describe('navigation', () => {
  test('mintlifyPages flattens groups and nested groups in order', () => {
    expect(
      mintlifyPages({
        navigation: {
          groups: [
            { pages: ['introduction', 'usage'] },
            {
              pages: [
                'features/startup',
                { pages: ['features/sampling'] },
                'features/testing'
              ]
            }
          ]
        }
      })
    ).toEqual([
      'introduction',
      'usage',
      'features/startup',
      'features/sampling',
      'features/testing'
    ])
  })

  test('blumePages expands a folder entry that has its own meta', () => {
    const pagesByFolder = new Map([
      ['', ['introduction', 'features', 'faq']],
      ['features', ['startup', 'sampling']]
    ])
    expect(blumePages(pagesByFolder)).toEqual([
      'introduction',
      'features/startup',
      'features/sampling',
      'faq'
    ])
  })

  test('passes when both navs list every page in the same order', () => {
    expect(navProblems(pages, blume(...pages), mintlify(...pages))).toEqual([])
  })

  test('reports an entry that is not a page and a page left out', () => {
    expect(
      navProblems(
        pages,
        blume('introduction', 'usage', 'faq', 'gone'),
        mintlify('introduction', 'faq')
      )
    ).toEqual([
      'meta.ts lists gone, which is not a page',
      'docs.json does not list the page usage'
    ])
  })

  test('reports a page listed twice', () => {
    expect(
      navProblems(
        pages,
        blume(...pages),
        mintlify('introduction', 'usage', 'faq', 'usage')
      )
    ).toContain('docs.json lists usage twice')
  })

  test('reports where the two orders first differ', () => {
    expect(
      navProblems(
        pages,
        blume('introduction', 'usage', 'faq'),
        mintlify('introduction', 'faq', 'usage')
      )
    ).toEqual([
      'meta.ts and docs.json order pages differently: at position 2 meta.ts has usage, docs.json has faq'
    ])
  })
})
