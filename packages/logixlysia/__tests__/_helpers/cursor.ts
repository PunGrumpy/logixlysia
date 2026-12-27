/**
 * The cursor of a database, as MongoDB gives one: each `next()` resolves to a
 * document, and at the end to `null`.
 */
export class Cursor {
  readonly #left: object[]

  constructor(documents: object[]) {
    this.#left = documents
  }

  next(): Promise<object | null> {
    return Promise.resolve(this.#left.shift() ?? null)
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<object> {
    const document = await this.next()
    if (document) {
      yield document
      yield* this
    }
  }
}
