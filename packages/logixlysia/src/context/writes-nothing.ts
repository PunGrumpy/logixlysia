/**
 * On a logger that never writes a line, such as `useLogger()` outside a
 * request: context merged into it is dropped, so nothing should be kept for
 * it. A global symbol, for the same reason as `LINE_SETTLED`.
 */
export const WRITES_NOTHING = Symbol.for('logixlysia.writesNothing')
