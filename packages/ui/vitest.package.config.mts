import { defineProject } from 'vitest/config'

// `bunx vitest run --project ui-package` from the repository root: the package-wide tests
// (`test/*.test.ts`). They read files and pure modules, so no library's plugin, condition or `@/`
// alias reaches them, and they run here once instead of in each library's project.
export default defineProject({
  root: import.meta.dirname,
  // `scripts/ui/test-all.ts` gives each Vitest process its own optimizer cache.
  cacheDir: process.env.BASE_UI_VITE_CACHE_DIR,
  define: { 'process.env.NODE_ENV': JSON.stringify('test') },
  test: {
    name: 'ui-package',
    environment: 'jsdom',
    include: ['test/*.test.ts'],
  },
})
