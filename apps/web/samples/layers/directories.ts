import { defineModule, getLayerDirectories } from "hamur/kit"

export default defineModule({
  meta: { name: "layer-report" },
  setup() {
    const [, ...layers] = getLayerDirectories()
    for (const layer of layers)
      console.log(layer.name, { root: layer.root, pages: layer.appPages, public: layer.public })
  },
})
