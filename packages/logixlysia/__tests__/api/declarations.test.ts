import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'
import packageJson from '../../package.json'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const packageRoot = path.join(import.meta.dir, '..', '..')
const distReady = existsSync(path.join(packageRoot, 'dist', 'index.js'))

if (!distReady && process.env.CI) {
  throw new Error(
    'dist/index.js is missing: run `bun run build` before `bun test` (or use `bun run test`)'
  )
}

// Each test builds a whole TypeScript program over dist and Elysia's
// declarations, which takes several seconds and far longer on a busy runner.
const COMPILE_TIMEOUT_MS = CHILD_PROCESS_TIMEOUT_MS * 2

type ExportEntry =
  | string
  | { import?: string; types?: string; default?: string }

const subpaths = Object.entries(
  packageJson.exports as Record<string, ExportEntry>
).filter(
  ([key, value]) => key !== './package.json' && typeof value !== 'string'
)

const toSpecifier = (subpath: string): string =>
  subpath === '.' ? 'logixlysia' : `logixlysia/${subpath.slice(2)}`

type Resolution = 'NodeNext' | 'Bundler'

const compilerOptions = (resolution: Resolution): ts.CompilerOptions => {
  const shared: ts.CompilerOptions = {
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    types: []
  }
  if (resolution === 'NodeNext') {
    return {
      ...shared,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext
    }
  }
  return {
    ...shared,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler
  }
}

// skipLibCheck hides a name that stays in a declaration file's export list
// after its declaration was dropped, so that case is looked for by hand.
const isDangling = (checker: ts.TypeChecker, exported: ts.Symbol): boolean =>
  exported.declarations?.some(declaration =>
    ts.isExportSpecifier(declaration)
  ) === true && !checker.getAliasedSymbol(exported).declarations?.length

interface Compiled {
  dangling: string[]
  diagnostics: string[]
  surface: Record<string, string[]>
}

const compileConsumer = async (resolution: Resolution): Promise<Compiled> => {
  const dir = await realpath(await createTempDir('logixlysia-dts-'))
  try {
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ type: 'module' })
    )
    await mkdir(path.join(dir, 'node_modules'))
    await symlink(
      packageRoot,
      path.join(dir, 'node_modules', 'logixlysia'),
      'dir'
    )

    const consumerPath = path.join(dir, 'consumer.ts')
    const imports = subpaths.map(
      ([subpath], index) =>
        `import * as entry${index} from '${toSpecifier(subpath)}'`
    )
    const names = subpaths.map((_, index) => `entry${index}`)
    await writeFile(
      consumerPath,
      `${imports.join('\n')}\nexport { ${names.join(', ')} }\n`
    )

    const options = compilerOptions(resolution)
    const program = ts.createProgram([consumerPath], options)
    const checker = program.getTypeChecker()

    const diagnostics = ts.getPreEmitDiagnostics(program).map(diagnostic => {
      const message = ts.flattenDiagnosticMessageText(
        diagnostic.messageText,
        '\n'
      )
      const fileName = diagnostic.file?.fileName
      if (!fileName) {
        return message
      }
      const base = fileName.startsWith(dir) ? dir : packageRoot
      return `${path.relative(base, fileName)}: ${message}`
    })

    const surface: Record<string, string[]> = {}
    const dangling: string[] = []
    for (const [subpath] of subpaths) {
      const resolved = ts.resolveModuleName(
        toSpecifier(subpath),
        consumerPath,
        options,
        ts.sys
      ).resolvedModule?.resolvedFileName
      const sourceFile = resolved ? program.getSourceFile(resolved) : undefined
      const symbol = sourceFile
        ? checker.getSymbolAtLocation(sourceFile)
        : undefined
      const exports = symbol ? checker.getExportsOfModule(symbol) : undefined
      surface[subpath] = exports
        ? exports.map(exported => exported.name).toSorted()
        : ['<unresolved>']
      for (const exported of exports ?? []) {
        if (isDangling(checker, exported)) {
          dangling.push(`${subpath}: ${exported.name}`)
        }
      }
    }

    return { dangling, diagnostics, surface }
  } finally {
    await removeTempDir(dir)
  }
}

describe('published declaration files', () => {
  test.skipIf(!distReady)(
    'every exports subpath points at a declaration file that exists',
    () => {
      for (const [subpath, entry] of subpaths) {
        const types = typeof entry === 'string' ? undefined : entry.types
        expect(
          types !== undefined && existsSync(path.join(packageRoot, types)),
          subpath
        ).toBe(true)
      }
    },
    COMPILE_TIMEOUT_MS
  )

  test.skipIf(!distReady)(
    'a NodeNext consumer of every subpath compiles against dist',
    async () => {
      const { dangling, diagnostics, surface } =
        await compileConsumer('NodeNext')
      expect(diagnostics).toEqual([])
      expect(dangling).toEqual([])
      expect(surface).toMatchSnapshot()
    },
    COMPILE_TIMEOUT_MS
  )

  test.skipIf(!distReady)(
    'a Bundler consumer of every subpath compiles against dist',
    async () => {
      const { dangling, diagnostics, surface } =
        await compileConsumer('Bundler')
      expect(diagnostics).toEqual([])
      expect(dangling).toEqual([])
      expect(surface).toMatchSnapshot()
    },
    COMPILE_TIMEOUT_MS
  )
})
