import { defineNuxtModule } from '@nuxt/kit'

export default defineNuxtModule({
  meta: { name: 'hamur-check' },
  setup(_options, nuxt) {
    // Only the starter's check reads source maps, and only the client's.
    nuxt.options.sourcemap = {
      server: false,
      client: process.env.HAMUR_NUXT_SOURCEMAPS ? 'hidden' : false,
    }
    nuxt.options.vite.define = {
      ...nuxt.options.vite.define,
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: true,
    }
  },
})
