import type { LogLevel } from '../interfaces'

export type ConsoleStream = 'stderr' | 'stdout'

/** The stream the console prints a line of `level` on. */
export const streamOf = (level: LogLevel): ConsoleStream =>
  level === 'WARNING' || level === 'ERROR' ? 'stderr' : 'stdout'

export const isTerminal = (stream: ConsoleStream): boolean =>
  typeof process !== 'undefined' && process[stream]?.isTTY === true

/**
 * Whether a stream should get colors: an interactive terminal, and no
 * `NO_COLOR` in the environment (https://no-color.org: set and not empty turns
 * color off).
 */
export const wantsColor = (stream: ConsoleStream): boolean =>
  isTerminal(stream) && !process.env.NO_COLOR
