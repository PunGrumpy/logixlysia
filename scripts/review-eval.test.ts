import { describe, expect, test } from 'bun:test'
import { parseGrades, parseReview } from './review-eval'

const review = [
  { severity: 'nit', summary: 'a stale cache' },
  { severity: 'important', summary: 'a lost record' }
]
const expected = new Map([['t01', { bugs: ['bug-a', 'bug-b'], review }]])

const match = (bug: string, index: number | null) => ({
  finding_id: bug,
  matched: index !== null,
  matched_output_index: index
})

const reply = (...matches: ReturnType<typeof match>[]): string =>
  JSON.stringify([{ extras: [], finding_matches: matches, trial_id: 't01' }])

describe('parseGrades', () => {
  test('reads grades from a reply with a code fence and prose around them', () => {
    const text = `Here are the grades:\n\`\`\`json\n${reply(match('bug-a', 0), match('bug-b', null))}\n\`\`\``

    expect(parseGrades(text, expected)[0]?.trial_id).toBe('t01')
  })

  test('takes the severity from the review, not from the judge', () => {
    const [grade] = parseGrades(
      reply(match('bug-a', 0), match('bug-b', 1)),
      expected
    )

    expect(grade?.finding_matches.map(({ severity }) => severity)).toEqual([
      'nit',
      'important'
    ])
  })

  test('fails when a match names no finding of the review', () => {
    expect(() =>
      parseGrades(reply(match('bug-a', 7), match('bug-b', 1)), expected)
    ).toThrow('t01 bug-a')
  })

  test('fails when the judge leaves out a bug, instead of scoring it missed', () => {
    expect(() => parseGrades(reply(match('bug-a', 0)), expected)).toThrow(
      't01 bug-b'
    )
  })

  test('fails when the judge leaves out a trial', () => {
    expect(() => parseGrades('[]', expected)).toThrow('t01')
  })
})

describe('parseReview', () => {
  test('accepts a review with no findings', () => {
    expect(parseReview({ findings: [] })).toEqual([])
    expect(parseReview({ findings: [], is_error: false })).toEqual([])
  })

  test.each([
    { is_error: true, result: 'usage limit' },
    { findings: [], is_error: true, result: 'usage limit' },
    { error: 'usage limit', findings: [] },
    { findings: [{ severity: 'high', summary: 'x' }] }
  ])('rejects %j, which would score as a clean review', output => {
    expect(parseReview(output)).toBeUndefined()
  })
})
