import {
  devDependencies,
  version
} from '../../../packages/logixlysia/package.json'

const repoUrl = 'https://github.com/PunGrumpy/logixlysia'

const RANGE_OPERATOR = /^\D+/u

export const getLatestVersion = (): string => version

// The Elysia release the package is built and tested against here; dependency
// bumps move it, so the home page terminal never shows a stale number.
export const getElysiaVersion = (): string =>
  devDependencies.elysia.replace(RANGE_OPERATOR, '')

export const getReleaseUrl = (release: string): string =>
  `${repoUrl}/releases/tag/logixlysia%40${release}`
