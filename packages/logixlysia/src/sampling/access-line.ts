import type { LogFilter } from '../interfaces'
import { compileGlob, isMatchablePath, matchesAnyGlob } from './glob'

export const resolveAccessLineFilter = (
  filter: LogFilter['accessLine']
): ((pathname: string) => boolean) | undefined => {
  const exclude = filter?.exclude?.map(compileGlob) ?? []
  const include = filter?.include?.map(compileGlob) ?? []
  if (exclude.length === 0 && include.length === 0) {
    return
  }
  return pathname => {
    if (!isMatchablePath(pathname)) {
      return false
    }
    if (matchesAnyGlob(exclude, pathname)) {
      return true
    }
    return include.length > 0 && !matchesAnyGlob(include, pathname)
  }
}
