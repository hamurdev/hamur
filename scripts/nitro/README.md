# Embedded Nitro server

Run `bun scripts/nitro/generate.mjs` with Bun 1.5.0 from the repository root. Review the generated diff in `packages/hamur/src/runtime/handler/nitro/`, including the notices. The isolated lockfile pins the build tools. Consumers get the generated ESM in the Hamur package and need no Nitro install.

The Nitro standard preset builds a portable Fetch entry. Each Hamur handler creates its own Nitro app so multiple builds in a test process or dev server can coexist. The custom entry uses Nitro’s virtual app factory and H3’s middleware array. Both are internal interfaces. Check them on every upgrade. Generation removes the process entry marker, normalizes the route identifier derived from the checkout path, gives unused generated variables an underscore prefix and routes internal diagnostics through Hamur’s logger.

H3 composes the platform middleware once. A request-local context carries the original request to the catch-all handler. A platform can replace that request or take over the connection. Hamur owns path validation after rewrites, the route table, nested fetches, rendering and response finalization. The transport remains with each preset for socket upgrades, body limits, connection cancellation and shutdown. Changing a listener needs its own compatibility and performance checks.

Run the contract tests with `bun test ./packages/hamur/src/runtime/handler/platform-steps.test.ts ./packages/hamur/src/runtime/handler/dispatch.test.ts ./packages/hamur/src/presets/encode.test.ts`. For platform coverage run the preset and conformance directories with Node 26 on PATH.
