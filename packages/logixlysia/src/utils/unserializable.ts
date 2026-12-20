export const CIRCULAR_TEXT = '[Circular]'
export const DEPTH_TEXT = '[Depth]'
export const UNSERIALIZABLE_TEXT = '[Unserializable]'

/** What `read` returns, or a placeholder when a getter or a revoked Proxy throws. */
export const readOrUnserializable = (read: () => unknown): unknown => {
  try {
    return read()
  } catch {
    return UNSERIALIZABLE_TEXT
  }
}
