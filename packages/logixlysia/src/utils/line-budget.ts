/** Docker cuts a line at this length. */
export const FREE_LENGTH = 16_384

const NAME_PUNCTUATION = '"":,'.length
const ITEM_PUNCTUATION = ','.length

/** What a budget had counted before a text that may be given up. */
interface Mark {
  left: number
  objects: number
}

/**
 * JSON writes a graph whose objects refer to each other once for each path
 * through it, so past `free` characters no object is written a second time.
 */
export class LineBudget {
  #left: number
  readonly #written: object[] = []
  #known: WeakSet<object> | undefined

  constructor(free = FREE_LENGTH) {
    this.#left = Math.min(free, FREE_LENGTH)
  }

  get isSpent(): boolean {
    return this.#left <= 0
  }

  mark(): Mark {
    return { left: this.#left, objects: this.#written.length }
  }

  /** Takes a text back that was begun while the budget was not spent. */
  rewind({ left, objects }: Mark): void {
    this.#left = left
    this.#written.length = objects
    this.#known = undefined
  }

  spend(value: unknown, name?: string): void {
    if (this.isSpent) {
      return
    }
    let length =
      name === undefined ? ITEM_PUNCTUATION : name.length + NAME_PUNCTUATION
    if (typeof value === 'string') {
      length += value.length + 2
    } else if (
      value === undefined ||
      typeof value === 'function' ||
      typeof value === 'symbol'
    ) {
      return
    } else if (typeof value !== 'object') {
      length += 1
    }
    this.#left -= length
  }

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

  forget(value: object): void {
    this.#known?.delete(value)
    if (this.#written.at(-1) === value) {
      this.#written.pop()
    }
  }
}
