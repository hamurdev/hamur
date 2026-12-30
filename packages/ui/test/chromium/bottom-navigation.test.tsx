import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import {
  BottomNavigation,
  BottomNavigationItem,
  BottomNavigationLink,
  BottomNavigationList,
} from '../../react/bottom-navigation.tsx'
import { cleanup, interact, render } from '../react/render.tsx'

afterEach(cleanup)

it('keeps the collapsed bar visible until keyboard focus leaves it', async () => {
  const container = await render(
    <>
      <button>Back</button>
      <div style={{ height: '300vh' }} />
      <BottomNavigation collapseOnScroll="down" style={{ transition: 'none' }}>
        <BottomNavigationList>
          <BottomNavigationItem>
            <BottomNavigationLink href="#home" aria-label="Home">
              Home
            </BottomNavigationLink>
          </BottomNavigationItem>
        </BottomNavigationList>
      </BottomNavigation>
    </>,
  )
  const bar = container.querySelector('nav')!
  const link = container.querySelector('a')!
  await userEvent.tab()
  await userEvent.tab()
  expect(link.matches(':focus-visible')).toBe(true)

  await interact(() => window.scrollTo(0, 300))
  await expect.poll(() => bar.hasAttribute('data-collapsed')).toBe(true)
  expect(link.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)

  link.blur()
  expect(bar.getBoundingClientRect().top).toBeGreaterThanOrEqual(window.innerHeight)
})
