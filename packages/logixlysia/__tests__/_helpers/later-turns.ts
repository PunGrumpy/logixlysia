const TURNS = 10

const nextTurn = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  setImmediate(resolve)
  return promise
}

/**
 * Lets the event loop go round a few times: the hooks that Elysia runs after an
 * answer have run then, and what the plugin leaves for after them. On a machine
 * that stalls, a short sleep can end before.
 */
export const laterTurns = async (): Promise<void> => {
  await Array.fromAsync({ length: TURNS }, nextTurn)
}
