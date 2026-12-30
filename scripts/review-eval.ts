import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const SUITE = '.evals/pr-review'
const RUNNER = '.evals/.cache/eval.py'
const RUNNER_URL =
  'https://raw.githubusercontent.com/ericzakariasson/skills/37c54bd2c3f8092e8b3e757be2965c53d0ae12ce/skills/codebase-eval/create-codebase-eval/scripts/eval.py'
const RUNNER_SHA256 =
  '2044753a2fd1cc17642eda073ac3029510ee95c6e9581683d8f9764400061c52'
const JUDGE_REPLY =
  'You cannot write files. Reply with one JSON array that holds the grade object of every trial above, and nothing else.'

const SEVERITIES: ReadonlySet<unknown> = new Set(['important', 'nit'])

interface Finding {
  severity: string
}

interface Match {
  finding_id: string
  matched: boolean
  matched_output_index: number | null
  severity?: string
}

export interface Grade {
  finding_matches: Match[]
  trial_id: string
}

export interface Expected {
  bugs: readonly string[]
  review: readonly Finding[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isFinding = (value: unknown): value is Finding =>
  isRecord(value) && SEVERITIES.has(value.severity)

const isGrade = (value: unknown): value is Grade =>
  isRecord(value) &&
  typeof value.trial_id === 'string' &&
  Array.isArray(value.finding_matches) &&
  value.finding_matches.every(
    match =>
      isRecord(match) &&
      typeof match.finding_id === 'string' &&
      typeof match.matched === 'boolean'
  )

/**
 * A review's findings, or undefined for any other output. The runner reads
 * an error reply or an unknown severity as a review that found nothing.
 */
export const parseReview = (output: unknown): Finding[] | undefined =>
  isRecord(output) &&
  !(output.is_error || output.error) &&
  Array.isArray(output.findings) &&
  output.findings.every(isFinding)
    ? output.findings
    : undefined

/**
 * The grades in a judge's reply, each match with the severity the review gave
 * it. The runner scores a bug that no grade names as missed and a match with
 * no severity as important, so an incomplete reply throws instead.
 */
export const parseGrades = (
  reply: string,
  expected: ReadonlyMap<string, Expected>
): Grade[] => {
  const parsed: unknown = JSON.parse(
    reply.slice(reply.indexOf('['), reply.lastIndexOf(']') + 1)
  )
  const grades = Array.isArray(parsed) ? parsed.filter(isGrade) : []
  return [...expected].map(([trial, { bugs, review }]) => {
    const grade = grades.find(({ trial_id }) => trial_id === trial)
    if (grade === undefined) {
      throw new Error(`the judge did not grade ${trial}`)
    }
    const matches = bugs.map(bug => {
      const match = grade.finding_matches.find(
        ({ finding_id }) => finding_id === bug
      )
      const severity = review[match?.matched_output_index ?? -1]?.severity
      if (match === undefined || (match.matched && severity === undefined)) {
        throw new Error(`the judge did not grade ${trial} ${bug}`)
      }
      return { ...match, severity }
    })
    return { ...grade, finding_matches: matches }
  })
}

const readJson = (file: string): unknown =>
  JSON.parse(readFileSync(file, 'utf-8'))

const run = async (
  command: string[],
  options: { cwd?: string; input?: string } = {}
): Promise<string> => {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    stderr: 'inherit',
    stdin: new Blob([options.input ?? '']),
    stdout: 'pipe'
  })
  const output = await new Response(child.stdout).text()
  if ((await child.exited) !== 0) {
    throw new Error(`${command[0]} exited with ${child.exitCode}`)
  }
  return output
}

const downloadRunner = async (): Promise<void> => {
  if (!existsSync(RUNNER)) {
    const response = await fetch(RUNNER_URL)
    if (!response.ok) {
      throw new Error(`${RUNNER_URL} answered ${response.status}`)
    }
    mkdirSync(path.dirname(RUNNER), { recursive: true })
    writeFileSync(RUNNER, await response.text())
  }
  const found = createHash('sha256').update(readFileSync(RUNNER)).digest('hex')
  if (found !== RUNNER_SHA256) {
    throw new Error(`${RUNNER} is not the pinned version, delete it and rerun`)
  }
}

const evalPy = (...args: string[]): Promise<string> =>
  run(['python3', RUNNER, ...args])

interface Trial {
  case_id: string
  grade_path: string
  output_path: string
}

const expectedBugs = (caseId: string): string[] => {
  const { expected } = readJson(`${SUITE}/cases/${caseId}.json`) as {
    expected: { findings: { id: string }[] }
  }
  return expected.findings.map(({ id }) => id)
}

const main = async (
  runId: string,
  reviewer: string,
  judge: string,
  prepFlags: readonly string[]
): Promise<void> => {
  // The runner would keep the grades of the run that is there.
  if (existsSync(`${SUITE}/runs/${runId}`)) {
    throw new Error(`run ${runId} exists, use a new run id`)
  }
  await downloadRunner()
  // An empty folder, so a reviewer that can read files does not find the cases.
  const cwd = mkdtempSync(path.join(tmpdir(), 'review-'))
  const fingerprint = createHash('sha256')
    .update(`${reviewer}\n${judge}`)
    .digest('hex')
  await evalPy(
    'prep',
    SUITE,
    runId,
    '--workers',
    '8',
    '--model',
    fingerprint.slice(0, 12),
    '--cmd',
    `cd '${cwd}' && ${reviewer}`,
    ...prepFlags
  )

  const { trials } = readJson(`${SUITE}/runs/${runId}/run.json`) as {
    trials: Record<string, Trial>
  }
  const reviews = new Map(
    Object.entries(trials).map(([id, { output_path }]) => [
      id,
      existsSync(output_path) ? parseReview(readJson(output_path)) : undefined
    ])
  )
  const unusable = [...reviews].flatMap(([id, review]) => (review ? [] : [id]))
  if (unusable.length > 0) {
    throw new Error(`no usable review for ${unusable.join(', ')}`)
  }

  let score = await evalPy('score', SUITE, runId)
  if (score.startsWith('{')) {
    const { judge_batches: batches } = JSON.parse(score) as {
      judge_batches: string[]
    }
    const judgeBatch = async (batch: string): Promise<void> => {
      const prompt = readFileSync(batch, 'utf-8')
      const expected = new Map(
        [...prompt.matchAll(/^## Trial `(?<id>[^`]+)`/gmu)].map(match => {
          const id = match.groups?.id ?? ''
          return [
            id,
            {
              bugs: expectedBugs(trials[id]?.case_id ?? ''),
              review: reviews.get(id) ?? []
            }
          ] as const
        })
      )
      const reply = await run(['sh', '-c', judge], {
        cwd,
        input: `${prompt}\n${JUDGE_REPLY}\n`
      })
      for (const grade of parseGrades(reply, expected)) {
        writeFileSync(
          trials[grade.trial_id]?.grade_path ?? '',
          JSON.stringify(grade)
        )
      }
    }
    await Promise.all(batches.map(judgeBatch))
    score = await evalPy('score', SUITE, runId)
  }
  process.stdout.write(`commands ${fingerprint.slice(0, 12)}\n${score}`)
}

if (import.meta.main) {
  const [runId, ...prepFlags] = process.argv.slice(2)
  if (!runId || runId.startsWith('-')) {
    throw new Error(
      'usage: bun scripts/review-eval.ts <run-id> [--baseline] [--split dev] [--reps 1]'
    )
  }
  // The text of each script, not its path, so an edit changes the fingerprint.
  const {
    REVIEW_CMD = readFileSync('.evals/reviewer.sh', 'utf-8'),
    JUDGE_CMD = readFileSync('.evals/judge.sh', 'utf-8')
  } = process.env
  await main(runId, REVIEW_CMD, JUDGE_CMD, prepFlags)
}
