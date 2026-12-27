export interface Seeded {
  pick: <T>(list: readonly T[]) => T
  /** A whole number in [0, limit). */
  upTo: (limit: number) => number
}

/** Random choices that are the same on every run for one `seed` (Park-Miller). */
export const seededRandom = (seed: number): Seeded => {
  let state = seed + 1
  const draw = (): number => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
  // The first numbers of two neighbouring seeds are close together.
  draw()
  draw()
  const upTo = (limit: number): number => Math.floor(draw() * limit)
  return {
    pick: <T>(list: readonly T[]): T => list[upTo(list.length)] as T,
    upTo
  }
}
