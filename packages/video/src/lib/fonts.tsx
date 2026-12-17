import { useLayoutEffect } from 'react'
import { staticFile, useDelayRender } from 'remotion'

const css = `
@font-face {
  font-family: 'Inter';
  src: url('${staticFile('fonts/Inter.ttf')}') format('truetype');
  font-weight: 100 900;
  font-display: block;
}
@font-face {
  font-family: 'JetBrains Mono';
  src: url('${staticFile('fonts/JetBrainsMono-Medium.ttf')}') format('truetype');
  font-weight: 500;
  font-display: block;
}
@font-face {
  font-family: 'JetBrains Mono';
  src: url('${staticFile('fonts/JetBrainsMono-Bold.ttf')}') format('truetype');
  font-weight: 700;
  font-display: block;
}
`

const waitForFonts = async (
  loads: Promise<unknown>[],
  release: () => void
): Promise<void> => {
  await Promise.allSettled(loads)
  release()
}

export const Fonts = () => {
  const { delayRender, continueRender } = useDelayRender()

  useLayoutEffect(() => {
    const handle = delayRender('fonts')
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    const loads = [
      document.fonts.load("400 40px 'Inter'"),
      document.fonts.load("600 40px 'Inter'"),
      document.fonts.load("500 20px 'JetBrains Mono'"),
      document.fonts.load("700 20px 'JetBrains Mono'")
    ]
    waitForFonts(loads, () => continueRender(handle))
    return () => {
      style.remove()
      continueRender(handle)
    }
  }, [continueRender, delayRender])

  return null
}
