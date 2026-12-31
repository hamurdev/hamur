import { describe, expect, it, vi } from 'vitest'
import { browserModule } from '../src/browser-module'

describe('browserModule', () => {
  it('is idle and does not load until asked', () => {
    const load = vi.fn(async () => 'module')
    const lazy = browserModule(load)
    expect(lazy.state).toBe('idle')
    expect(lazy.module).toBeUndefined()
    expect(load).not.toHaveBeenCalled()
  })

  it('is loading while the module loads', () => {
    const lazy = browserModule(() => new Promise<string>(() => {}))
    void lazy.load()
    expect(lazy.state).toBe('loading')
    expect(lazy.module).toBeUndefined()
  })

  it('shares the cached promise during synchronous reentry and after success', async () => {
    let nested: Promise<string> | undefined
    let calls = 0
    const lazy = browserModule((): Promise<string> => {
      if (++calls === 1) nested = lazy.load()
      return Promise.resolve('module')
    })

    const first = lazy.load()
    expect(calls).toBe(1)
    expect(nested).toBe(first)
    expect(lazy.load()).toBe(first)
    expect(lazy.state).toBe('loading')
    await expect(first).resolves.toBe('module')
    expect(lazy.load()).toBe(first)
    expect(lazy.state).toBe('ready')
    expect(lazy.module).toBe('module')
    expect(calls).toBe(1)
  })

  it('rejects a loader that returns its own cached promise', async () => {
    const lazy = browserModule((): Promise<string> => lazy.load())
    const first = lazy.load()
    expect(lazy.load()).toBe(first)
    await expect(first).rejects.toThrow(TypeError)
    expect(lazy.state).toBe('failed')
    expect(lazy.module).toBeUndefined()
    expect(lazy.load()).toBe(first)
  })

  it('is ready with the module, loaded once', async () => {
    const load = vi.fn(async () => 'module')
    const lazy = browserModule(load)
    await expect(Promise.all([lazy.load(), lazy.load()])).resolves.toEqual(['module', 'module'])
    expect(lazy.state).toBe('ready')
    expect(lazy.module).toBe('module')
    await expect(lazy.load()).resolves.toBe('module')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('is failed after a rejection, which is not retried', async () => {
    const error = new Error('offline')
    const load = vi.fn(async (): Promise<string> => {
      throw error
    })
    const lazy = browserModule(load)
    const first = lazy.load()
    expect(lazy.load()).toBe(first)
    await expect(first).rejects.toBe(error)
    expect(lazy.load()).toBe(first)
    await expect(lazy.load()).rejects.toBe(error)
    expect(lazy.state).toBe('failed')
    expect(lazy.module).toBeUndefined()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('counts a load that throws before it returns a promise as failed', async () => {
    const lazy = browserModule((): Promise<string> => {
      throw new Error('no import')
    })
    const first = lazy.load()
    expect(lazy.load()).toBe(first)
    await expect(first).rejects.toThrow('no import')
    expect(lazy.load()).toBe(first)
    expect(lazy.state).toBe('failed')
  })
})
