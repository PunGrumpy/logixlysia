/**
 * Runs a shell command on a pseudo-terminal and returns what the terminal
 * showed. The child gets only `env`, so nothing the test runner exports
 * decides whether there are colors.
 */
export const runOnTerminal = async (
  command: string,
  env: Record<string, string>
): Promise<string> => {
  const decoder = new TextDecoder()
  let shown = ''
  const proc = Bun.spawn(['sh', '-c', command], {
    env: { PATH: process.env.PATH ?? '', ...env },
    terminal: {
      data: (_terminal, bytes) => {
        shown += decoder.decode(bytes, { stream: true })
      }
    }
  })
  await proc.exited
  proc.terminal?.close()
  return shown
}
