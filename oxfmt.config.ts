import { defineConfig } from 'oxfmt'
import ultracite from 'ultracite/oxfmt'

export default defineConfig({
  ...ultracite,
  arrowParens: 'avoid',
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    '**/.blume',
    '**/.snippets',
    // changesets writes CHANGELOG.md on every release; it is not ours to
    // reformat.
    '**/CHANGELOG.md'
  ],
  semi: false,
  singleQuote: true,
  sortImports: { ...ultracite.sortImports, newlinesBetween: false },
  trailingComma: 'none'
})
