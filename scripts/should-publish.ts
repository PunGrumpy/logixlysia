import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'

const PACKAGE_NAME = 'logixlysia'
const MANIFEST = 'packages/logixlysia/package.json'
const REGISTRY = 'https://registry.npmjs.org'
const NO_MATCHING_REF = 2

const manifestVersion = (): string => {
  const manifest: unknown = JSON.parse(readFileSync(MANIFEST, 'utf-8'))
  const version =
    typeof manifest === 'object' && manifest !== null && 'version' in manifest
      ? manifest.version
      : undefined
  if (typeof version !== 'string') {
    throw new TypeError(`${MANIFEST} has no string "version"`)
  }
  return version
}

const isOnNpm = async (version: string): Promise<boolean> => {
  const response = await fetch(`${REGISTRY}/${PACKAGE_NAME}/${version}`)
  if (response.status === 200) {
    return true
  }
  if (response.status === 404) {
    return false
  }
  throw new Error(
    `npm registry answered ${response.status} for ${PACKAGE_NAME}@${version}`
  )
}

// npm answers 404 for a few minutes while it keeps a fresh publish staged,
// so the registry alone would publish again and fail with E409. The tag is
// pushed by the step after the publish, and closes that window once it is.
const isTaggedOnOrigin = (tag: string): boolean => {
  try {
    execFileSync(
      'git',
      ['ls-remote', '--exit-code', '--tags', 'origin', `refs/tags/${tag}`],
      { stdio: 'ignore' }
    )
    return true
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      error.status === NO_MATCHING_REF
    ) {
      return false
    }
    throw error
  }
}

const version = process.env.RELEASE_CHECK_VERSION || manifestVersion()
const tag = `${PACKAGE_NAME}@${version}`
const onNpm = await isOnNpm(version)
const tagged = isTaggedOnOrigin(tag)
const publish = !(onNpm || tagged)

process.stdout.write(
  `${tag}: on npm ${onNpm}, tag on origin ${tagged}, publish ${publish}\n`
)

const output = process.env.GITHUB_OUTPUT
if (output) {
  appendFileSync(
    output,
    `publish=${publish}\nversion=${version}\non_npm=${onNpm}\n`
  )
}
