import { vueSfc } from '../../packages/ui-vue/test/server/vueSfc.mts'
import { defineConfig } from 'vitest/config'
import { playwright } from '@vitest/browser-playwright'
import { createRequire } from 'node:module'

const plugin = (library: string, name: string) =>
  import(createRequire(new URL(`../../packages/ui-${library}/package.json`, import.meta.url)).resolve(name))
const { default: angular } = await plugin('angular', '@analogjs/vite-plugin-angular')
const { svelte } = await plugin('svelte', '@sveltejs/vite-plugin-svelte')
const { default: solid } = await plugin('solid', '@solidjs/vite-plugin')

export default defineConfig({
  root: 'apps/ui',
  tsconfig: new URL('../../apps/ui/tests/tsconfig.json', import.meta.url).pathname,
  optimizeDeps: { include: ['react/jsx-dev-runtime'] },
  oxc: { exclude: [/angular\/HoldDemo\.ts/], target: 'es2022', decorator: { legacy: true } },
  plugins: [
    angular({
      jit: true,
      fastCompile: true,
      workspaceRoot: new URL('../../apps/ui/', import.meta.url).pathname,
      tsconfig: new URL('../../apps/ui/tests/tsconfig.angular.json', import.meta.url).pathname,
      transformFilter: (_code: string, id: string) => id.split('?')[0].endsWith('/angular/HoldDemo.ts'),
    }),
    vueSfc(),
    svelte(),
    solid({ include: ['**/ui-solid/**/*.tsx', '**/islands/solid/*.tsx'] }),
  ],
  resolve: { conditions: ['browser', 'development'] },
  test: {
    include: ['tests/*.test.ts'],
    environment: 'jsdom',
    browser: {
      enabled: process.env.VITEST_ENV === 'chromium',
      provider: playwright(),
      headless: true,
      instances: [{ browser: 'chromium' }],
    },
  },
})
