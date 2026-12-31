import { afterEach, expect, it } from 'vitest'
import '../src/animated-image'

afterEach(() => {
  document.body.replaceChildren()
})

const animated = new URL('../../ui-dom/test/fixtures/animated-image/animated.gif', import.meta.url)
  .href
const fallback = new URL('../../ui-dom/test/fixtures/animated-image/animated.webp', import.meta.url)
  .href
const still = new URL('../../ui-dom/test/fixtures/animated-image/still.gif', import.meta.url).href

it.each([true, false])('keeps authored picture candidates with playing=%s', async (playing) => {
  const template = document.createElement('template')
  template.innerHTML = `<hamur-animated-image playing="${playing}">
    <hamur-animated-image-play-control><button></button></hamur-animated-image-play-control>
    <hamur-animated-image-image src="${fallback}" still-src="${still}">
      <picture>
        <source data-slot="wide" media="(min-width: 1px)" srcset="${animated}">
        <source srcset="${still}">
        <img alt="Animation">
      </picture>
    </hamur-animated-image-image>
    <hamur-animated-image-still></hamur-animated-image-still>
  </hamur-animated-image>`
  const picture = template.content.querySelector('picture')!
  const sources = [...picture.querySelectorAll('source')]
  const markup = sources.map((node) => node.outerHTML)
  document.body.append(template.content)
  const image = picture.querySelector('img')!
  const button = document.querySelector('button')!
  const expectSource = async (url: string) => {
    await expect.poll(() => image.currentSrc).toBe(url)
    expect(sources.map((node) => node.outerHTML)).toEqual(markup)
    expect(sources[0].parentNode).toBe(picture)
    expect(sources[0].nextElementSibling).toBe(sources[1])
  }
  await expectSource(playing ? animated : still)
  button.click()
  await expectSource(playing ? still : animated)
  button.click()
  await expectSource(playing ? animated : still)
  document.querySelector('hamur-animated-image-image')!.removeAttribute('still-src')
  await expect.poll(() => picture.querySelectorAll('source').length).toBe(2)
  await expectSource(animated)
})
