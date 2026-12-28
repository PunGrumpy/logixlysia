/** Docker cuts a line at this length, and a list of a hundred ordinary rows stays below it. */
export const FREE_LENGTH = 16_384

/**
 * Bounds one line. Up to `free` characters, an object is written again wherever
 * it is referenced, as JSON does. From there on an object the line already
 * holds is not, or a graph whose objects refer to each other would be written
 * once for each path through it.
 */
export class LineBudget {
  #left: number
  readonly #written: object[] = []
  /** `#written`, and all since, made once the free part is spent: most lines never need it. */
  #known: WeakSet<object> | undefined

  constructor(free = FREE_LENGTH) {
    this.#left = Math.min(free, FREE_LENGTH)
  }

  /** Whether an object that is written already is left out from here on. */
  get isSpent(): boolean {
    return this.#left <= 0
  }

  /**
   * Counts a member of an object, or an item of a list when it has no name.
   * It never counts more than the line gets, so nothing is left out early.
   */
  spend(value: unknown, name?: string): void {
    if (this.isSpent) {
      return
    }
    // The quotes, the colon and one comma around a name, or an item's comma.
    let length = name === undefined ? 1 : name.length + 4
    if (typeof value === 'string') {
      length += value.length + 2
    } else if (
      value === undefined ||
      typeof value === 'function' ||
      typeof value === 'symbol'
    ) {
      // JSON leaves it out.
      return
    } else if (typeof value !== 'object') {
      length += 1
    }
    this.#left -= length
  }

  /**
   * Whether to write `value`, which then counts as written. It is asked for
   * each object of a line, so it looks one up as few times as it can.
   */
  claim(value: object): boolean {
    if (!this.isSpent) {
      this.#written.push(value)
      this.#left -= 1
      return true
    }
    this.#known ??= new WeakSet(this.#written)
    if (this.#known.has(value)) {
      return false
    }
    this.#known.add(value)
    return true
  }

  /** Lets `value`, the last one claimed, be written once more. */
  forget(value: object): void {
    this.#known?.delete(value)
    if (this.#written.at(-1) === value) {
      this.#written.pop()
    }
  }
}
