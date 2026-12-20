export interface VoCue {
  at: number
  id: string
  text: string
}

export const VO_CUES: readonly VoCue[] = [
  { at: 0.8, id: 'intro', text: "Today, we're shipping logixlysia 6.20." },
  {
    at: 4.6,
    id: 'ai-tools',
    text: 'Every tool your model ran, how long it took, and whether it failed. Right on the request’s own line.'
  },
  {
    at: 12.6,
    id: 'redaction',
    text: 'IBANs are masked before they leave. Lookalike ids stay readable.'
  },
  {
    at: 19.1,
    id: 'vercel',
    text: 'On Vercel, your logs flush before the function freezes. Nothing to set up.'
  },
  {
    at: 26,
    id: 'fixes',
    text: 'Plus thirty-nine fixes, from Datadog to Thai text.'
  },
  { at: 30.6, id: 'outro', text: 'Just bun add logixlysia.' }
]
