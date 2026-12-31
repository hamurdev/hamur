# Changelog

## 0.8.4 (2026-12-31)

This release fixes more than 180 bugs in the server, the build and `hamur dev`, adds sign-in with an emailed code, and speeds up large sites. No public API is removed.

- **Sign in with a code.** `createAuthCode` and `consumeAuthCode` from `@hamur/auth` sign a visitor in with six digits from an email. Pass the code to `sendAuthLink` to send a link and a code in one mail.
- **Large sites.** With 5,000 content entries, a page with the latest 10 is served about 20 times as fast. CMS lists and the dashboard on SQLite stay under a millisecond with a million entries. Bun and Node compress a public file once instead of for every request. A React page with hundreds of `useAsyncData` calls no longer fails when it is opened with a link.
- **Caching.** Answers with a cookie or a session header, and cached GET handlers with a `cacheVariant`, are never stored by a CDN. Range requests and file preconditions follow HTTP on Bun, Node and static preview.
- **Files.** The build and `hamur dev` refuse server files in browser code, workers, CSS and linked public folders, and build cleanup never removes sources.
- **`hamur dev`.** It recovers after failed scans, keeps the other edits of a save, and works when the app is opened through a symlink.
- **GraphQL.** Depth, aliases and cost are measured before an operation runs, and errors name up to four locations.

**Upgrading:** run `hamur upgrade`, then `hamur build`. Things to know:

- **Dev routes.** Handlers under `/_hamur/` that a module does not declare through `addServer` need local access or the dev token in development.
- **Cache headers.** A `beforeResponse` hook can no longer give a lifetime to an answer Hamur marks `no-store`.
- **Server files in the browser.** Move browser assets out of `serverDir` and out of `server` and `.server` folders; the build now stops on them.
- **Environment flags.** In `app/env.ts`, write `public: true` after the last spread. Before a spread, the entry stays private and Hamur warns.
- **Overlay storage.** A `memory` driver with `max` or `maxBytes` as the first layer of an overlay is refused with `HAMUR_E2493`.
- **HTML error pages.** If you ran `hamur add error` in an HTML app, escape the message in `app/error.ts` as [#1649](https://github.com/productdevbook/hamur/pull/1649) shows.
- **IIS.** Replace the whole `public/` folder when you update the site. Files behind `basicAuth` or `ipRestriction` moved to `server/guarded/`.

### 🚀 Features

- **@hamur/auth**:
  - Send a code in the same mail as a link - by [@productdevbook](https://github.com/productdevbook) in [#1624](https://github.com/productdevbook/hamur/pull/1624) ([bc3cbb5](https://github.com/productdevbook/hamur/commit/bc3cbb50717a3810da446d017cf85f386698ac1b))
  - Sign in with an emailed code ([#1537](https://github.com/productdevbook/hamur/issues/1537)) - by [@productdevbook](https://github.com/productdevbook) in [#1623](https://github.com/productdevbook/hamur/pull/1623) ([1a74e7f](https://github.com/productdevbook/hamur/commit/1a74e7f89ada9a8b7970a9b957191edc8526f6ef))

### 🐞 Bug Fixes

- Separate measurement and site builds from publication - by [@productdevbook](https://github.com/productdevbook) in [#1653](https://github.com/productdevbook/hamur/pull/1653) ([6f1025d](https://github.com/productdevbook/hamur/commit/6f1025d164bbc1b446430421859c8d5eb60369dd))
- Require successful main deployments for a release - by [@productdevbook](https://github.com/productdevbook) in [#1652](https://github.com/productdevbook/hamur/pull/1652) ([61e3dc7](https://github.com/productdevbook/hamur/commit/61e3dc73abfb2aa7e5f8615a056dce0d9b53778e))
- Recognize hydration on pages with a custom app ID - by [@productdevbook](https://github.com/productdevbook) in [#1441](https://github.com/productdevbook/hamur/pull/1441) ([88cb2b7](https://github.com/productdevbook/hamur/commit/88cb2b7fcb0d7f20b80a6b0e54d0d66390e5275a))
- Keep the app base path in Vitest test URLs - by [@productdevbook](https://github.com/productdevbook) in [#1440](https://github.com/productdevbook/hamur/pull/1440) ([57fa8ec](https://github.com/productdevbook/hamur/commit/57fa8ecfa0b5c9da72d33886d8cd4adf9bb4fa73))
- **hamur**:
  - Drain uncapped Node request bodies - by [@productdevbook](https://github.com/productdevbook) in [#1691](https://github.com/productdevbook/hamur/pull/1691) ([9060afd](https://github.com/productdevbook/hamur/commit/9060afd5f5730ea3d4c007a5d469e79cd8b457e1))
  - Avoid an extra download on shallow navigation - by [@productdevbook](https://github.com/productdevbook) in [#1807](https://github.com/productdevbook/hamur/pull/1807) ([71fbd06](https://github.com/productdevbook/hamur/commit/71fbd06eae5a0de82baa8dbbde083c10b245bf17))
  - Hold every dev server build while routes lack their data - by [@productdevbook](https://github.com/productdevbook) in [#1806](https://github.com/productdevbook/hamur/pull/1806) ([a3cbc03](https://github.com/productdevbook/hamur/commit/a3cbc03aec42446333dc4df857c57fcdafe80056))
  - Scan once for a module event and policy saved together - by [@productdevbook](https://github.com/productdevbook) in [#1805](https://github.com/productdevbook/hamur/pull/1805) ([ffff653](https://github.com/productdevbook/hamur/commit/ffff6534cf002a708d8f98137681d9118f305a47))
  - Show policy errors again after a hot update - by [@productdevbook](https://github.com/productdevbook) in [#1804](https://github.com/productdevbook/hamur/pull/1804) ([42c2a33](https://github.com/productdevbook/hamur/commit/42c2a33856da5c982f6a26a221e7103ea47f4067))
  - Refresh client stubs when a module event completes a scan - by [@productdevbook](https://github.com/productdevbook) in [#1803](https://github.com/productdevbook/hamur/pull/1803) ([9161483](https://github.com/productdevbook/hamur/commit/91614839c38c33f107af12e0697412f98e1499eb))
  - Stop waiting for files the browser no longer imports - by [@productdevbook](https://github.com/productdevbook) in [#1802](https://github.com/productdevbook/hamur/pull/1802) ([70db717](https://github.com/productdevbook/hamur/commit/70db717d385927edcef7424275783f61544b3d46))
  - Serve compiled policies and keep other edits through a failed scan - by [@productdevbook](https://github.com/productdevbook) in [#1801](https://github.com/productdevbook/hamur/pull/1801) ([f25b85b](https://github.com/productdevbook/hamur/commit/f25b85bcb4ba4be628a4ec850ca2b793c4c6a5fd))
  - Wait for outside saves and honor rebuilds requested by hooks - by [@productdevbook](https://github.com/productdevbook) in [#1799](https://github.com/productdevbook/hamur/pull/1799) ([3bd3087](https://github.com/productdevbook/hamur/commit/3bd308765695fb358c95f3e32c38e3f67037c5c2))
  - Repeat failed scans and keep other edits in the same save - by [@productdevbook](https://github.com/productdevbook) in [#1798](https://github.com/productdevbook/hamur/pull/1798) ([6336a14](https://github.com/productdevbook/hamur/commit/6336a14e59599e98657f0f9906bc1996257cd8b8))
  - Keep local layers under the app link - by [@productdevbook](https://github.com/productdevbook) in [#1797](https://github.com/productdevbook/hamur/pull/1797) ([aab4add](https://github.com/productdevbook/hamur/commit/aab4add88cd6c63e0ca3b2280877b043f78e5199))
  - Keep late render errors off the next page - by [@productdevbook](https://github.com/productdevbook) in [#1793](https://github.com/productdevbook/hamur/pull/1793) ([532adf7](https://github.com/productdevbook/hamur/commit/532adf771fa62166acd70789a04750cac926e60b))
  - Stop pending navigations when the navigator is destroyed - by [@productdevbook](https://github.com/productdevbook) in [#1792](https://github.com/productdevbook/hamur/pull/1792) ([3bc4fd4](https://github.com/productdevbook/hamur/commit/3bc4fd430d7e1ab6e68e5e7ffb650d261d5a0734))
  - Resolve virtual imports above a linked app - by [@productdevbook](https://github.com/productdevbook) in [#1790](https://github.com/productdevbook/hamur/pull/1790) ([8c41902](https://github.com/productdevbook/hamur/commit/8c419023307cb6fcfb61e1aa00ab2806de4d9559))
  - Apply the same file rules to CSS URLs with a query - by [@productdevbook](https://github.com/productdevbook) in [#1788](https://github.com/productdevbook/hamur/pull/1788) ([50ef3a8](https://github.com/productdevbook/hamur/commit/50ef3a87e5a7bee54c8ae464514f50157594b5e8))
  - Keep cached answers with a cookie private - by [@productdevbook](https://github.com/productdevbook) in [#1787](https://github.com/productdevbook/hamur/pull/1787) ([f9d0013](https://github.com/productdevbook/hamur/commit/f9d0013c6c8c8c3dfae1e8b3d21f06187f7326e4))
  - Keep required cache restrictions after beforeResponse - by [@productdevbook](https://github.com/productdevbook) in [#1786](https://github.com/productdevbook/hamur/pull/1786) ([153f395](https://github.com/productdevbook/hamur/commit/153f3958ec52c70c349fe080350e6aac3cebe2c4))
  - Answer private for a cached GET handler with a variant - by [@productdevbook](https://github.com/productdevbook) in [#1784](https://github.com/productdevbook/hamur/pull/1784) ([ef0c876](https://github.com/productdevbook/hamur/commit/ef0c8766667f767667e977a68ccb6636b8552722))
  - Send no CDN lifetime with a session header - by [@productdevbook](https://github.com/productdevbook) in [#1783](https://github.com/productdevbook/hamur/pull/1783) ([d857adb](https://github.com/productdevbook/hamur/commit/d857adb9c01e7349f80a76f7be0534e039a0b5b0))
  - Keep named files in sync after a dev watch restarts - by [@productdevbook](https://github.com/productdevbook) in [#1779](https://github.com/productdevbook/hamur/pull/1779) ([9154bb0](https://github.com/productdevbook/hamur/commit/9154bb02084176b8dd6e345c1a056b0f94c09cf0))
  - Omit file preconditions when checking for draft pages - by [@productdevbook](https://github.com/productdevbook) in [#1778](https://github.com/productdevbook/hamur/pull/1778) ([7562598](https://github.com/productdevbook/hamur/commit/7562598efaaad6be4146bb82eaf9521841c8dce7))
  - Keep writeHead headers when the status message is undefined - by [@productdevbook](https://github.com/productdevbook) in [#1777](https://github.com/productdevbook/hamur/pull/1777) ([5aac407](https://github.com/productdevbook/hamur/commit/5aac4070241d24517690f8074445a6c092f99594))
  - Ignore invalid file modification times - by [@productdevbook](https://github.com/productdevbook) in [#1776](https://github.com/productdevbook/hamur/pull/1776) ([c34d2b9](https://github.com/productdevbook/hamur/commit/c34d2b9a11f2a95013b63ab9046ac435ea05bae9))
  - Check file preconditions before revalidation and ranges - by [@productdevbook](https://github.com/productdevbook) in [#1775](https://github.com/productdevbook/hamur/pull/1775) ([0120e50](https://github.com/productdevbook/hamur/commit/0120e5004390942680d0aba71e7d5437d02a187e))
  - Serve registered Bun files through the file handler - by [@productdevbook](https://github.com/productdevbook) in [#1774](https://github.com/productdevbook/hamur/pull/1774) ([a2e07fc](https://github.com/productdevbook/hamur/commit/a2e07fc9f458c3c37deaf49ee7374398d6827044))
  - Omit cache headers on unsatisfiable file ranges - by [@productdevbook](https://github.com/productdevbook) in [#1773](https://github.com/productdevbook/hamur/pull/1773) ([956b53d](https://github.com/productdevbook/hamur/commit/956b53d55a4700f1ff602d529ca7e8ac309c9b8c))
  - Serve the requested bytes in static preview - by [@productdevbook](https://github.com/productdevbook) in [#1772](https://github.com/productdevbook/hamur/pull/1772) ([99aaafb](https://github.com/productdevbook/hamur/commit/99aaafb0243f175ee0d11277d76ea1a63b31a9c4))
  - Ignore content type parameters when encoding binary responses - by [@productdevbook](https://github.com/productdevbook) in [#1754](https://github.com/productdevbook/hamur/pull/1754) ([0e4dd76](https://github.com/productdevbook/hamur/commit/0e4dd76108114411aff65f8314b16a54548e9e6a))
  - Wait for empty Lambda responses to finish streaming - by [@productdevbook](https://github.com/productdevbook) in [#1752](https://github.com/productdevbook/hamur/pull/1752) ([125b02a](https://github.com/productdevbook/hamur/commit/125b02a80dd29a57e5f472a7a8bb25f7c6574740))
  - Keep repeated headers from Node middleware - by [@productdevbook](https://github.com/productdevbook) in [#1750](https://github.com/productdevbook/hamur/pull/1750) ([1ab3872](https://github.com/productdevbook/hamur/commit/1ab387242c31e3f7c991cac404ef82f370af9daf))
  - Give private and live cache answers one owner - by [@productdevbook](https://github.com/productdevbook) in [#1746](https://github.com/productdevbook/hamur/pull/1746) ([47f005d](https://github.com/productdevbook/hamur/commit/47f005d3401f19bdb6766dbb129116ae8d45acbd))
  - Release subscriptions cancelled while joining - by [@productdevbook](https://github.com/productdevbook) in [#1745](https://github.com/productdevbook/hamur/pull/1745) ([5a6d7c0](https://github.com/productdevbook/hamur/commit/5a6d7c047e6d1507f029744871380215b855098d))
  - Shut down every exporter when one throws - by [@productdevbook](https://github.com/productdevbook) in [#1743](https://github.com/productdevbook/hamur/pull/1743) ([b084a18](https://github.com/productdevbook/hamur/commit/b084a18c7d4e94f925a6b5370ec0c56f516c2fd2))
  - Freeze nested runtime data under a frozen parent - by [@productdevbook](https://github.com/productdevbook) in [#1742](https://github.com/productdevbook/hamur/pull/1742) ([373df8b](https://github.com/productdevbook/hamur/commit/373df8ba55f8e6a7ce129cdbd3ab36d8aab70f99))
  - Restart dev when a local config import changes - by [@productdevbook](https://github.com/productdevbook) in [#1741](https://github.com/productdevbook/hamur/pull/1741) ([4a645af](https://github.com/productdevbook/hamur/commit/4a645af7c9de310fb338f3c9e5675b75a2195aaa))
  - Name the layer that supplied an invalid config value - by [@productdevbook](https://github.com/productdevbook) in [#1740](https://github.com/productdevbook/hamur/pull/1740) ([316dbd5](https://github.com/productdevbook/hamur/commit/316dbd5c4589cee58d385476f43f931866418e29))
  - Let modules remove hooks by the original callback - by [@productdevbook](https://github.com/productdevbook) in [#1739](https://github.com/productdevbook/hamur/pull/1739) ([f809d79](https://github.com/productdevbook/hamur/commit/f809d7999a19e45781a530286593c79fc0768f7a))
  - Check public links before copying and serving files - by [@productdevbook](https://github.com/productdevbook) in [#1737](https://github.com/productdevbook/hamur/pull/1737) ([8716695](https://github.com/productdevbook/hamur/commit/8716695cd04e1ab965d03938519698625db89524))
  - Use checked entries for web and service workers - by [@productdevbook](https://github.com/productdevbook) in [#1735](https://github.com/productdevbook/hamur/pull/1735) ([e3dac8d](https://github.com/productdevbook/hamur/commit/e3dac8d7dbb53349a2ff52c263040d5656670b2b))
  - Use checked files for browser assets and script builds - by [@productdevbook](https://github.com/productdevbook) in [#1734](https://github.com/productdevbook/hamur/pull/1734) ([326bdad](https://github.com/productdevbook/hamur/commit/326bdad35cb64167e212d13ec0c492f242083c51))
  - Skip a late error page after navigator teardown - by [@productdevbook](https://github.com/productdevbook) in [#1727](https://github.com/productdevbook/hamur/pull/1727) ([cd8e7a8](https://github.com/productdevbook/hamur/commit/cd8e7a8acdf27c4b2c66a640fbe5d01aab05e389))
  - Notice removed pages when only their directory changes - by [@productdevbook](https://github.com/productdevbook) in [#1725](https://github.com/productdevbook/hamur/pull/1725) ([d21c9be](https://github.com/productdevbook/hamur/commit/d21c9be04fddd05c76d26fe719600537ebe7beab))
  - Release waiters when an async data run is cancelled - by [@productdevbook](https://github.com/productdevbook) in [#1724](https://github.com/productdevbook/hamur/pull/1724) ([2304a4d](https://github.com/productdevbook/hamur/commit/2304a4d5ea7bceaff2e444318aba3fb0030b7692))
  - Stop starting middleware after a request times out - by [@productdevbook](https://github.com/productdevbook) in [#1723](https://github.com/productdevbook/hamur/pull/1723) ([fba4ade](https://github.com/productdevbook/hamur/commit/fba4ade74f127b43b38feeda9b49555fc68b7240))
  - Expose the disconnect signal to Node middleware - by [@productdevbook](https://github.com/productdevbook) in [#1722](https://github.com/productdevbook/hamur/pull/1722) ([3fdc35f](https://github.com/productdevbook/hamur/commit/3fdc35fbfda282b44965667919c18bbd4c58e923))
  - Release event stream readers on cancellation and failure - by [@productdevbook](https://github.com/productdevbook) in [#1719](https://github.com/productdevbook/hamur/pull/1719) ([718793d](https://github.com/productdevbook/hamur/commit/718793d5e184379218aa707ff8af9c8f83bca3f0))
  - Keep the first query name intact on AWS and Vercel - by [@productdevbook](https://github.com/productdevbook) in [#1718](https://github.com/productdevbook/hamur/pull/1718) ([2ee15d2](https://github.com/productdevbook/hamur/commit/2ee15d228e8b35f18c2f7ad71f69cb36da711117))
  - Report rejected stream cleanup callbacks - by [@productdevbook](https://github.com/productdevbook) in [#1717](https://github.com/productdevbook/hamur/pull/1717) ([0e53ef1](https://github.com/productdevbook/hamur/commit/0e53ef1d1eff900cf31998cf4457649ed401758b))
  - Release an aborted fetch during retry cleanup - by [@productdevbook](https://github.com/productdevbook) in [#1716](https://github.com/productdevbook/hamur/pull/1716) ([1cbb807](https://github.com/productdevbook/hamur/commit/1cbb8074b4d27c9542b9a89c29b1cbd5898b7af8))
  - Finish paired metadata reads before closing storage - by [@productdevbook](https://github.com/productdevbook) in [#1714](https://github.com/productdevbook/hamur/pull/1714) ([386daa0](https://github.com/productdevbook/hamur/commit/386daa0551ef73af92714851b885ef771a7b689a))
  - Skip local fetch handlers when the call is already aborted - by [@productdevbook](https://github.com/productdevbook) in [#1713](https://github.com/productdevbook/hamur/pull/1713) ([1cb5117](https://github.com/productdevbook/hamur/commit/1cb5117d3c03be1463b9637322b27e6f5b42bce7))
  - Follow the app's case rule for dev access - by [@productdevbook](https://github.com/productdevbook) in [#1712](https://github.com/productdevbook/hamur/pull/1712) ([8cc034c](https://github.com/productdevbook/hamur/commit/8cc034cded70315fa966fde9c4c72bae55c24395))
  - Use the checked handler for each dev request - by [@productdevbook](https://github.com/productdevbook) in [#1711](https://github.com/productdevbook/hamur/pull/1711) ([20f106e](https://github.com/productdevbook/hamur/commit/20f106e1ac0a5a35d62f01be1fb89c1de96d0c8f))
  - Cancel unread Node request bodies - by [@productdevbook](https://github.com/productdevbook) in [#1630](https://github.com/productdevbook/hamur/pull/1630) ([557f0ec](https://github.com/productdevbook/hamur/commit/557f0ec8a9ac15c007ffba16d96f9d8d950b8019))
  - Check module template names before writing a batch - by [@productdevbook](https://github.com/productdevbook) in [#1651](https://github.com/productdevbook/hamur/pull/1651) ([ffb0b4f](https://github.com/productdevbook/hamur/commit/ffb0b4f9aff9eacfd037eb45a0b227998dc05a61))
  - Render HTML error messages as text - by [@productdevbook](https://github.com/productdevbook) in [#1649](https://github.com/productdevbook/hamur/pull/1649) ([cb60b23](https://github.com/productdevbook/hamur/commit/cb60b232146e610c8195eace37d7381b226f778d))
  - Require dev access by default under /_hamur/ - by [@productdevbook](https://github.com/productdevbook) in [#1648](https://github.com/productdevbook/hamur/pull/1648) ([ffe34ce](https://github.com/productdevbook/hamur/commit/ffe34ceca71ad03381ac1be7c31edd44a5df247f))
  - Use one visibility decision for each environment entry - by [@productdevbook](https://github.com/productdevbook) in [#1647](https://github.com/productdevbook/hamur/pull/1647) ([5d1dfd9](https://github.com/productdevbook/hamur/commit/5d1dfd9044595c272d5653331710e78b53000d76))
  - Check build directories and clean only named output - by [@productdevbook](https://github.com/productdevbook) in [#1646](https://github.com/productdevbook/hamur/pull/1646) ([142cbd6](https://github.com/productdevbook/hamur/commit/142cbd6ef2ccf829d32b1be60fd8b446e331db79))
  - Check files and imports in every browser script build - by [@productdevbook](https://github.com/productdevbook) in [#1645](https://github.com/productdevbook/hamur/pull/1645) ([7e31be6](https://github.com/productdevbook/hamur/commit/7e31be608834ca9652bac3a66340b531ec364b93))
  - Use normal script priority for client-only shells ([#1608](https://github.com/productdevbook/hamur/issues/1608)) - by [@productdevbook](https://github.com/productdevbook) in [#1636](https://github.com/productdevbook/hamur/pull/1636) ([21c1a6b](https://github.com/productdevbook/hamur/commit/21c1a6bbb1104ecc40f1f8b35ca4ae8fa6d404d7))
  - Read public assets in dev and standalone functions - by [@productdevbook](https://github.com/productdevbook) in [#1633](https://github.com/productdevbook/hamur/pull/1633) ([bd377c9](https://github.com/productdevbook/hamur/commit/bd377c9fd8fc047a0bdd886ca96abc923dd67a85))
  - Honor wildcard revalidation for public responses without validators - by [@productdevbook](https://github.com/productdevbook) in [#1598](https://github.com/productdevbook/hamur/pull/1598) ([d7372dd](https://github.com/productdevbook/hamur/commit/d7372ddf3c5e32caebb7f12c1bf0e1cd3c057617))
  - Fail open Node response streams on late middleware errors - by [@productdevbook](https://github.com/productdevbook) in [#1597](https://github.com/productdevbook/hamur/pull/1597) ([fb60801](https://github.com/productdevbook/hamur/commit/fb608012d506530e650aa7581e749c0fd33434c8))
  - Reject local fetches that wait for their own plugin setup - by [@productdevbook](https://github.com/productdevbook) in [#1589](https://github.com/productdevbook/hamur/pull/1589) ([96b4b64](https://github.com/productdevbook/hamur/commit/96b4b6411c685a97c0464dd6fdac13afa3f9c9a6))
  - Release development resources when startup fails - by [@productdevbook](https://github.com/productdevbook) in [#1587](https://github.com/productdevbook/hamur/pull/1587) ([3dbe62c](https://github.com/productdevbook/hamur/commit/3dbe62c3f245c163f1e3464ceee26fb9edd49089))
  - Serve consistent compressed static bytes after stale validation - by [@productdevbook](https://github.com/productdevbook) in [#1588](https://github.com/productdevbook/hamur/pull/1588) ([7ae65cf](https://github.com/productdevbook/hamur/commit/7ae65cf65c0ae4813e150a89b20997ff911981a8))
  - Finish storage watcher reads before driver disposal - by [@productdevbook](https://github.com/productdevbook) in [#1595](https://github.com/productdevbook/hamur/pull/1595) ([0e31625](https://github.com/productdevbook/hamur/commit/0e3162586f2a06284946b2bf4810159b24333d5c))
  - Serialize sibling module installations - by [@productdevbook](https://github.com/productdevbook) in [#1594](https://github.com/productdevbook/hamur/pull/1594) ([de05499](https://github.com/productdevbook/hamur/commit/de054992d2948c694b6d33758dd730aa9c2e419b))
  - Release clients waiting for a debounced save on dev shutdown - by [@productdevbook](https://github.com/productdevbook) in [#1596](https://github.com/productdevbook/hamur/pull/1596) ([c16bbfc](https://github.com/productdevbook/hamur/commit/c16bbfc0bfc81d0f6339fbedfce5c2e605bd11ab))
  - Release discarded response streams without delaying rewrites - by [@productdevbook](https://github.com/productdevbook) in [#1592](https://github.com/productdevbook/hamur/pull/1592) ([0d49284](https://github.com/productdevbook/hamur/commit/0d49284fc5fabd3ea93401275e6ae31386eae88f))
  - Close each Node middleware entry once - by [@productdevbook](https://github.com/productdevbook) in [#1585](https://github.com/productdevbook/hamur/pull/1585) ([ccf69ab](https://github.com/productdevbook/hamur/commit/ccf69ab7fdfbc82e684a404a222257f050eef6b6))
  - Stop stale storage watchers from receiving queued changes - by [@productdevbook](https://github.com/productdevbook) in [#1580](https://github.com/productdevbook/hamur/pull/1580) ([7f8af65](https://github.com/productdevbook/hamur/commit/7f8af6509e7df5a8ff3e6bdb245ff021c61f1919))
  - Drain EdgeOne work after stream cancellation finishes - by [@productdevbook](https://github.com/productdevbook) in [#1579](https://github.com/productdevbook/hamur/pull/1579) ([42057ac](https://github.com/productdevbook/hamur/commit/42057acde289e656c9be290ac3828568cffce7fd))
  - Prevent overlay storage from evicting deletion markers - by [@productdevbook](https://github.com/productdevbook) in [#1577](https://github.com/productdevbook/hamur/pull/1577) ([e4cc78a](https://github.com/productdevbook/hamur/commit/e4cc78aa4c00af800f985a4085f358fdf9bc3379))
  - Protect source directories during build cleanup - by [@productdevbook](https://github.com/productdevbook) in [#1576](https://github.com/productdevbook/hamur/pull/1576) ([aed6320](https://github.com/productdevbook/hamur/commit/aed6320c44a6cb33f1f48431f6fd76033a6fc45c))
  - Respect strict trailing slashes for prerendered pages - by [@productdevbook](https://github.com/productdevbook) in [#1575](https://github.com/productdevbook/hamur/pull/1575) ([7c5fecd](https://github.com/productdevbook/hamur/commit/7c5fecd6481ea34407907870b37e7844de749774))
  - Prevent duplicate platform dispatch and close stalled Node streams - by [@productdevbook](https://github.com/productdevbook) in [#1573](https://github.com/productdevbook/hamur/pull/1573) ([83bd399](https://github.com/productdevbook/hamur/commit/83bd399f44f0d80b0316079402f34ca0ce0f83b5))
  - Keep asset paths on the selected host - by [@productdevbook](https://github.com/productdevbook) in [#1570](https://github.com/productdevbook/hamur/pull/1570) ([2ae9aec](https://github.com/productdevbook/hamur/commit/2ae9aecf94ecadee14a5cc450e4c45a4c2b9b8dd))
  - Keep island module selection through the last payload write - by [@productdevbook](https://github.com/productdevbook) in [#1569](https://github.com/productdevbook/hamur/pull/1569) ([bc45841](https://github.com/productdevbook/hamur/commit/bc45841297a9055a653d6d86ad205133ce69b096))
  - Read page data from its JSON scripts - by [@productdevbook](https://github.com/productdevbook) in [#1568](https://github.com/productdevbook/hamur/pull/1568) ([631d5c0](https://github.com/productdevbook/hamur/commit/631d5c01429baea5a021e63d4d5e7858686aca5a))
  - Keep commas inside Markdown image URLs - by [@productdevbook](https://github.com/productdevbook) in [#1563](https://github.com/productdevbook/hamur/pull/1563) ([8602a65](https://github.com/productdevbook/hamur/commit/8602a652084a9d21be32506bb0f409317f6b7d28))
  - Expand title templates once - by [@productdevbook](https://github.com/productdevbook) in [#1560](https://github.com/productdevbook/hamur/pull/1560) ([5bdfbfd](https://github.com/productdevbook/hamur/commit/5bdfbfd9f99271c0cc8aa2a179e73547d3568b48))
  - Retain explicit log fields for string failures - by [@productdevbook](https://github.com/productdevbook) in [#1559](https://github.com/productdevbook/hamur/pull/1559) ([cdc6d0e](https://github.com/productdevbook/hamur/commit/cdc6d0ebd20bd333ce97cfadb102f7e863a78437))
  - Keep managed tags in document order after a patch - by [@productdevbook](https://github.com/productdevbook) in [#1558](https://github.com/productdevbook/hamur/pull/1558) ([6029f33](https://github.com/productdevbook/hamur/commit/6029f33a85784f46077eef614d9b26bcdfe4e870))
  - Match managed head tags as the browser parses them - by [@productdevbook](https://github.com/productdevbook) in [#1557](https://github.com/productdevbook/hamur/pull/1557) ([bca2c59](https://github.com/productdevbook/hamur/commit/bca2c59d3bac67c6c550116186f7d6027122c2e8))
  - Carry late module entries across shared and circular records - by [@productdevbook](https://github.com/productdevbook) in [#1556](https://github.com/productdevbook/hamur/pull/1556) ([b266154](https://github.com/productdevbook/hamur/commit/b266154b35acdeb294086efebef6d63367227b2d))
  - Share revived payload values through client startup - by [@productdevbook](https://github.com/productdevbook) in [#1555](https://github.com/productdevbook/hamur/pull/1555) ([f6bb459](https://github.com/productdevbook/hamur/commit/f6bb459645a2f92c78b689b4efe4abf95a30a71d))
  - Serialize a single snapshot of page data and component props - by [@productdevbook](https://github.com/productdevbook) in [#1554](https://github.com/productdevbook/hamur/pull/1554) ([d81362e](https://github.com/productdevbook/hamur/commit/d81362e37e5d4fa3a7367d533d665ac187c8d84f))
  - Hydrate error and redirect pages from their render - by [@productdevbook](https://github.com/productdevbook) in [#1553](https://github.com/productdevbook/hamur/pull/1553) ([b96af23](https://github.com/productdevbook/hamur/commit/b96af234b684acc536476db2cc667ac3f1152cf7))
  - Settle deferred HTML in every whole response - by [@productdevbook](https://github.com/productdevbook) in [#1552](https://github.com/productdevbook/hamur/pull/1552) ([49da3f7](https://github.com/productdevbook/hamur/commit/49da3f746d482e8f048e9320174096a64410d30a))
  - Keep cache headers for nonce pages with the function - by [@productdevbook](https://github.com/productdevbook) in [#1551](https://github.com/productdevbook/hamur/pull/1551) ([62b68a0](https://github.com/productdevbook/hamur/commit/62b68a0e8d6f375774f7088294ef8ac2ba26a42e))
  - Reserve Hamur markup in Markdown - by [@productdevbook](https://github.com/productdevbook) in [#1550](https://github.com/productdevbook/hamur/pull/1550) ([2c19ac1](https://github.com/productdevbook/hamur/commit/2c19ac1ff180b7b76dc5de7c84fe00ea6212283c))
  - Require a GraphQL limit measurement before execution - by [@productdevbook](https://github.com/productdevbook) in [#1539](https://github.com/productdevbook/hamur/pull/1539) ([718f759](https://github.com/productdevbook/hamur/commit/718f7597527b8809545c1fb61084aad5d42eed50))
  - Answer a refused subscription with its GraphQL error - by [@productdevbook](https://github.com/productdevbook) in [#1535](https://github.com/productdevbook/hamur/pull/1535) ([68e1546](https://github.com/productdevbook/hamur/commit/68e154679815244e546356cc4c316b890701b78e))
  - Report up to four locations for a GraphQL validation error - by [@productdevbook](https://github.com/productdevbook) in [#1534](https://github.com/productdevbook/hamur/pull/1534) ([50875d9](https://github.com/productdevbook/hamur/commit/50875d9d18028395e6db980227afc061ad8becee))
  - Answer a relative proxy target inside the app - by [@productdevbook](https://github.com/productdevbook) in [#1510](https://github.com/productdevbook/hamur/pull/1510) ([426199e](https://github.com/productdevbook/hamur/commit/426199edd2199a613c6d5a4e0adbab8c315d2d30))
  - Keep basicAuth credentials out of network proxy requests - by [@productdevbook](https://github.com/productdevbook) in [#1509](https://github.com/productdevbook/hamur/pull/1509) ([aeff9d1](https://github.com/productdevbook/hamur/commit/aeff9d10bf6683ecef85d0ed50859982143061dd))
  - Check form posts against the route's CORS origins - by [@productdevbook](https://github.com/productdevbook) in [#1508](https://github.com/productdevbook/hamur/pull/1508) ([3e9d9ce](https://github.com/productdevbook/hamur/commit/3e9d9cefa07275d7a2ef33cd7add008bb0f85e81))
  - Compare GraphQL input objects in any field order - by [@productdevbook](https://github.com/productdevbook) in [#1504](https://github.com/productdevbook/hamur/pull/1504) ([f83d98e](https://github.com/productdevbook/hamur/commit/f83d98e34082207ec2fdb4f35c01aa880101f6ad))
  - Build GraphQL scalar variable nodes once per execution - by [@productdevbook](https://github.com/productdevbook) in [#1503](https://github.com/productdevbook/hamur/pull/1503) ([2c9072d](https://github.com/productdevbook/hamur/commit/2c9072d8899ae32f6bc13c482d746d229200dbe0))
  - Shorten long GraphQL validation messages - by [@productdevbook](https://github.com/productdevbook) in [#1501](https://github.com/productdevbook/hamur/pull/1501) ([82f8a19](https://github.com/productdevbook/hamur/commit/82f8a19b6051d8bf678c7000af6a4cd728f787c0))
  - Report up to four locations for a GraphQL field error - by [@productdevbook](https://github.com/productdevbook) in [#1500](https://github.com/productdevbook/hamur/pull/1500) ([bcce8b9](https://github.com/productdevbook/hamur/commit/bcce8b95cf0ea4fb23b05e20b3d3ab6bbb26033c))
  - GraphQL variables with any legal name keep their value - by [@productdevbook](https://github.com/productdevbook) in [#1499](https://github.com/productdevbook/hamur/pull/1499) ([2c42242](https://github.com/productdevbook/hamur/commit/2c42242988d7ba8e8901baaa6ccc662d9c6a4f73))
  - Charge GraphQL interface fields at the highest resolver cost - by [@productdevbook](https://github.com/productdevbook) in [#1498](https://github.com/productdevbook/hamur/pull/1498) ([dc10def](https://github.com/productdevbook/hamur/commit/dc10defb5567c224344cba935ed4732665913871))
  - Limit GraphQL introspection to three nested lists - by [@productdevbook](https://github.com/productdevbook) in [#1497](https://github.com/productdevbook/hamur/pull/1497) ([43da8c7](https://github.com/productdevbook/hamur/commit/43da8c710d1beadbbce1923c8ceefae138bf6e50))
  - Measure GraphQL depth and aliases in one pass - by [@productdevbook](https://github.com/productdevbook) in [#1496](https://github.com/productdevbook/hamur/pull/1496) ([a647430](https://github.com/productdevbook/hamur/commit/a647430ed05eccef9c6fb317524efad0f8f537ef))
  - Share GraphQL variable uses across validation rules - by [@productdevbook](https://github.com/productdevbook) in [#1495](https://github.com/productdevbook/hamur/pull/1495) ([103105c](https://github.com/productdevbook/hamur/commit/103105c1535224e3ea120560f0dad0c4f9e80f61))
  - Reuse conditional GraphQL selections within a request - by [@productdevbook](https://github.com/productdevbook) in [#1494](https://github.com/productdevbook/hamur/pull/1494) ([38dd155](https://github.com/productdevbook/hamur/commit/38dd155329ef401baaadff0dbd677e4a565c445a))
  - Index GraphQL arguments and input fields by name - by [@productdevbook](https://github.com/productdevbook) in [#1493](https://github.com/productdevbook/hamur/pull/1493) ([6784c82](https://github.com/productdevbook/hamur/commit/6784c8268c5c9dec5c7cf4732e5d03e5e8700b76))
  - Group GraphQL directives once per location - by [@productdevbook](https://github.com/productdevbook) in [#1492](https://github.com/productdevbook/hamur/pull/1492) ([14bf571](https://github.com/productdevbook/hamur/commit/14bf5716394e69d0e4eb505e754d9f1bf08bf584))
  - Group GraphQL fields by response name during validation - by [@productdevbook](https://github.com/productdevbook) in [#1491](https://github.com/productdevbook/hamur/pull/1491) ([7c61ed7](https://github.com/productdevbook/hamur/commit/7c61ed7832b70005c3bddbe824ad6105120f07b0))
  - Keep guarded files out of the folder IIS serves - by [@productdevbook](https://github.com/productdevbook) in [#1479](https://github.com/productdevbook/hamur/pull/1479) ([a78f2a8](https://github.com/productdevbook/hamur/commit/a78f2a85ddeed892b5a7ccd58b58e39f1eb0707e))
  - Preserve empty request headers on Stormkit - by [@productdevbook](https://github.com/productdevbook) in [#1473](https://github.com/productdevbook/hamur/pull/1473) ([dcbfa3f](https://github.com/productdevbook/hamur/commit/dcbfa3f9fe87589a6875003725f727a9f4d689a4))
  - Read quoted parameters and weights consistently - by [@productdevbook](https://github.com/productdevbook) in [#1472](https://github.com/productdevbook/hamur/pull/1472) ([493fdb5](https://github.com/productdevbook/hamur/commit/493fdb5c3aa21e238a749d2a58689790fc5a249a))
  - Keep a leading question mark in fetch query names - by [@productdevbook](https://github.com/productdevbook) in [#1471](https://github.com/productdevbook/hamur/pull/1471) ([f734e50](https://github.com/productdevbook/hamur/commit/f734e50786ee665f6d704b9741d7489b61e91033))
  - Serve the requested bytes from compressed Bun routes - by [@productdevbook](https://github.com/productdevbook) in [#1470](https://github.com/productdevbook/hamur/pull/1470) ([2bb103f](https://github.com/productdevbook/hamur/commit/2bb103fa7265fe017a72cc346f4c6019cc0285ad))
  - Keep cache reads working when a storage tier cannot open - by [@productdevbook](https://github.com/productdevbook) in [#1461](https://github.com/productdevbook/hamur/pull/1461) ([dde6b6c](https://github.com/productdevbook/hamur/commit/dde6b6cc153f44f19292a9bfbc1a53ef13917379))
  - Reject GraphQL enum values reserved for introspection - by [@productdevbook](https://github.com/productdevbook) in [#1460](https://github.com/productdevbook/hamur/pull/1460) ([9a5a888](https://github.com/productdevbook/hamur/commit/9a5a888c14a43bb07fb3195bcf2e9302a59b1d2a))
  - Allow cancellation on the first pending task notification - by [@productdevbook](https://github.com/productdevbook) in [#1459](https://github.com/productdevbook/hamur/pull/1459) ([b22125b](https://github.com/productdevbook/hamur/commit/b22125b919e735eaeda215f3c16f48c31ce8ec8c))
  - Keep storage listeners with their mount across replacements - by [@productdevbook](https://github.com/productdevbook) in [#1458](https://github.com/productdevbook/hamur/pull/1458) ([71c39d7](https://github.com/productdevbook/hamur/commit/71c39d7ce14c5fc9e2a884d2b145971ec3e8e0ed))
  - Keep cleared cache entries from returning after a late read - by [@productdevbook](https://github.com/productdevbook) in [#1457](https://github.com/productdevbook/hamur/pull/1457) ([47614cc](https://github.com/productdevbook/hamur/commit/47614ccc8d21be9baba6d7201371c08d6c2d719f))
  - Run the same client middleware for page reads and direct calls - by [@productdevbook](https://github.com/productdevbook) in [#1456](https://github.com/productdevbook/hamur/pull/1456) ([1d08f46](https://github.com/productdevbook/hamur/commit/1d08f464f3086ac0d29b5bd0adbce9d2446579f1))
  - Keep navigation sizes in restored build reports - by [@productdevbook](https://github.com/productdevbook) in [#1455](https://github.com/productdevbook/hamur/pull/1455) ([ef57770](https://github.com/productdevbook/hamur/commit/ef57770755b900e6360d7d16b1cbff729ec27089))
  - Remove stale nested type declarations when a module stops adding them - by [@productdevbook](https://github.com/productdevbook) in [#1454](https://github.com/productdevbook/hamur/pull/1454) ([5296e37](https://github.com/productdevbook/hamur/commit/5296e37eda2723644035b320429816c11e5acb54))
  - Ignore quoted Errors declarations in page types - by [@productdevbook](https://github.com/productdevbook) in [#1453](https://github.com/productdevbook/hamur/pull/1453) ([6399fae](https://github.com/productdevbook/hamur/commit/6399faefcfea1809e09d5571b1ea7f8a9f143bb5))
  - Find pages and public files when prerendering has no paths - by [@productdevbook](https://github.com/productdevbook) in [#1452](https://github.com/productdevbook/hamur/pull/1452) ([e256891](https://github.com/productdevbook/hamur/commit/e2568911ee5869ccc79cca8b7b9061c4c5bf745f))
  - Keep rendering settings when a page rescan fails - by [@productdevbook](https://github.com/productdevbook) in [#1451](https://github.com/productdevbook/hamur/pull/1451) ([c7e38b2](https://github.com/productdevbook/hamur/commit/c7e38b2002ed6635dd1509c26bbed2ddb270ea29))
  - Cancel late response streams after an EdgeOne upload hits the size limit - by [@productdevbook](https://github.com/productdevbook) in [#1448](https://github.com/productdevbook/hamur/pull/1448) ([144caac](https://github.com/productdevbook/hamur/commit/144caac02d3bbb3ddfc007ec2daaca98f3543fc6))
  - Keep WebSockets open after a handled Node server error - by [@productdevbook](https://github.com/productdevbook) in [#1446](https://github.com/productdevbook/hamur/pull/1446) ([bc79a84](https://github.com/productdevbook/hamur/commit/bc79a840305d9fe1c36a1e63cad6f43f834b2862))
  - Remove the extra history listener left by an interrupted startup - by [@productdevbook](https://github.com/productdevbook) in [#1444](https://github.com/productdevbook/hamur/pull/1444) ([a3c085a](https://github.com/productdevbook/hamur/commit/a3c085afeb76ac58e8f17540b9b493db9d5638fc))
  - Stop late navigation loads from changing the URL after destroy - by [@productdevbook](https://github.com/productdevbook) in [#1443](https://github.com/productdevbook/hamur/pull/1443) ([09b5d15](https://github.com/productdevbook/hamur/commit/09b5d1562c0620250ba4a066628efbea6e47ecea))
  - Keep the current page hooks when a shallow update finishes late - by [@productdevbook](https://github.com/productdevbook) in [#1442](https://github.com/productdevbook/hamur/pull/1442) ([279c5d0](https://github.com/productdevbook/hamur/commit/279c5d0811be26e96e5683c02dd91899c8a40c2b))
  - Report a malformed devServer section as a config error - by [@productdevbook](https://github.com/productdevbook) in [#1439](https://github.com/productdevbook/hamur/pull/1439) ([25dd176](https://github.com/productdevbook/hamur/commit/25dd1762c7b2b193f286d13191406488daee8146))
  - Stop reporting processXenv as process.env in Next migrations - by [@productdevbook](https://github.com/productdevbook) in [#1438](https://github.com/productdevbook/hamur/pull/1438) ([7e303ef](https://github.com/productdevbook/hamur/commit/7e303eff17e96925db347ca6df0d219e795cb482))
  - Keep the run ID when retrying a task from another directory - by [@productdevbook](https://github.com/productdevbook) in [#1437](https://github.com/productdevbook/hamur/pull/1437) ([066ed24](https://github.com/productdevbook/hamur/commit/066ed243f242939bfe62d0ac73af437f9992f0bc))
- **@hamur/adapter-angular**:
  - Read Angular data once when the key and watch change together - by [@productdevbook](https://github.com/productdevbook) in [#1795](https://github.com/productdevbook/hamur/pull/1795) ([60506c0](https://github.com/productdevbook/hamur/commit/60506c07c4cf74ac261dcb62c34896ad3ab533ee))
  - Rebuild Angular templates and styles after external edits - by [@productdevbook](https://github.com/productdevbook) in [#1447](https://github.com/productdevbook/hamur/pull/1447) ([59ef765](https://github.com/productdevbook/hamur/commit/59ef7658dc56e1c434f48ae4edb220e8586c9d83))
- **@hamur/adapter-html**: Keep hot updates in HTML apps opened through a symlink - by [@productdevbook](https://github.com/productdevbook) in [#1463](https://github.com/productdevbook/hamur/pull/1463) ([7b76c74](https://github.com/productdevbook/hamur/commit/7b76c74f25f2d93ff87044bd8831e1bb4da4aa63))
- **@hamur/adapter-preact**: Keep sibling exports when Preact refresh wraps a component - by [@productdevbook](https://github.com/productdevbook) in [#1445](https://github.com/productdevbook/hamur/pull/1445) ([aebdf91](https://github.com/productdevbook/hamur/commit/aebdf91c9200554be5354ec6f0bd0aa831197e0d))
- **@hamur/adapter-qwik**: Optimize generated Qwik pages under linked folders - by [@productdevbook](https://github.com/productdevbook) in [#1791](https://github.com/productdevbook/hamur/pull/1791) ([8b53afe](https://github.com/productdevbook/hamur/commit/8b53afe61017685b20ef2002e551332299e0a038))
- **@hamur/adapter-react**: Keep the SPA loader until the first page is in the document ([#1607](https://github.com/productdevbook/hamur/issues/1607)) - by [@productdevbook](https://github.com/productdevbook) in [#1635](https://github.com/productdevbook/hamur/pull/1635) ([f261495](https://github.com/productdevbook/hamur/commit/f26149541fa6d9da90c5e469775786d4b23748f3))
- **@hamur/adapter-solid**: Follow changes to form actions in Solid and Svelte - by [@productdevbook](https://github.com/productdevbook) in [#1796](https://github.com/productdevbook/hamur/pull/1796) ([f880855](https://github.com/productdevbook/hamur/commit/f880855d4615fa3e484eac519fceede7bbe2bf4a))
- **@hamur/blob**:
  - Close blob source files on read errors - by [@productdevbook](https://github.com/productdevbook) in [#1518](https://github.com/productdevbook/hamur/pull/1518) ([ae51d85](https://github.com/productdevbook/hamur/commit/ae51d85bb539a8a699957bead430ceb37577c706))
  - Preserve leading characters in blob list cursors - by [@productdevbook](https://github.com/productdevbook) in [#1516](https://github.com/productdevbook/hamur/pull/1516) ([bdc0eae](https://github.com/productdevbook/hamur/commit/bdc0eae25c883ed8b1873f8a465b7a635c9111cf))
  - Delete blob metadata before retiring its contents - by [@productdevbook](https://github.com/productdevbook) in [#1514](https://github.com/productdevbook/hamur/pull/1514) ([9bc077a](https://github.com/productdevbook/hamur/commit/9bc077abfdc2da8dffd5b5694a704f903147ab03))
  - Release blob streams when a remote upload fails - by [@productdevbook](https://github.com/productdevbook) in [#1513](https://github.com/productdevbook/hamur/pull/1513) ([243351f](https://github.com/productdevbook/hamur/commit/243351f95cb142c7fbb61621e1d76f59e37eeb15))
- **@hamur/cms**:
  - Check integer multiples exactly in CMS schemas - by [@productdevbook](https://github.com/productdevbook) in [#1487](https://github.com/productdevbook/hamur/pull/1487) ([680ebac](https://github.com/productdevbook/hamur/commit/680ebacfaebc4b51d3f06fde9e92e026c184c47d))
  - Reserve publishing columns in new CMS schemas - by [@productdevbook](https://github.com/productdevbook) in [#1483](https://github.com/productdevbook/hamur/pull/1483) ([08ed66b](https://github.com/productdevbook/hamur/commit/08ed66bc896d1bd882c9be07ca9e725a549f2174))
  - Keep CMS pagination and selection with the displayed rows - by [@productdevbook](https://github.com/productdevbook) in [#1482](https://github.com/productdevbook/hamur/pull/1482) ([fff1e86](https://github.com/productdevbook/hamur/commit/fff1e86accf54dfe538eea8065da31146969ee56))
  - Preserve absent fields when editing CMS entries - by [@productdevbook](https://github.com/productdevbook) in [#1481](https://github.com/productdevbook/hamur/pull/1481) ([6f8b65b](https://github.com/productdevbook/hamur/commit/6f8b65bd3d33d03063802477bb50a056720efd01))
- **@hamur/db**:
  - Apply migrations from module folders created during dev - by [@productdevbook](https://github.com/productdevbook) in [#1781](https://github.com/productdevbook/hamur/pull/1781) ([76eeaf1](https://github.com/productdevbook/hamur/commit/76eeaf163dc072626b3778b75bcf81b8e9ee296d))
  - List SQLite user tables with names starting with sqlite - by [@productdevbook](https://github.com/productdevbook) in [#1522](https://github.com/productdevbook/hamur/pull/1522) ([d523fcc](https://github.com/productdevbook/hamur/commit/d523fcc6c06493b827dfd48d1e72a04df18f99f5))
  - Keep pagination results tied to the submitted settings - by [@productdevbook](https://github.com/productdevbook) in [#1519](https://github.com/productdevbook/hamur/pull/1519) ([3ae0625](https://github.com/productdevbook/hamur/commit/3ae0625b36be69c0bd03b35109ca05bc892eefdd))
  - Run a devtools SQL statement once - by [@productdevbook](https://github.com/productdevbook) in [#1517](https://github.com/productdevbook/hamur/pull/1517) ([1d1b99c](https://github.com/productdevbook/hamur/commit/1d1b99cdc0f3f21a6f35361dc97f434ba91f362b))
  - Keep a database registered until close starts - by [@productdevbook](https://github.com/productdevbook) in [#1515](https://github.com/productdevbook/hamur/pull/1515) ([7cd1afa](https://github.com/productdevbook/hamur/commit/7cd1afa116b75be1d59616bc1b4906bc924d34ee))
  - Track transactions separately for each database - by [@productdevbook](https://github.com/productdevbook) in [#1512](https://github.com/productdevbook/hamur/pull/1512) ([a94fb01](https://github.com/productdevbook/hamur/commit/a94fb014c6904c3d56cbeed3c82fbb58df90a780))
  - Keep each batch statement with its values - by [@productdevbook](https://github.com/productdevbook) in [#1511](https://github.com/productdevbook/hamur/pull/1511) ([f26d473](https://github.com/productdevbook/hamur/commit/f26d473fa14144d4f30acabbb84cc46cc00645e0))
- **@hamur/devtools**:
  - Read the opening tab's router when a detached panel row is clicked - by [@productdevbook](https://github.com/productdevbook) in [#1748](https://github.com/productdevbook/hamur/pull/1748) ([1901eab](https://github.com/productdevbook/hamur/commit/1901eabbcb389fbf6d3019fe266994c3a57d8ac6))
  - Connect a detached devtools panel to its opening tab - by [@productdevbook](https://github.com/productdevbook) in [#1484](https://github.com/productdevbook/hamur/pull/1484) ([7b421dd](https://github.com/productdevbook/hamur/commit/7b421ddf417af02adfb34e3f021e51257177664f))
- **@hamur/i18n**:
  - Match exact plural cases with the original bigint - by [@productdevbook](https://github.com/productdevbook) in [#1488](https://github.com/productdevbook/hamur/pull/1488) ([69352ca](https://github.com/productdevbook/hamur/commit/69352cabcc605f7338f52eb84645a1a1f57c71c3))
  - Keep the latest locale choice when message loads overlap - by [@productdevbook](https://github.com/productdevbook) in [#1485](https://github.com/productdevbook/hamur/pull/1485) ([1bac455](https://github.com/productdevbook/hamur/commit/1bac455e35a6b8a4b80ee6f472d6eefdc25bc283))
- **@hamur/icon**: Give customized CSS icons their own drawing and size - by [@productdevbook](https://github.com/productdevbook) in [#1564](https://github.com/productdevbook/hamur/pull/1564) ([f1023b8](https://github.com/productdevbook/hamur/commit/f1023b8e724117e8baae2f5a332807ad348b091f))
- **@hamur/image**:
  - Keep local image paths inside their source directory - by [@productdevbook](https://github.com/productdevbook) in [#1545](https://github.com/productdevbook/hamur/pull/1545) ([3bedc75](https://github.com/productdevbook/hamur/commit/3bedc75bf470de8df0ebafeede20c71f232c9fc7))
  - Keep remote image transforms out of fragments - by [@productdevbook](https://github.com/productdevbook) in [#1544](https://github.com/productdevbook/hamur/pull/1544) ([5d89246](https://github.com/productdevbook/hamur/commit/5d89246c56f880d548e4e4623c57a95d8916f453))
  - Keep each image URL together in srcset - by [@productdevbook](https://github.com/productdevbook) in [#1543](https://github.com/productdevbook/hamur/pull/1543) ([eb272b0](https://github.com/productdevbook/hamur/commit/eb272b0c9de27f78e8d58c6f35611f34ade0bce2))
  - Escape local file names in imgproxy URLs - by [@productdevbook](https://github.com/productdevbook) in [#1542](https://github.com/productdevbook/hamur/pull/1542) ([ddf9480](https://github.com/productdevbook/hamur/commit/ddf94808e1c06af9c5c08b9884f2bb3a77087899))
  - Keep image aliases within their target - by [@productdevbook](https://github.com/productdevbook) in [#1541](https://github.com/productdevbook/hamur/pull/1541) ([5234a89](https://github.com/productdevbook/hamur/commit/5234a899d94f9cc15d400f5e7d76386b990248d7))
  - Write anchored image patterns for Vercel - by [@productdevbook](https://github.com/productdevbook) in [#1532](https://github.com/productdevbook/hamur/pull/1532) ([464582d](https://github.com/productdevbook/hamur/commit/464582d371b4e59abd464dab242f8cc480faa0f7))
  - Bound image transforms and give cached variants a lifetime - by [@productdevbook](https://github.com/productdevbook) in [#1524](https://github.com/productdevbook/hamur/pull/1524) ([0220536](https://github.com/productdevbook/hamur/commit/0220536c372aa8e3fb28514c5a2b403d82697c40))
  - Match image domain wildcards within hostname labels - by [@productdevbook](https://github.com/productdevbook) in [#1523](https://github.com/productdevbook/hamur/pull/1523) ([7eee148](https://github.com/productdevbook/hamur/commit/7eee1487f8056f35dcfe404801019e374dfd2dec))
  - Keep automatic image widths within the built-in provider’s limit - by [@productdevbook](https://github.com/productdevbook) in [#1486](https://github.com/productdevbook/hamur/pull/1486) ([9d06def](https://github.com/productdevbook/hamur/commit/9d06def4d54c2b4275dabe445a6fcaceba1b98a1))
  - Cache each remote image under the version fetched for it - by [@productdevbook](https://github.com/productdevbook) in [#1480](https://github.com/productdevbook/hamur/pull/1480) ([48aef4a](https://github.com/productdevbook/hamur/commit/48aef4a30de8f195b71ae0c077f1d5c65be4cbf7))
- **@hamur/mail**:
  - Report new mail through the dev watcher - by [@productdevbook](https://github.com/productdevbook) in [#1780](https://github.com/productdevbook/hamur/pull/1780) ([78a662d](https://github.com/productdevbook/hamur/commit/78a662dc6cef4543bce3eae02c7958d6c3fe4d03))
  - Keep mail text spacing through anchors without a destination - by [@productdevbook](https://github.com/productdevbook) in [#1565](https://github.com/productdevbook/hamur/pull/1565) ([c3c33cd](https://github.com/productdevbook/hamur/commit/c3c33cdb95536f340366137cdd53ea36d279eef3))
- **@hamur/og-image**:
  - Name images for the literal index route separately - by [@productdevbook](https://github.com/productdevbook) in [#1566](https://github.com/productdevbook/hamur/pull/1566) ([a76242c](https://github.com/productdevbook/hamur/commit/a76242c27191a966a776d92ef41c8369465a354f))
  - Write template attributes as XHTML in SVG images - by [@productdevbook](https://github.com/productdevbook) in [#1562](https://github.com/productdevbook/hamur/pull/1562) ([14e14fa](https://github.com/productdevbook/hamur/commit/14e14faf60eee7ec3723f7394e22e99dfe7978ff))
- **@hamur/polar**:
  - Describe Polar quantities and fixed prices accurately - by [@productdevbook](https://github.com/productdevbook) in [#1521](https://github.com/productdevbook/hamur/pull/1521) ([02b8baf](https://github.com/productdevbook/hamur/commit/02b8bafbbff2114cf5e2ede38f53add0c2d2187b))
  - Report successful Polar product webhooks as processed - by [@productdevbook](https://github.com/productdevbook) in [#1520](https://github.com/productdevbook/hamur/pull/1520) ([ba2af53](https://github.com/productdevbook/hamur/commit/ba2af53cd10fb34cdbe94331253609e76840700b))
- **@hamur/pwa**: Size maskable icons for their manifest outputs - by [@productdevbook](https://github.com/productdevbook) in [#1489](https://github.com/productdevbook/hamur/pull/1489) ([9b7560a](https://github.com/productdevbook/hamur/commit/9b7560a188de63f108b3162c15be492a7523357f))
- **@hamur/starters**: Check the account address before sign-in and mail - by [@productdevbook](https://github.com/productdevbook) in [#1621](https://github.com/productdevbook/hamur/pull/1621) ([cef8ecb](https://github.com/productdevbook/hamur/commit/cef8ecb4b30bbb543a8e0e440c93c9e29f85c198))

### 🏎 Performance

- Run only the UI tests a change can affect - by [@productdevbook](https://github.com/productdevbook) in [#1789](https://github.com/productdevbook/hamur/pull/1789) ([7f2c57f](https://github.com/productdevbook/hamur/commit/7f2c57feb2e27068b866f115f34204ffcc440568))
- Run the UI jsdom suites with eight workers and defer the site checks - by [@productdevbook](https://github.com/productdevbook) in [#1707](https://github.com/productdevbook/hamur/pull/1707) ([48fbf29](https://github.com/productdevbook/hamur/commit/48fbf29f73f57ea83aa243d06e8fd3fc29cfdea9))
- **hamur**:
  - Create the tag counters of a cache fill 16 at a time - by [@productdevbook](https://github.com/productdevbook) in [#1813](https://github.com/productdevbook/hamur/pull/1813) ([0c9c222](https://github.com/productdevbook/hamur/commit/0c9c222dc5f281a6431722fdcb53f5d1bc21bdb2))
  - Compress a public file once on the bun and node presets - by [@productdevbook](https://github.com/productdevbook) in [#1811](https://github.com/productdevbook/hamur/pull/1811) ([e1d0d82](https://github.com/productdevbook/hamur/commit/e1d0d82efae112e6f095256969c044d54e23cb69))
- **@hamur/adapter-react**: Render a React page of many useAsyncData calls once per wait, not once per call - by [@productdevbook](https://github.com/productdevbook) in [#1818](https://github.com/productdevbook/hamur/pull/1818) ([204ccf9](https://github.com/productdevbook/hamur/commit/204ccf9f122cd709333d2b6214be3bd1c6dc160b))
- **@hamur/cms**: Read CMS admin lists, the dashboard and the trash in index order - by [@productdevbook](https://github.com/productdevbook) in [#1815](https://github.com/productdevbook/hamur/pull/1815) ([a381fd6](https://github.com/productdevbook/hamur/commit/a381fd6dd436a8ee8f584e812b4f51fcfba88cd1))
- **@hamur/content**: Index content entries by path and keep sorted copies for repeated queries - by [@productdevbook](https://github.com/productdevbook) in [#1812](https://github.com/productdevbook/hamur/pull/1812) ([61d193d](https://github.com/productdevbook/hamur/commit/61d193d23cfaf2069d358436e3d1e529b4dd1a76))
- **@hamur/db**:
  - Let an index start a deep cursorQuery page where NULLs come first - by [@productdevbook](https://github.com/productdevbook) in [#1809](https://github.com/productdevbook/hamur/pull/1809) ([6f711be](https://github.com/productdevbook/hamur/commit/6f711bee94b15f8ac69cf179b2b01be907eb79b7))
  - List and clear a SQLite storage prefix through the primary key - by [@productdevbook](https://github.com/productdevbook) in [#1810](https://github.com/productdevbook/hamur/pull/1810) ([cda5f45](https://github.com/productdevbook/hamur/commit/cda5f4543b108d99da07175cdd187fa57c0e8204))
- **@hamur/notifications**: Index the unread rows of the documented inbox table - by [@productdevbook](https://github.com/productdevbook) in [#1808](https://github.com/productdevbook/hamur/pull/1808) ([61c1f01](https://github.com/productdevbook/hamur/commit/61c1f0125a47721865a6b785fe2c21df80691d7e))
- **@hamur/og-image**: Share one render among concurrent requests for an image - by [@productdevbook](https://github.com/productdevbook) in [#1814](https://github.com/productdevbook/hamur/pull/1814) ([e4e7efa](https://github.com/productdevbook/hamur/commit/e4e7efab44f2a73c7367976ae36426e4a447decd))

### 💅 Refactors

- **hamur**:
  - Stop waking the Bun dev bundler after saves - by [@productdevbook](https://github.com/productdevbook) in [#1800](https://github.com/productdevbook/hamur/pull/1800) ([9d7a007](https://github.com/productdevbook/hamur/commit/9d7a007759fa3f394c481b0fc11bc02822e0cfa4))
  - Share render completion across navigations and boundaries - by [@productdevbook](https://github.com/productdevbook) in [#1794](https://github.com/productdevbook/hamur/pull/1794) ([808bd1a](https://github.com/productdevbook/hamur/commit/808bd1a64e29ec58e57838be05b7514110d82db8))
  - Use one reason to set private cache headers - by [@productdevbook](https://github.com/productdevbook) in [#1785](https://github.com/productdevbook/hamur/pull/1785) ([d576069](https://github.com/productdevbook/hamur/commit/d576069c7dd7458839019568a8c37ea3f09fc8f0))
  - Reuse the merged config when reading explicit settings - by [@productdevbook](https://github.com/productdevbook) in [#1738](https://github.com/productdevbook/hamur/pull/1738) ([dc850c3](https://github.com/productdevbook/hamur/commit/dc850c39bf1f8a15e2f0e7dfc9010290111b2e1b))
  - Keep proxy targets and forwarding together - by [@productdevbook](https://github.com/productdevbook) in [#1571](https://github.com/productdevbook/hamur/pull/1571) ([fb687aa](https://github.com/productdevbook/hamur/commit/fb687aa63e82a9320667da861b27d9dd9c989a56))
  - Select document scripts with their policy sources - by [@productdevbook](https://github.com/productdevbook) in [#1561](https://github.com/productdevbook/hamur/pull/1561) ([1524c50](https://github.com/productdevbook/hamur/commit/1524c506481d26119e9a057c93ec244ea8460918))
  - Skip GraphQL suggestions outside the length threshold - by [@productdevbook](https://github.com/productdevbook) in [#1502](https://github.com/productdevbook/hamur/pull/1502) ([1d3dc1e](https://github.com/productdevbook/hamur/commit/1d3dc1e9d35ce50736f6ed944319f441e2a9a8f8))
  - Share endpoint token and request parsing - by [@productdevbook](https://github.com/productdevbook) in [#1478](https://github.com/productdevbook/hamur/pull/1478) ([a4331b3](https://github.com/productdevbook/hamur/commit/a4331b325dc38d4345f9b61b5833be6eefd1c448))
  - Keep one body read state on the event - by [@productdevbook](https://github.com/productdevbook) in [#1477](https://github.com/productdevbook/hamur/pull/1477) ([adea155](https://github.com/productdevbook/hamur/commit/adea155f480ca2e922f4820ac9407027adba5a36))
  - Decode path segments once for routing decisions - by [@productdevbook](https://github.com/productdevbook) in [#1476](https://github.com/productdevbook/hamur/pull/1476) ([e0e78aa](https://github.com/productdevbook/hamur/commit/e0e78aacb605a0a27893d1042c34c05c6198e08c))
  - Use URLSearchParams for route and page queries - by [@productdevbook](https://github.com/productdevbook) in [#1474](https://github.com/productdevbook/hamur/pull/1474) ([cf04101](https://github.com/productdevbook/hamur/commit/cf04101293c6c12526b92ef1afd3e8f210efdd5e))
  - Collect large bundles between build passes - by [@productdevbook](https://github.com/productdevbook) in [#1450](https://github.com/productdevbook/hamur/pull/1450) ([735f2ba](https://github.com/productdevbook/hamur/commit/735f2ba92cd46be767b015f17b965bb2c334e9c4))
  - Share prerender decisions between pages and their queries - by [@productdevbook](https://github.com/productdevbook) in [#1436](https://github.com/productdevbook/hamur/pull/1436) ([6c6936f](https://github.com/productdevbook/hamur/commit/6c6936f4afb63f4d5e2adc6d5f68fb568b1e2d96))
  - Simplify chunk imports, build measurements and Markdown headings - by [@productdevbook](https://github.com/productdevbook) in [#1435](https://github.com/productdevbook/hamur/pull/1435) ([b8a88bc](https://github.com/productdevbook/hamur/commit/b8a88bcc6c2d84b56b05e83fac21cbbeea8d3e5e))
  - Reuse page and server source within each build pass - by [@productdevbook](https://github.com/productdevbook) in [#1434](https://github.com/productdevbook/hamur/pull/1434) ([97621ea](https://github.com/productdevbook/hamur/commit/97621ea6c1466994914ce3a95517506e74ec3281))
  - Simplify redirects, blocked history moves and page reads - by [@productdevbook](https://github.com/productdevbook) in [#1433](https://github.com/productdevbook/hamur/pull/1433) ([22912b4](https://github.com/productdevbook/hamur/commit/22912b4077ede46d103f54114f5d28dbd762e4eb))
  - Give the request body cap its own overflow signal - by [@productdevbook](https://github.com/productdevbook) in [#1432](https://github.com/productdevbook/hamur/pull/1432) ([7c0d9c2](https://github.com/productdevbook/hamur/commit/7c0d9c2f271f0a199c9f41814a6e2feabb2c34ff))
  - Simplify module commands, config validation, test builds and logging - by [@productdevbook](https://github.com/productdevbook) in [#1430](https://github.com/productdevbook/hamur/pull/1430) ([c239c46](https://github.com/productdevbook/hamur/commit/c239c46bd80163ef5c6f3f3ecb6934dfbd348b6a))
  - Simplify GraphQL schema checks, selection lookup and Cedar evaluation - by [@productdevbook](https://github.com/productdevbook) in [#1429](https://github.com/productdevbook/hamur/pull/1429) ([264f92b](https://github.com/productdevbook/hamur/commit/264f92b288e22c355639d3d06ddea5ef4bd93e2d))
  - Make migration decisions easier to follow - by [@productdevbook](https://github.com/productdevbook) in [#1427](https://github.com/productdevbook/hamur/pull/1427) ([86ebde7](https://github.com/productdevbook/hamur/commit/86ebde7d010875d47dff172b386f402c01a5aa8e))
  - Simplify page reads, startup decisions and head rendering - by [@productdevbook](https://github.com/productdevbook) in [#1426](https://github.com/productdevbook/hamur/pull/1426) ([5d78809](https://github.com/productdevbook/hamur/commit/5d788097b41f5637ef061d4f584682df78d0b810))
  - Share session methods and simplify server request handling - by [@productdevbook](https://github.com/productdevbook) in [#1425](https://github.com/productdevbook/hamur/pull/1425) ([79a5509](https://github.com/productdevbook/hamur/commit/79a5509408a64afd9c1c086fe45733d6322bd15a))
  - Simplify how hosts route requests and finish background work - by [@productdevbook](https://github.com/productdevbook) in [#1424](https://github.com/productdevbook/hamur/pull/1424) ([5389dca](https://github.com/productdevbook/hamur/commit/5389dcad565ee77946194510f5079c6284ee1627))
  - Simplify how the dev server handles saves and retires workers - by [@productdevbook](https://github.com/productdevbook) in [#1423](https://github.com/productdevbook/hamur/pull/1423) ([7c3224a](https://github.com/productdevbook/hamur/commit/7c3224a50229c658bd90080d0a14f20258b77cd2))
  - Share page discovery between startup and dev - by [@productdevbook](https://github.com/productdevbook) in [#1422](https://github.com/productdevbook/hamur/pull/1422) ([d453962](https://github.com/productdevbook/hamur/commit/d4539623f105ddf0a5172deaedcdc4d99af7c915))
  - Give navigation one source for route parameters and adapter updates - by [@productdevbook](https://github.com/productdevbook) in [#1421](https://github.com/productdevbook/hamur/pull/1421) ([57a492e](https://github.com/productdevbook/hamur/commit/57a492ea2314d21412f64af57379881b9b94035a))
  - Make cache lookups easier to follow - by [@productdevbook](https://github.com/productdevbook) in [#1420](https://github.com/productdevbook/hamur/pull/1420) ([a799d37](https://github.com/productdevbook/hamur/commit/a799d374d81cfc9387252c8b66aca7a3af95ac39))
- **@hamur/adapter-html**: Share the HTML adapter’s attribute writer - by [@productdevbook](https://github.com/productdevbook) in [#1567](https://github.com/productdevbook/hamur/pull/1567) ([29cb7e0](https://github.com/productdevbook/hamur/commit/29cb7e07258b57345c53e8e9de8ba307c928772e))
- **@hamur/adapter-solid**: Share adapter build rules and make Cloudflare queue failures explicit - by [@productdevbook](https://github.com/productdevbook) in [#1431](https://github.com/productdevbook/hamur/pull/1431) ([9dd0dd7](https://github.com/productdevbook/hamur/commit/9dd0dd75f48c7d7183c2dcc2135263c3a8b6f757))
- **@hamur/auth**: Share the tenant and storage checks for credentials - by [@productdevbook](https://github.com/productdevbook) in [#1622](https://github.com/productdevbook/hamur/pull/1622) ([d60c7a8](https://github.com/productdevbook/hamur/commit/d60c7a894bbc14fcfd7caf49b65dc7e5f7dfa719))
- **@hamur/cms**:
  - Keep CMS export placement with each site table - by [@productdevbook](https://github.com/productdevbook) in [#1531](https://github.com/productdevbook/hamur/pull/1531) ([b408c6b](https://github.com/productdevbook/hamur/commit/b408c6b11c15e9f28d3dc1bca86c37413a25bd3b))
  - Keep the CMS media copy id with the checked bytes - by [@productdevbook](https://github.com/productdevbook) in [#1530](https://github.com/productdevbook/hamur/pull/1530) ([6d96aab](https://github.com/productdevbook/hamur/commit/6d96aabe6e0bc8120322df866a428ff31b599bfd))
  - Decode CMS entry paths once per request - by [@productdevbook](https://github.com/productdevbook) in [#1529](https://github.com/productdevbook/hamur/pull/1529) ([6e37110](https://github.com/productdevbook/hamur/commit/6e37110420eecbed0bf15248739ec1e72d1a3d4a))
  - Read CMS build collections in one place - by [@productdevbook](https://github.com/productdevbook) in [#1528](https://github.com/productdevbook/hamur/pull/1528) ([6850e8c](https://github.com/productdevbook/hamur/commit/6850e8c5025fc95126c47a62ebc8c4ec2d31e563))
  - Keep CMS draft decisions together - by [@productdevbook](https://github.com/productdevbook) in [#1527](https://github.com/productdevbook/hamur/pull/1527) ([3b480c6](https://github.com/productdevbook/hamur/commit/3b480c6858de47d534e21eb9dbec390f9b94934b))
  - Bind CMS reads and writes with the same SQL functions - by [@productdevbook](https://github.com/productdevbook) in [#1526](https://github.com/productdevbook/hamur/pull/1526) ([fae61d7](https://github.com/productdevbook/hamur/commit/fae61d778b5981b3b1e27df8aa4098069b03e068))
  - Share CMS entry changes across callers - by [@productdevbook](https://github.com/productdevbook) in [#1525](https://github.com/productdevbook/hamur/pull/1525) ([2aa6362](https://github.com/productdevbook/hamur/commit/2aa6362a65c15e6c70b47791a6b75ec42464d197))

### 📖 Documentation

- List every UI package with its downloads and npmx link - by [@productdevbook](https://github.com/productdevbook) in [#1829](https://github.com/productdevbook/hamur/pull/1829) ([0ce71f4](https://github.com/productdevbook/hamur/commit/0ce71f4bd4e4901e9c3badd57f15cf46293925a4))
- Add today's benchmark run - by [@github-actions[bot]](https://github.com/github-actions[bot]) ([b94d56a](https://github.com/productdevbook/hamur/commit/b94d56a5362d11b867f1b32445f84a34866e24a1))
- Clarify when tag revalidation rules out stale answers - by [@productdevbook](https://github.com/productdevbook) in [#1715](https://github.com/productdevbook/hamur/pull/1715) ([c5ff47e](https://github.com/productdevbook/hamur/commit/c5ff47e75e07ce0a5acf7f038dd4f13cb1068291))
- Add today's benchmark run - by [@github-actions[bot]](https://github.com/github-actions[bot]) ([7802704](https://github.com/productdevbook/hamur/commit/7802704ef6c7ebe46828ef3a04dfcc5908de21c2))
- Add today's benchmark run - by [@github-actions[bot]](https://github.com/github-actions[bot]) ([eadd130](https://github.com/productdevbook/hamur/commit/eadd1308daa8121d0bc0bdbb2ebf6014223ce8be))
- Add today's benchmark run - by [@github-actions[bot]](https://github.com/github-actions[bot]) ([b68a570](https://github.com/productdevbook/hamur/commit/b68a5708dd33d2f3219b00f57ab46ee5a336f621))
- **@hamur/auth**: Take the account from the session when a passkey is added - by [@productdevbook](https://github.com/productdevbook) in [#1464](https://github.com/productdevbook/hamur/pull/1464) ([537b59f](https://github.com/productdevbook/hamur/commit/537b59f5015c1518319a44f9c8da13673380e174))

The UI libraries have their own release notes: [UI v0.9.2](https://github.com/productdevbook/hamur/releases/tag/ui-v0.9.2), [UI v0.9.1](https://github.com/productdevbook/hamur/releases/tag/ui-v0.9.1).

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.8.3...v0.8.4)

## 0.8.3 (2026-12-27)

The server now answers each request with plain functions that run in order. Your app receives the same requests and its callbacks run in the same order. Nothing in the public API is removed.

- **Page streams.** If a `render:html` hook throws, Hamur cancels the unused stream, including on an error page.
- **Node uploads.** When an upload exceeds the body limit, the server sends 413 and cancels any response body the handler returns later.
- **Development warnings.** Each warning history keeps up to 256 entries. A warning can appear again once it falls out of the history.
- **Middleware.** When middleware replaces the result of `next()`, Hamur sends `Cache-Control: private, no-store` if `next()` was still running or the answer sets a cookie.

**Upgrading:** run `hamur upgrade`, then `hamur build`.

- **Move the packages together.** The 0.8.3 adapters need `hamur` 0.8.3. `hamur upgrade` updates both.
- **Check middleware responses you expect to cache.** Returning the result of `next()` or reusing its body keeps the usual cache rules.
- **Streamed pages.** If several deferred values are ready together, Hamur sends them in the order they settled.

### 🐞 Bug Fixes

- **hamur**:
  - Keep middleware replacements private when next is pending or the answer sets a cookie - by [@productdevbook](https://github.com/productdevbook) in [#1410](https://github.com/productdevbook/hamur/pull/1410) ([4532e99](https://github.com/productdevbook/hamur/commit/4532e99cff6edd1ad8c8c6afdb8db05fa7d206c5))
  - Bound development warning histories for dynamic paths - by [@productdevbook](https://github.com/productdevbook) in [#1407](https://github.com/productdevbook/hamur/pull/1407) ([a184b43](https://github.com/productdevbook/hamur/commit/a184b4319f128ddb27de725feb7dcaa53c0adf91))
  - Cancel late Node response bodies after upload overflow - by [@productdevbook](https://github.com/productdevbook) in [#1406](https://github.com/productdevbook/hamur/pull/1406) ([44469ef](https://github.com/productdevbook/hamur/commit/44469efbc0e0225a06bd8156eab40332d67ab73e))
  - Cancel abandoned adapter streams when HTML hooks throw - by [@productdevbook](https://github.com/productdevbook) in [#1405](https://github.com/productdevbook/hamur/pull/1405) ([2b18b68](https://github.com/productdevbook/hamur/commit/2b18b68dd9efb7cb572cbeb639fd3caf10f51f9c))

### 💅 Refactors

- **hamur**:
  - Use Web Requests throughout the server - by [@productdevbook](https://github.com/productdevbook) in [#1408](https://github.com/productdevbook/hamur/pull/1408) ([be69d66](https://github.com/productdevbook/hamur/commit/be69d661b030a4576e1e8a18dfad5c90e8f4b170))
  - Answer requests with plain functions in order - by [@productdevbook](https://github.com/productdevbook) in [#1402](https://github.com/productdevbook/hamur/pull/1402) ([5c178f9](https://github.com/productdevbook/hamur/commit/5c178f94d1bb8f1c7425b3431b4f1554962a6da6))

### 📖 Documentation

- Add today's benchmark run ([10e9532](https://github.com/productdevbook/hamur/commit/10e9532db7784860f0fcbb28dcac4e0ac8039492))

The UI libraries have their own release notes: [UI v0.9.0](https://github.com/productdevbook/hamur/releases/tag/ui-v0.9.0).

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.8.2...v0.8.3)

## 0.8.2 (2026-12-26)

This release answers requests with less work, and fixes many bugs in navigation, islands, forms and data. Nothing in the public API is removed.

- **Speed.** Measured in processor instructions per request on Bun: a GET with validation, middleware and a session takes about a quarter less, one that returns 20 records about 17 % less, and a page with six islands about a quarter less with the HTML adapter. Pages without islands take a little less too, measured with HTML, React and Vue.
- **Navigation.** Redirects from intercepted pages end instead of repeating, a refresh no longer interrupts a move the visitor is confirming, and page aliases resolve before their code is loaded.
- **Islands.** They follow a change of their props on pages reached by navigation, and a plugin that failed once runs again for the next island.
- **Forms and data.** A form follows a change of its action. A key and its watch list that change together start one read. Reads and listeners of a page end when the visitor leaves it.
- **Server.** `$fetch.stream` stops at `maxBytes` and resumes where it left off. A header that is written while an answer is turned into JSON is kept.

**Upgrading:** run `hamur upgrade`, then `hamur build`. Three things to know:

- **Move the packages together.** The adapters of 0.8.2 need `hamur` 0.8.2; `hamur upgrade` does this.
- **A quality weight above 1** in an `Accept` header, such as `q=2`, now counts as 0, as RFC 9110 §12.4.2 allows only 0 to 1.
- **A Vue plugin with a global mixin** sees fewer of Hamur's own components around an island. Your components are not affected.

### 🐞 Bug Fixes

- **hamur**:
  - Run one read when a data key and its watch change together - by [@productdevbook](https://github.com/productdevbook) in [#1303](https://github.com/productdevbook/hamur/pull/1303) ([b06e281](https://github.com/productdevbook/hamur/commit/b06e28136a4ed82ba015146c53d72bf4328ca5b8))
  - Settle failed prefetches and honor retry and reload targets - by [@productdevbook](https://github.com/productdevbook) in [#1298](https://github.com/productdevbook/hamur/pull/1298) ([0cf5efc](https://github.com/productdevbook/hamur/commit/0cf5efc0cb3eb75828e3da8cd95c9b0087b02a47))
  - Share initialization across middleware and keep its redirect instructions - by [@productdevbook](https://github.com/productdevbook) in [#1297](https://github.com/productdevbook/hamur/pull/1297) ([321d469](https://github.com/productdevbook/hamur/commit/321d46901b49ba714b70a36b854474f4084855e1))
  - Respect cancellation in batches and headers in live handlers - by [@productdevbook](https://github.com/productdevbook) in [#1296](https://github.com/productdevbook/hamur/pull/1296) ([3f6bab3](https://github.com/productdevbook/hamur/commit/3f6bab352dcf67175c85e6a3470d4458d3bfa744))
  - Match page aliases and resolve routes before lazy loading - by [@productdevbook](https://github.com/productdevbook) in [#1295](https://github.com/productdevbook/hamur/pull/1295) ([0abdc5a](https://github.com/productdevbook/hamur/commit/0abdc5a46da4c20bd13f3100f7058c30c9ea90bb))
  - Stop slot reads and release browser hooks on navigator teardown - by [@productdevbook](https://github.com/productdevbook) in [#1294](https://github.com/productdevbook/hamur/pull/1294) ([82bbdbf](https://github.com/productdevbook/hamur/commit/82bbdbf868e2fa85eb5ee84f8047a9e13e48cb29))
  - Bound read history and release unused synced rooms - by [@productdevbook](https://github.com/productdevbook) in [#1293](https://github.com/productdevbook/hamur/pull/1293) ([f648ea0](https://github.com/productdevbook/hamur/commit/f648ea030255556860091921b68196b2b1666b66))
  - Retry skipped island plugins and refresh reattached islands - by [@productdevbook](https://github.com/productdevbook) in [#1292](https://github.com/productdevbook/hamur/pull/1292) ([de576a7](https://github.com/productdevbook/hamur/commit/de576a797feef1b6a13a8061ac80bd1436755d71))
  - Preserve validated search through child errors and query updates - by [@productdevbook](https://github.com/productdevbook) in [#1291](https://github.com/productdevbook/hamur/pull/1291) ([46ba627](https://github.com/productdevbook/hamur/commit/46ba6272e2f5b5b95abd72ec14a84959ebafec29))
  - Keep refreshes and stale callbacks from interrupting navigation - by [@productdevbook](https://github.com/productdevbook) in [#1290](https://github.com/productdevbook/hamur/pull/1290) ([50962ab](https://github.com/productdevbook/hamur/commit/50962aba41d0b17b30c4d992fa2d92bafe97e78e))
  - Follow intercepted redirects and clean up temporary page styles - by [@productdevbook](https://github.com/productdevbook) in [#1289](https://github.com/productdevbook/hamur/pull/1289) ([700d995](https://github.com/productdevbook/hamur/commit/700d995890655812e9b9803946393263170c9f1a))
  - Leave stack frames in generated code unmapped - by [@productdevbook](https://github.com/productdevbook) in [#1280](https://github.com/productdevbook/hamur/pull/1280) ([bc35513](https://github.com/productdevbook/hamur/commit/bc355131df18188e27e7183802e368aa48b4676b))
  - Preserve route targets and indexing exceptions across navigation - by [@productdevbook](https://github.com/productdevbook) in [#1279](https://github.com/productdevbook/hamur/pull/1279) ([813d59a](https://github.com/productdevbook/hamur/commit/813d59ac82fb6cbd93026f7a36674f18ac038f58))
  - Revive custom Map keys and error data during hydration - by [@productdevbook](https://github.com/productdevbook) in [#1278](https://github.com/productdevbook/hamur/pull/1278) ([1ff3227](https://github.com/productdevbook/hamur/commit/1ff32277ae79a32576827829fc07011b5a258701))
  - Keep cache tags when prerendering a rewritten ISR page - by [@productdevbook](https://github.com/productdevbook) in [#1277](https://github.com/productdevbook/hamur/pull/1277) ([7d92343](https://github.com/productdevbook/hamur/commit/7d92343fded5553c5dd8a3834c3f87d126585287))
  - Keep ignore pattern character classes within a path segment - by [@productdevbook](https://github.com/productdevbook) in [#1276](https://github.com/productdevbook/hamur/pull/1276) ([0e89c5a](https://github.com/productdevbook/hamur/commit/0e89c5a236ea0a66339b6e0251fecad2ab2a6996))
  - Preserve HTML attributes and spacing and allow DOM constructors before hydration - by [@productdevbook](https://github.com/productdevbook) in [#1275](https://github.com/productdevbook/hamur/pull/1275) ([daf8ecd](https://github.com/productdevbook/hamur/commit/daf8ecdff6c18d85f665f4279504f58a9628fe04))
  - Respect byte limits and resume cursors in $fetch.stream - by [@productdevbook](https://github.com/productdevbook) in [#1274](https://github.com/productdevbook/hamur/pull/1274) ([f853cb7](https://github.com/productdevbook/hamur/commit/f853cb7e5bc93a26edbed9bd5c76d556be043c42))
  - Reject malformed quality weights in content negotiation - by [@productdevbook](https://github.com/productdevbook) in [#1272](https://github.com/productdevbook/hamur/pull/1272) ([709352e](https://github.com/productdevbook/hamur/commit/709352eb8cec22aa61d56244f1d2b2f5e1eac2e2))
  - Keep presence reply ids only during a sync - by [@productdevbook](https://github.com/productdevbook) in [#1256](https://github.com/productdevbook/hamur/pull/1256) ([72062d2](https://github.com/productdevbook/hamur/commit/72062d2bcae528b6264a6a35c4de802c8b4ea543))
  - Release stopped Bun servers that use the exported fetch - by [@productdevbook](https://github.com/productdevbook) in [#1257](https://github.com/productdevbook/hamur/pull/1257) ([8a96033](https://github.com/productdevbook/hamur/commit/8a960333c31ab5e2cb8f4dafdad1b87e0b826d49))
- **@hamur/adapter-angular**: Use the default Angular component and respect empty results and mounted apps - by [@productdevbook](https://github.com/productdevbook) in [#1273](https://github.com/productdevbook/hamur/pull/1273) ([2014287](https://github.com/productdevbook/hamur/commit/2014287ef0bef2e9c4f7b70bd2fd132aa2f39e50))
- **@hamur/adapter-html**: Release HTML page subscriptions and start browser hooks on direct visits - by [@productdevbook](https://github.com/productdevbook) in [#1304](https://github.com/productdevbook/hamur/pull/1304) ([d9c41ea](https://github.com/productdevbook/hamur/commit/d9c41ea6c22b5f0a8b8f11bd2a03e67491ff18c6))
- **@hamur/adapter-preact**: Read the selected Preact state during the first render after a key change - by [@productdevbook](https://github.com/productdevbook) in [#1306](https://github.com/productdevbook/hamur/pull/1306) ([d1d12e8](https://github.com/productdevbook/hamur/commit/d1d12e8a5544c4d5cbf727140b22d92114e4d23d))
- **@hamur/adapter-qwik**:
  - Follow changes to Qwik actions, forms and component inputs - by [@productdevbook](https://github.com/productdevbook) in [#1307](https://github.com/productdevbook/hamur/pull/1307) ([eefdc08](https://github.com/productdevbook/hamur/commit/eefdc088b8fc90b3265c14bb34eeaf3c185cb91f))
  - Preserve source examples, sibling exports and style order in adapter builds - by [@productdevbook](https://github.com/productdevbook) in [#1302](https://github.com/productdevbook/hamur/pull/1302) ([86c0ab5](https://github.com/productdevbook/hamur/commit/86c0ab56c8d548b8e82f9c617008204393d126f1))
- **@hamur/adapter-react**: Wait only for rendered lazy components and respect hydration triggers - by [@productdevbook](https://github.com/productdevbook) in [#1305](https://github.com/productdevbook/hamur/pull/1305) ([0e8608b](https://github.com/productdevbook/hamur/commit/0e8608bbb15cef1b43cbfa72f8c8f0d0b0ae1fcc))
- **@hamur/adapter-solid**: Follow input changes on client-mounted server islands - by [@productdevbook](https://github.com/productdevbook) in [#1308](https://github.com/productdevbook/hamur/pull/1308) ([aac2e7f](https://github.com/productdevbook/hamur/commit/aac2e7fba428029f01977024620e8e21d6856006))
- **@hamur/adapter-svelte**: Apply the raw HTML renderer in Svelte Markdown - by [@productdevbook](https://github.com/productdevbook) in [#1309](https://github.com/productdevbook/hamur/pull/1309) ([4335e82](https://github.com/productdevbook/hamur/commit/4335e82215188f95b6eefe96421d190243105318))
- **@hamur/adapter-vue**: Keep Vue forms, links and awaited values current across updates - by [@productdevbook](https://github.com/productdevbook) in [#1310](https://github.com/productdevbook/hamur/pull/1310) ([b7dc8b7](https://github.com/productdevbook/hamur/commit/b7dc8b76f7a693c7f019e9d7ce8c02465b65bdf7))

### 🏎 Performance

- **hamur**:
  - Allocate cookie listeners on subscription and skip empty signing work - by [@productdevbook](https://github.com/productdevbook) in [#1397](https://github.com/productdevbook/hamur/pull/1397) ([84109d1](https://github.com/productdevbook/hamur/commit/84109d1930c6494927c288c655898fd3427afc3b))
  - Avoid empty serial runs inside wrapped server hooks - by [@productdevbook](https://github.com/productdevbook) in [#1396](https://github.com/productdevbook/hamur/pull/1396) ([bd4db27](https://github.com/productdevbook/hamur/commit/bd4db27300e30b0cc55d65e2fafef997a7d193c8))
  - Skip empty fallback and prehydrate work during settlement - by [@productdevbook](https://github.com/productdevbook) in [#1394](https://github.com/productdevbook/hamur/pull/1394) ([d71ea42](https://github.com/productdevbook/hamur/commit/d71ea422fb89731342e5db646e29916533c04750))
  - Build the request app directly and bind fetch on first read - by [@productdevbook](https://github.com/productdevbook) in [#1393](https://github.com/productdevbook/hamur/pull/1393) ([6f9cbc4](https://github.com/productdevbook/hamur/commit/6f9cbc4b0ec06faf80fc606c7b7ef03bda31d88e))
  - Plan document hooks and optional page checks - by [@productdevbook](https://github.com/productdevbook) in [#1391](https://github.com/productdevbook/hamur/pull/1391) ([afdc5a0](https://github.com/productdevbook/hamur/commit/afdc5a0e63ce332ef80c7118f760ad204dbc4080))
  - Build site head coordinates only for live defaults - by [@productdevbook](https://github.com/productdevbook) in [#1390](https://github.com/productdevbook/hamur/pull/1390) ([cb437d7](https://github.com/productdevbook/hamur/commit/cb437d70721ad40f4b74bfcf7322c8de73e442f1))
  - Carry the page match from the request plan - by [@productdevbook](https://github.com/productdevbook) in [#1388](https://github.com/productdevbook/hamur/pull/1388) ([1840554](https://github.com/productdevbook/hamur/commit/18405543e9ac60694c08b8ebe9f0a92d8d1194d1))
  - Select page assets and reads by declared layout - by [@productdevbook](https://github.com/productdevbook) in [#1387](https://github.com/productdevbook/hamur/pull/1387) ([437e5f6](https://github.com/productdevbook/hamur/commit/437e5f64dbd4858cc8d8e4d9842e22eb8693e5a5))
  - Reuse page read owners and skip unused slot scheduling - by [@productdevbook](https://github.com/productdevbook) in [#1386](https://github.com/productdevbook/hamur/pull/1386) ([5fa7a6f](https://github.com/productdevbook/hamur/commit/5fa7a6fc007221e55b402883b7de13948ff56200))
  - Plan page modules, tree loaders and island hosts per chain - by [@productdevbook](https://github.com/productdevbook) in [#1385](https://github.com/productdevbook/hamur/pull/1385) ([2ed20f3](https://github.com/productdevbook/hamur/commit/2ed20f3668067fcaa70129365c3c1d62eff0a6b2))
  - Keep answer marks on the request state - by [@productdevbook](https://github.com/productdevbook) in [#1380](https://github.com/productdevbook/hamur/pull/1380) ([a0a9558](https://github.com/productdevbook/hamur/commit/a0a9558f8d13a3d1aff477a97b69ab0f7324ac41))
  - Keep the event phase and route on the request state - by [@productdevbook](https://github.com/productdevbook) in [#1379](https://github.com/productdevbook/hamur/pull/1379) ([4f2ae12](https://github.com/productdevbook/hamur/commit/4f2ae12075519de83808c1c6bdb0cef093155470))
  - Borrow foreign answer masks until a rewrite combines plans - by [@productdevbook](https://github.com/productdevbook) in [#1378](https://github.com/productdevbook/hamur/pull/1378) ([e7b4ccb](https://github.com/productdevbook/hamur/commit/e7b4ccb63ef46a9748445940ffca7ed68b29e303))
  - Use prepared headers for final raw JSON route answers - by [@productdevbook](https://github.com/productdevbook) in [#1377](https://github.com/productdevbook/hamur/pull/1377) ([d01ebcb](https://github.com/productdevbook/hamur/commit/d01ebcb77b7909c975faface80d9b9042d2df681))
  - Split request paths without slicing the whole path - by [@productdevbook](https://github.com/productdevbook) in [#1369](https://github.com/productdevbook/hamur/pull/1369) ([a006ea0](https://github.com/productdevbook/hamur/commit/a006ea0ffd0973f8d278d688488b574409cc12d6))
  - Share the in-process failure reporter across an app’s events - by [@productdevbook](https://github.com/productdevbook) in [#1367](https://github.com/productdevbook/hamur/pull/1367) ([f4bef16](https://github.com/productdevbook/hamur/commit/f4bef16ba14c76b8eda076f9b5fa0e8cf34ee63e))
  - Decode middleware paths once per pass and skip captures - by [@productdevbook](https://github.com/productdevbook) in [#1366](https://github.com/productdevbook/hamur/pull/1366) ([39ceb76](https://github.com/productdevbook/hamur/commit/39ceb7617d7d4604658c99479354f1302f72e68d))
  - Check JSON scalars inline and reuse path slots by depth - by [@productdevbook](https://github.com/productdevbook) in [#1365](https://github.com/productdevbook/hamur/pull/1365) ([3017c56](https://github.com/productdevbook/hamur/commit/3017c56a30b1dacef2c559a6442a4699ab42e5df))
  - Read short route queries directly and use Bun for decoding - by [@productdevbook](https://github.com/productdevbook) in [#1364](https://github.com/productdevbook/hamur/pull/1364) ([e64cc43](https://github.com/productdevbook/hamur/commit/e64cc4372a48eeb8cbcf5b5959064e9276481d8e))
  - Skip taint map lookups for strings too short to register - by [@productdevbook](https://github.com/productdevbook) in [#1361](https://github.com/productdevbook/hamur/pull/1361) ([7a8901b](https://github.com/productdevbook/hamur/commit/7a8901bcd01a12a4db322b331884f49f1e1d0c97))
  - Join module links before assembly and skip unused asset tags - by [@productdevbook](https://github.com/productdevbook) in [#1356](https://github.com/productdevbook/hamur/pull/1356) ([fd65a5c](https://github.com/productdevbook/hamur/commit/fd65a5c9945b14265bb37daea9566eddb30ed41e))
  - Allocate plugin and state bookkeeping on first use - by [@productdevbook](https://github.com/productdevbook) in [#1355](https://github.com/productdevbook/hamur/pull/1355) ([c35fdad](https://github.com/productdevbook/hamur/commit/c35fdad5329593ee03508164a478bc8d84242bbe))
  - Skip empty head attributes and already ordered tag sorts - by [@productdevbook](https://github.com/productdevbook) in [#1354](https://github.com/productdevbook/hamur/pull/1354) ([cbcb29f](https://github.com/productdevbook/hamur/commit/cbcb29f41b17b96a4d5fa05514b70eb80854dc9e))
  - Defer page read tracking until slots or pending values need it - by [@productdevbook](https://github.com/productdevbook) in [#1353](https://github.com/productdevbook/hamur/pull/1353) ([80d3840](https://github.com/productdevbook/hamur/commit/80d38401f4ae0eb2870b4fcdcdf695f037d688e9))
  - Assemble each island marker once and defer optional metadata - by [@productdevbook](https://github.com/productdevbook) in [#1352](https://github.com/productdevbook/hamur/pull/1352) ([3aa3d27](https://github.com/productdevbook/hamur/commit/3aa3d271eb8347c11bc436378b2e90f40c9e6ee7))
  - Reuse the island display rule digest across documents - by [@productdevbook](https://github.com/productdevbook) in [#1351](https://github.com/productdevbook/hamur/pull/1351) ([f806648](https://github.com/productdevbook/hamur/commit/f8066485369901d252c4ed6cdbe5bb5dec69dc1f))
  - Reuse nonce-free module preload links by build URL - by [@productdevbook](https://github.com/productdevbook) in [#1349](https://github.com/productdevbook/hamur/pull/1349) ([57b6c36](https://github.com/productdevbook/hamur/commit/57b6c36580e33fce55d30fde915573e642f0b487))
  - Pass Bun request platform fields directly - by [@productdevbook](https://github.com/productdevbook) in [#1345](https://github.com/productdevbook/hamur/pull/1345) ([8d7c179](https://github.com/productdevbook/hamur/commit/8d7c179dd1197ebfe077c27b27c208c481171747))
  - Allocate header changes only on a difference - by [@productdevbook](https://github.com/productdevbook) in [#1344](https://github.com/productdevbook/hamur/pull/1344) ([6551226](https://github.com/productdevbook/hamur/commit/65512263ef8dc8062a6f54304d2c001a02c3f456))
  - Defer session ids and write queues for new visitors - by [@productdevbook](https://github.com/productdevbook) in [#1343](https://github.com/productdevbook/hamur/pull/1343) ([68e5521](https://github.com/productdevbook/hamur/commit/68e5521bf8e7b004770b9bcf1379df9be1ed8977))
  - Continue request steps as soon as their results are ready - by [@productdevbook](https://github.com/productdevbook) in [#1341](https://github.com/productdevbook/hamur/pull/1341) ([23fbbe3](https://github.com/productdevbook/hamur/commit/23fbbe3164b0400ffa39e20b151a823ce133b43d))
  - Build validation issue sources only on rejection - by [@productdevbook](https://github.com/productdevbook) in [#1340](https://github.com/productdevbook/hamur/pull/1340) ([fb96d09](https://github.com/productdevbook/hamur/commit/fb96d0915595380bfda95f76dd52991cc6633a2e))
  - Share answer continuations and security header defaults - by [@productdevbook](https://github.com/productdevbook) in [#1339](https://github.com/productdevbook/hamur/pull/1339) ([24fac92](https://github.com/productdevbook/hamur/commit/24fac92dd4fcf57991573515161a3efe7f712b0b))
  - Keep hook listener lists stable between registrations - by [@productdevbook](https://github.com/productdevbook) in [#1338](https://github.com/productdevbook/hamur/pull/1338) ([2c3b768](https://github.com/productdevbook/hamur/commit/2c3b7681f40d8120a9611ffeadf037047eed3768))
  - Decode dynamic paths once for both route tables - by [@productdevbook](https://github.com/productdevbook) in [#1337](https://github.com/productdevbook/hamur/pull/1337) ([8ec665e](https://github.com/productdevbook/hamur/commit/8ec665ed9851ede64e1fd01f9452289788ee0626))
  - Bind request middleware and terminal dispatch to route plans - by [@productdevbook](https://github.com/productdevbook) in [#1336](https://github.com/productdevbook/hamur/pull/1336) ([909a0c6](https://github.com/productdevbook/hamur/commit/909a0c695508bcf2367f5193e1a68fc28584e9fe))
  - Track event header writes across route and middleware completion - by [@productdevbook](https://github.com/productdevbook) in [#1335](https://github.com/productdevbook/hamur/pull/1335) ([fe22045](https://github.com/productdevbook/hamur/commit/fe22045e77f300373c5edf4ffba4be86b4426bbc))
  - Reuse island file selections and combined preload tags - by [@productdevbook](https://github.com/productdevbook) in [#1331](https://github.com/productdevbook/hamur/pull/1331) ([a888522](https://github.com/productdevbook/hamur/commit/a88852271fa9fa290d84576adfcb4540e14dc463))
  - Read live head entries in order without flattening - by [@productdevbook](https://github.com/productdevbook) in [#1330](https://github.com/productdevbook/hamur/pull/1330) ([1bf16f4](https://github.com/productdevbook/hamur/commit/1bf16f4b2745589ecd9e11da5ed9f672245d445d))
  - Walk prepared read names in launch and declaration order - by [@productdevbook](https://github.com/productdevbook) in [#1329](https://github.com/productdevbook/hamur/pull/1329) ([6c136b6](https://github.com/productdevbook/hamur/commit/6c136b6973af5b4495605a6402b324c0ea021a65))
  - Finish scalar payload fields without entering the copy path - by [@productdevbook](https://github.com/productdevbook) in [#1327](https://github.com/productdevbook/hamur/pull/1327) ([5af3094](https://github.com/productdevbook/hamur/commit/5af309494d3e55d06025729fbd6ed2874abfce4f))
  - Reuse root markup and append late module text directly - by [@productdevbook](https://github.com/productdevbook) in [#1325](https://github.com/productdevbook/hamur/pull/1325) ([e6e4a36](https://github.com/productdevbook/hamur/commit/e6e4a364fe501c710038b8d6955d4e77be023736))
  - Prepare fixed meta inputs and defer head bookkeeping - by [@productdevbook](https://github.com/productdevbook) in [#1323](https://github.com/productdevbook/hamur/pull/1323) ([9ea9042](https://github.com/productdevbook/hamur/commit/9ea90423508a8a3431f0113a3ca376913f72cb5e))
  - Share route assets across preload tags and document policy - by [@productdevbook](https://github.com/productdevbook) in [#1322](https://github.com/productdevbook/hamur/pull/1322) ([12728f8](https://github.com/productdevbook/hamur/commit/12728f8ea9aea4fe93fa5f8d3f611368e557ee07))
  - Reuse route chain imports and construct page entries in order - by [@productdevbook](https://github.com/productdevbook) in [#1321](https://github.com/productdevbook/hamur/pull/1321) ([54905fd](https://github.com/productdevbook/hamur/commit/54905fd385680f4162712dfdc594abe0ccd9142f))
  - Keep plugin ordering with the build and allocate cookie maps on use - by [@productdevbook](https://github.com/productdevbook) in [#1320](https://github.com/productdevbook/hamur/pull/1320) ([4ca030c](https://github.com/productdevbook/hamur/commit/4ca030cb1e81d7cc675c773ee6ff85df21b3303b))
  - Prepare page reads and consume eager outcomes once - by [@productdevbook](https://github.com/productdevbook) in [#1319](https://github.com/productdevbook/hamur/pull/1319) ([531915c](https://github.com/productdevbook/hamur/commit/531915cfa701547df77c13c423bd2a6bf87bdafc))
  - Handle checked payload records before special types - by [@productdevbook](https://github.com/productdevbook) in [#1318](https://github.com/productdevbook/hamur/pull/1318) ([11e3405](https://github.com/productdevbook/hamur/commit/11e3405926972fff23099a878d340f80b840827c))
  - Deduplicate page script sources when writing the CSP directive - by [@productdevbook](https://github.com/productdevbook) in [#1317](https://github.com/productdevbook/hamur/pull/1317) ([1899b6f](https://github.com/productdevbook/hamur/commit/1899b6f5f664919f374aa6e7e4820e3728d3b770))
  - Reuse a bounded ancestor stack when checking route JSON - by [@productdevbook](https://github.com/productdevbook) in [#1312](https://github.com/productdevbook/hamur/pull/1312) ([2e42b97](https://github.com/productdevbook/hamur/commit/2e42b9734b05b232afd4f8c14860f0ddffda03ab))
  - Merge event headers without rebuilding the response header list - by [@productdevbook](https://github.com/productdevbook) in [#1311](https://github.com/productdevbook/hamur/pull/1311) ([b15f52d](https://github.com/productdevbook/hamur/commit/b15f52db4d697ac53e0b39263af8a6e92aa886d6))
  - Pass page rendering into the generated server handler - by [@productdevbook](https://github.com/productdevbook) in [#1301](https://github.com/productdevbook/hamur/pull/1301) ([a3a5e24](https://github.com/productdevbook/hamur/commit/a3a5e241d959ff57d5c010df082f6c9a8d6a3f2b))
  - Select Bun server installers in the generated entry - by [@productdevbook](https://github.com/productdevbook) in [#1300](https://github.com/productdevbook/hamur/pull/1300) ([0e46224](https://github.com/productdevbook/hamur/commit/0e46224f4179d920c3bcf7319a8c7600d6a69338))
  - Reuse embedded file metadata and response headers - by [@productdevbook](https://github.com/productdevbook) in [#1282](https://github.com/productdevbook/hamur/pull/1282) ([e4b8a36](https://github.com/productdevbook/hamur/commit/e4b8a36ded54a882e1a69a44580a2c749bd97164))
  - Answer unobserved route misses without throwing - by [@productdevbook](https://github.com/productdevbook) in [#1281](https://github.com/productdevbook/hamur/pull/1281) ([c7ac5a7](https://github.com/productdevbook/hamur/commit/c7ac5a72d06c567c03e1073d00dbffae23656d3a))
  - Keep HTTP answers as records in implicit memory caches - by [@productdevbook](https://github.com/productdevbook) in [#1266](https://github.com/productdevbook/hamur/pull/1266) ([52c484e](https://github.com/productdevbook/hamur/commit/52c484ebdc32d4dff9e5cccbaaf6b84f393484a6))
  - Mask an answered failure once - by [@productdevbook](https://github.com/productdevbook) in [#1261](https://github.com/productdevbook/hamur/pull/1261) ([a0c7800](https://github.com/productdevbook/hamur/commit/a0c7800023bc79f95e2bc35289ea857c72c8d895))
  - Read live tag counters in batches on implicit memory mounts - by [@productdevbook](https://github.com/productdevbook) in [#1263](https://github.com/productdevbook/hamur/pull/1263) ([51be210](https://github.com/productdevbook/hamur/commit/51be21064bd24db869aa5d92bfe1d016bdf0857b))
  - Digest short cache keys directly on Bun - by [@productdevbook](https://github.com/productdevbook) in [#1262](https://github.com/productdevbook/hamur/pull/1262) ([b1cbfe2](https://github.com/productdevbook/hamur/commit/b1cbfe2aee30c382d847ff8e87633f38b8d428d1))
- **@hamur/adapter-html**:
  - Write HTML island attributes in one pass - by [@productdevbook](https://github.com/productdevbook) in [#1350](https://github.com/productdevbook/hamur/pull/1350) ([6bb38e2](https://github.com/productdevbook/hamur/commit/6bb38e26864507dd50d1e8288364100b1eae86fb))
  - Defer rollback header iteration and trim adapter render work - by [@productdevbook](https://github.com/productdevbook) in [#1324](https://github.com/productdevbook/hamur/pull/1324) ([3809818](https://github.com/productdevbook/hamur/commit/380981854111611a35f596bd4aed255a31a5624b))
- **@hamur/adapter-preact**: Group stable Preact root providers - by [@productdevbook](https://github.com/productdevbook) in [#1375](https://github.com/productdevbook/hamur/pull/1375) ([afcb910](https://github.com/productdevbook/hamur/commit/afcb9105fef5155245d19f189bdb83615bdb7706))
- **@hamur/adapter-react**:
  - Group stable React root providers - by [@productdevbook](https://github.com/productdevbook) in [#1374](https://github.com/productdevbook/hamur/pull/1374) ([6c2b35a](https://github.com/productdevbook/hamur/commit/6c2b35a47f07d937df9d75ce656dd78715fc93ea))
  - Build React root providers with the JSX runtime - by [@productdevbook](https://github.com/productdevbook) in [#1360](https://github.com/productdevbook/hamur/pull/1360) ([b557e58](https://github.com/productdevbook/hamur/commit/b557e580aaf3a59cdcd4565591f697c701635b50))
- **@hamur/adapter-vue**:
  - Render Vue islands inside the root suspense boundary - by [@productdevbook](https://github.com/productdevbook) in [#1373](https://github.com/productdevbook/hamur/pull/1373) ([9a004bc](https://github.com/productdevbook/hamur/commit/9a004bc9dcc0685458ad0515dbbb1f88f5c145af))
  - Trim read matching and Vue head setup during rendering - by [@productdevbook](https://github.com/productdevbook) in [#1328](https://github.com/productdevbook/hamur/pull/1328) ([3ed94b8](https://github.com/productdevbook/hamur/commit/3ed94b8f1502630e8cfbf0f1de3aafe24122c9d1))
  - Identify the Vue server renderer explicitly - by [@productdevbook](https://github.com/productdevbook) in [#1326](https://github.com/productdevbook/hamur/pull/1326) ([cb6668f](https://github.com/productdevbook/hamur/commit/cb6668f2c70ab550cd6ae0bb13f46574b89fa501))
- **@hamur/seo**: Register agent Markdown middleware and hooks only when enabled - by [@productdevbook](https://github.com/productdevbook) in [#1342](https://github.com/productdevbook/hamur/pull/1342) ([b471d3e](https://github.com/productdevbook/hamur/commit/b471d3e6374f043280b3ce34267256a0e84e00b1))

### 💅 Refactors

- **hamur**:
  - Assemble document scripts in order and pass the document context directly - by [@productdevbook](https://github.com/productdevbook) in [#1395](https://github.com/productdevbook/hamur/pull/1395) ([61c0cc9](https://github.com/productdevbook/hamur/commit/61c0cc954d6a2f73ca95b9051dde20f0ff143d36))
  - Keep tag and policy variants with the page assets - by [@productdevbook](https://github.com/productdevbook) in [#1389](https://github.com/productdevbook/hamur/pull/1389) ([d09aae1](https://github.com/productdevbook/hamur/commit/d09aae1395515119efba5b322f180c8e45645c30))

### 📖 Documentation

- Add today's benchmark run ([05ae831](https://github.com/productdevbook/hamur/commit/05ae83176ea9dec5068852bcd4f05751aaa51125))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.8.1...v0.8.2)

## 0.8.1 (2026-12-26)

This release fixes about 150 bugs in the server, the build, `hamur dev` and `hamur migrate`. Nothing in the public API is removed.

- **Locks and caching.** One caller at a time holds a lock, even when storage is slow. `after` and `onDispose` now run for code that fills a cache. A cached GET route can return `html`, and cached answers keep their cookies, headers and empty bodies.
- **Work after the answer.** On serverless hosts, background work that is nested, or that belongs to a failed answer, is no longer cut off.
- **Pages and islands.** Islands start once and start again after they leave and return. Form posts, redirects, late clicks and stylesheets hold up better when the visitor navigates quickly.
- **`hamur dev`.** It reads handlers as a stream, notices new islands, watches a `--dotenv` file outside the app and recovers from a crashed server.
- **`hamur migrate` and `hamur upgrade`.** Migrations from Next.js, Nuxt, SvelteKit and Qwik City no longer drop or break code in the cases below. Code that cannot be moved safely is left as it is, with a message.
- **Speed.** Handlers and JSON requests do less work per request.

**Upgrading:** run `hamur upgrade`, then `hamur build`. Four things to know:

- **Locks on a capped `memory` mount are refused.** A `memory` mount with `max` or `maxBytes` can drop a lock early, so `withLock` and single-use tokens now fail with `HAMUR_E2437` or `HAMUR_E5103`. Use a mount without a cap, or a shared one such as `redis`.
- **A remote OpenAPI `source`** needs `hamur typegen` once after the upgrade.
- **`--insights` and `--from` files** are read from the folder you run the command in.
- **Rolling deploys.** While instances of 0.8.0 still run beside 0.8.1, an old one can read a new cached HTML answer as JSON, or free a lock that a new one holds. Both end when the last old instance stops.

### 🐞 Bug Fixes

- Keep published modules another command runs on - by [@productdevbook](https://github.com/productdevbook) in [#1250](https://github.com/productdevbook/hamur/pull/1250) ([08792bf](https://github.com/productdevbook/hamur/commit/08792bfebc75d8103f8a65666dffc779555b8223))
- **hamur**:
  - Answer an html value of a cached GET route as HTML - by [@productdevbook](https://github.com/productdevbook) in [#1253](https://github.com/productdevbook/hamur/pull/1253) ([4c88149](https://github.com/productdevbook/hamur/commit/4c88149d57a1529d209127f61ecc02bb8319425d))
  - Let one caller at a time hold a lock past slow storage - by [@productdevbook](https://github.com/productdevbook) in [#1251](https://github.com/productdevbook/hamur/pull/1251) ([a37a235](https://github.com/productdevbook/hamur/commit/a37a235551c5ce9bf952e94938483b6ebdb02f3c))
  - Start an island again that left the page while its library loaded - by [@productdevbook](https://github.com/productdevbook) in [#1249](https://github.com/productdevbook/hamur/pull/1249) ([f64e065](https://github.com/productdevbook/hamur/commit/f64e0657fec6dec37e16f93a73f80404e45b66d4))
  - Keep the options of a form post while another post waits - by [@productdevbook](https://github.com/productdevbook) in [#1248](https://github.com/productdevbook/hamur/pull/1248) ([5788a18](https://github.com/productdevbook/hamur/commit/5788a1805e66c4c1d30ef29567594f37d1128f05))
  - End a crashed retired dev server and keep a rolled back edit out - by [@productdevbook](https://github.com/productdevbook) in [#1247](https://github.com/productdevbook/hamur/pull/1247) ([dbd8da1](https://github.com/productdevbook/hamur/commit/dbd8da13662e9951686b4896b348dd4449fd371f))
  - Run after and onDispose of the code a cache fills with - by [@productdevbook](https://github.com/productdevbook) in [#1246](https://github.com/productdevbook/hamur/pull/1246) ([58c1791](https://github.com/productdevbook/hamur/commit/58c1791fb61d82bb7cea28fc6c82ec40f882400a))
  - Refuse a capped memory mount for locks and single-use checks - by [@productdevbook](https://github.com/productdevbook) in [#1245](https://github.com/productdevbook/hamur/pull/1245) ([fe10322](https://github.com/productdevbook/hamur/commit/fe10322ac34a9a7a3e6f614e5ba79c3c1cbcf4e7))
  - Count in hamur audit what the page holds and loads - by [@productdevbook](https://github.com/productdevbook) in [#1243](https://github.com/productdevbook/hamur/pull/1243) ([97ca9b6](https://github.com/productdevbook/hamur/commit/97ca9b678b4de1ea424c2e6e5b343aae3623d200))
  - Keep an encoded slash apart when a link compares paths - by [@productdevbook](https://github.com/productdevbook) in [#1241](https://github.com/productdevbook/hamur/pull/1241) ([4e700e6](https://github.com/productdevbook/hamur/commit/4e700e6db48ce9d81b517f6a6cbf338f59e8bc48))
  - Keep client state whole after clear, go and a head change - by [@productdevbook](https://github.com/productdevbook) in [#1240](https://github.com/productdevbook/hamur/pull/1240) ([d176251](https://github.com/productdevbook/hamur/commit/d176251174fdbcbbd9a23b694486320110c7a04f))
  - Read layout and document from page meta, and four smaller kit and dev reads - by [@productdevbook](https://github.com/productdevbook) in [#1239](https://github.com/productdevbook/hamur/pull/1239) ([919f085](https://github.com/productdevbook/hamur/commit/919f085eedfa9fe3e839fbaf40f3a2ca60375365))
  - Take back dev listeners on close and give compile_route its own render - by [@productdevbook](https://github.com/productdevbook) in [#1238](https://github.com/productdevbook/hamur/pull/1238) ([ec020ac](https://github.com/productdevbook/hamur/commit/ec020ac0c110f733bc1c2474c04475c8de57b2ef))
  - Allow a 303 to a POST key and serve a dev asset whose name has a percent - by [@productdevbook](https://github.com/productdevbook) in [#1237](https://github.com/productdevbook/hamur/pull/1237) ([b48e85b](https://github.com/productdevbook/hamur/commit/b48e85b95cfb70d6de4a636abb2383672b666274))
  - Read a split arrow key, cap a theme by bytes and leave a Link in a string - by [@productdevbook](https://github.com/productdevbook) in [#1236](https://github.com/productdevbook/hamur/pull/1236) ([0007779](https://github.com/productdevbook/hamur/commit/00077796f9ce228946d7ac29eafb7530d4863abc))
  - Follow a replaced dev log, count migrated configs and shift worker maps - by [@productdevbook](https://github.com/productdevbook) in [#1235](https://github.com/productdevbook/hamur/pull/1235) ([0a70b5d](https://github.com/productdevbook/hamur/commit/0a70b5dd93b65a0aa7c9af6ff829ad4e48bbdf59))
  - Give generated files and names no way to collide or fail to parse - by [@productdevbook](https://github.com/productdevbook) in [#1234](https://github.com/productdevbook/hamur/pull/1234) ([f1122f0](https://github.com/productdevbook/hamur/commit/f1122f07b13b50faa75c83551143ce7ea05bfe6a))
  - Compare names in source and public folders as they are meant - by [@productdevbook](https://github.com/productdevbook) in [#1233](https://github.com/productdevbook/hamur/pull/1233) ([9ef94b9](https://github.com/productdevbook/hamur/commit/9ef94b91a8c652def23c83bf9c6fa258b8fdca84))
  - Keep module tools and page tools current while hamur dev runs - by [@productdevbook](https://github.com/productdevbook) in [#1232](https://github.com/productdevbook/hamur/pull/1232) ([0b8f04e](https://github.com/productdevbook/hamur/commit/0b8f04e05769fc0baf41cd0e2e44c7a14526f452))
  - Give a tenant lookup one time limit and bound the primary hosts - by [@productdevbook](https://github.com/productdevbook) in [#1231](https://github.com/productdevbook/hamur/pull/1231) ([3d92148](https://github.com/productdevbook/hamur/commit/3d92148bba32d823d546106829eaa57a9ad71452))
  - Ignore a push on an ended stream and keep an escaped comma in a glob group - by [@productdevbook](https://github.com/productdevbook) in [#1230](https://github.com/productdevbook/hamur/pull/1230) ([cd56c0e](https://github.com/productdevbook/hamur/commit/cd56c0e9f7bc1e2a2d6b1ba8dc3c1184f1bfdfb4))
  - Keep metrics and spans whole at close, at the cap and after a span ends - by [@productdevbook](https://github.com/productdevbook) in [#1229](https://github.com/productdevbook/hamur/pull/1229) ([f424596](https://github.com/productdevbook/hamur/commit/f42459635e3c346d2f1473eaae89b946009b97f5))
  - Keep writes and driver disposal behind the work that is still running - by [@productdevbook](https://github.com/productdevbook) in [#1228](https://github.com/productdevbook/hamur/pull/1228) ([7a6c0aa](https://github.com/productdevbook/hamur/commit/7a6c0aa0e23239a37877833e46863af702a17ff9))
  - Drop a maintenance flag read that began before a change - by [@productdevbook](https://github.com/productdevbook) in [#1227](https://github.com/productdevbook/hamur/pull/1227) ([14edeec](https://github.com/productdevbook/hamur/commit/14edeec5363e72c5ac232b1609b5a584df637c9d))
  - Correct four GraphQL input, schema and plan bugs - by [@productdevbook](https://github.com/productdevbook) in [#1226](https://github.com/productdevbook/hamur/pull/1226) ([c4366ea](https://github.com/productdevbook/hamur/commit/c4366ea6a54de5db7e1aadaa97fbbad7c876489c))
  - Read a useAsyncData handler past the commas between type arguments - by [@productdevbook](https://github.com/productdevbook) in [#1225](https://github.com/productdevbook/hamur/pull/1225) ([dd8f8e4](https://github.com/productdevbook/hamur/commit/dd8f8e42e3568a686889605baf5c03e058e34b22))
  - Count the entities of each authorization check on its own - by [@productdevbook](https://github.com/productdevbook) in [#1224](https://github.com/productdevbook/hamur/pull/1224) ([f668522](https://github.com/productdevbook/hamur/commit/f6685226cc9870b1c97512a6b3d42c8fa722fd76))
  - Type emitAppEvent with the input of an event's schema - by [@productdevbook](https://github.com/productdevbook) in [#1223](https://github.com/productdevbook/hamur/pull/1223) ([e9a7467](https://github.com/productdevbook/hamur/commit/e9a74674aa0bc4bf649b8ae40eb3e806fcff2638))
  - Treat staleIfError 0 as not set - by [@productdevbook](https://github.com/productdevbook) in [#1222](https://github.com/productdevbook/hamur/pull/1222) ([bc9c87d](https://github.com/productdevbook/hamur/commit/bc9c87d338eb6fb70918d54779ae6d21ec5653fd))
  - Do not start a cached function after its fill timed out - by [@productdevbook](https://github.com/productdevbook) in [#1221](https://github.com/productdevbook/hamur/pull/1221) ([7b97ff8](https://github.com/productdevbook/hamur/commit/7b97ff8e556946550183a5a3848ea26427cf718c))
  - Send a server component head entry as patched or disposed - by [@productdevbook](https://github.com/productdevbook) in [#1220](https://github.com/productdevbook/hamur/pull/1220) ([21458c5](https://github.com/productdevbook/hamur/commit/21458c58a61f8edd7636900a42a9f6f275f240f3))
  - Say how a swapped page was reached in page:start and page:finish - by [@productdevbook](https://github.com/productdevbook) in [#1219](https://github.com/productdevbook/hamur/pull/1219) ([4173fee](https://github.com/productdevbook/hamur/commit/4173fee2487b54b010483f665a8525eb6fa95b41))
  - Give kept stylesheets the order of the new page after a swap - by [@productdevbook](https://github.com/productdevbook) in [#1218](https://github.com/productdevbook/hamur/pull/1218) ([3884097](https://github.com/productdevbook/hamur/commit/38840975fa2fa56f26b2035460f852bb47b3fa2f))
  - Start an island once when it is put back while it waits - by [@productdevbook](https://github.com/productdevbook) in [#1217](https://github.com/productdevbook/hamur/pull/1217) ([71d22b2](https://github.com/productdevbook/hamur/commit/71d22b2092ff2b21326df85460de5aa13186fef4))
  - Find island plugin dependencies by name in every round - by [@productdevbook](https://github.com/productdevbook) in [#1216](https://github.com/productdevbook/hamur/pull/1216) ([5287408](https://github.com/productdevbook/hamur/commit/5287408ada95c0b606f05f50ec728992e4d9b125))
  - Keep numbers and commas when hot updates are compared - by [@productdevbook](https://github.com/productdevbook) in [#1215](https://github.com/productdevbook/hamur/pull/1215) ([3d6184d](https://github.com/productdevbook/hamur/commit/3d6184da6ca1b12a9fc7f43dcd50f45413bd4151))
  - Load the error page again after its load failed - by [@productdevbook](https://github.com/productdevbook) in [#1214](https://github.com/productdevbook/hamur/pull/1214) ([e864357](https://github.com/productdevbook/hamur/commit/e86435705359a4aeccf02ad98f2d9f19251b6b2e))
  - Stop the page stream when a later hook fails on a replaced response - by [@productdevbook](https://github.com/productdevbook) in [#1213](https://github.com/productdevbook/hamur/pull/1213) ([e474d8a](https://github.com/productdevbook/hamur/commit/e474d8aefbc34c717b03dc8ab7740a10867dabe7))
  - Restore a select whose labels hold the word selected - by [@productdevbook](https://github.com/productdevbook) in [#1212](https://github.com/productdevbook/hamur/pull/1212) ([26f7ecc](https://github.com/productdevbook/hamur/commit/26f7ecc3dca80c9aced5864adac08ddfd954e90c))
  - Compare a redirect of a rewritten page with the URL asked for - by [@productdevbook](https://github.com/productdevbook) in [#1211](https://github.com/productdevbook/hamur/pull/1211) ([e9070b7](https://github.com/productdevbook/hamur/commit/e9070b7ab935f92d605f4e22e814276acfd59a6b))
  - Keep what a later member of isomorphic says - by [@productdevbook](https://github.com/productdevbook) in [#1210](https://github.com/productdevbook/hamur/pull/1210) ([8ffd362](https://github.com/productdevbook/hamur/commit/8ffd362ea898121add3d14e200612b6646933871))
  - Miss the build cache when a read asset or a globbed list changes - by [@productdevbook](https://github.com/productdevbook) in [#1209](https://github.com/productdevbook/hamur/pull/1209) ([6cfb1e2](https://github.com/productdevbook/hamur/commit/6cfb1e2e00929eaf205e65953a2fb189fecd3f96))
  - Open a storage mount at watch and catch a prefixed listener that rejects - by [@productdevbook](https://github.com/productdevbook) in [#1208](https://github.com/productdevbook/hamur/pull/1208) ([4b4f4da](https://github.com/productdevbook/hamur/commit/4b4f4dae7d7187880d25648fabc6848330a724b4))
  - Keep the background work of tasks that finish late or are nested - by [@productdevbook](https://github.com/productdevbook) in [#1207](https://github.com/productdevbook/hamur/pull/1207) ([32baf14](https://github.com/productdevbook/hamur/commit/32baf1454b1af97bf72d7cdd0958dd7c9e8b0735))
  - Correct three faults of the OpenAPI and JSON Schema output - by [@productdevbook](https://github.com/productdevbook) in [#1206](https://github.com/productdevbook/hamur/pull/1206) ([12ef29e](https://github.com/productdevbook/hamur/commit/12ef29ef07c30eabe25db434db752e572ee91377))
  - Keep the data of a presence member stable across refreshes - by [@productdevbook](https://github.com/productdevbook) in [#1205](https://github.com/productdevbook/hamur/pull/1205) ([a366a71](https://github.com/productdevbook/hamur/commit/a366a71ef017bd32f8060b41ead6d37999607ea3))
  - Close a failed sqlite storage open and check increment ranges - by [@productdevbook](https://github.com/productdevbook) in [#1204](https://github.com/productdevbook/hamur/pull/1204) ([9109018](https://github.com/productdevbook/hamur/commit/910901835c43604230a8cc2a2f6892f1bcea461a))
  - Keep lower items hidden while an overlay storage clears - by [@productdevbook](https://github.com/productdevbook) in [#1203](https://github.com/productdevbook/hamur/pull/1203) ([284a4df](https://github.com/productdevbook/hamur/commit/284a4df9932baeaabb786ab7e286c1c26f08e7fb))
  - Copy a Buffer stored in the memory storage driver - by [@productdevbook](https://github.com/productdevbook) in [#1202](https://github.com/productdevbook/hamur/pull/1202) ([4fe27f8](https://github.com/productdevbook/hamur/commit/4fe27f829d78db89930171116be08792e285c72e))
  - Start no further server island once a stored shell has ended - by [@productdevbook](https://github.com/productdevbook) in [#1201](https://github.com/productdevbook/hamur/pull/1201) ([ddffbb3](https://github.com/productdevbook/hamur/commit/ddffbb3bc3d5bd895f932932adc4db36bd3f2b3c))
  - Cancel the answer a server middleware drops after next() - by [@productdevbook](https://github.com/productdevbook) in [#1200](https://github.com/productdevbook/hamur/pull/1200) ([335c6fe](https://github.com/productdevbook/hamur/commit/335c6fef8495a651ab1c9823efadd0f8ac4bd2d4))
  - Send the state of an error page in its payload - by [@productdevbook](https://github.com/productdevbook) in [#1199](https://github.com/productdevbook/hamur/pull/1199) ([8b8b1b4](https://github.com/productdevbook/hamur/commit/8b8b1b4ef1cf9013eccfbd1231f11999ff7a8a86))
  - Keep the headers a cached route wrote on a Response or HTML answer - by [@productdevbook](https://github.com/productdevbook) in [#1198](https://github.com/productdevbook/hamur/pull/1198) ([e5e82c9](https://github.com/productdevbook/hamur/commit/e5e82c978dd70981b77eb143263374fe149a70fc))
  - End a request that falls through to the host - by [@productdevbook](https://github.com/productdevbook) in [#1197](https://github.com/productdevbook/hamur/pull/1197) ([9ca73ac](https://github.com/productdevbook/hamur/commit/9ca73ac82d3ce6a1ed65f83f684cec6a2f0ea9d1))
  - Keep a load file that is imported through an alias - by [@productdevbook](https://github.com/productdevbook) in [#1196](https://github.com/productdevbook/hamur/pull/1196) ([44290d0](https://github.com/productdevbook/hamur/commit/44290d00a3177e2716d26049d94388b762005861))
  - Keep the error import and a folder named index in the SvelteKit migration - by [@productdevbook](https://github.com/productdevbook) in [#1195](https://github.com/productdevbook/hamur/pull/1195) ([5f02458](https://github.com/productdevbook/hamur/commit/5f02458148d93fa28d023d91af16dfe02ca62e9a))
  - Keep what the Qwik City migration cannot move out of head and qwikRouter() - by [@productdevbook](https://github.com/productdevbook) in [#1194](https://github.com/productdevbook/hamur/pull/1194) ([af4a90c](https://github.com/productdevbook/hamur/commit/af4a90c3bdc3f89e75472e546fac4527e7159115))
  - Keep a second declarator after the cast of a migrated hook line - by [@productdevbook](https://github.com/productdevbook) in [#1193](https://github.com/productdevbook/hamur/pull/1193) ([c31cac3](https://github.com/productdevbook/hamur/commit/c31cac39d1cc1be6ce4dc7a2e54d57622f51ccfa))
  - Refuse what a migrated read cannot pass and follow spread names - by [@productdevbook](https://github.com/productdevbook) in [#1192](https://github.com/productdevbook/hamur/pull/1192) ([eecfd02](https://github.com/productdevbook/hamur/commit/eecfd022f1976991428bde01df5b2d0ce8597070))
  - Register global middleware and keep cookie uses in scope when migrating Nuxt - by [@productdevbook](https://github.com/productdevbook) in [#1191](https://github.com/productdevbook/hamur/pull/1191) ([f9b351f](https://github.com/productdevbook/hamur/commit/f9b351f9121952c9dacda2187aeb86926e63cf21))
  - Remove .hamur before the install of hamur upgrade, not after - by [@productdevbook](https://github.com/productdevbook) in [#1190](https://github.com/productdevbook/hamur/pull/1190) ([1513649](https://github.com/productdevbook/hamur/commit/151364916f8e5cbb06e2d2d5ee029e9b776103dc))
  - Copy the configured outputDir in the Dockerfile of --docker - by [@productdevbook](https://github.com/productdevbook) in [#1189](https://github.com/productdevbook/hamur/pull/1189) ([b17aaf9](https://github.com/productdevbook/hamur/commit/b17aaf93366cdf46574618928407c25bd9b657c2))
  - Keep tags, spread values and write errors right in hamur migrate - by [@productdevbook](https://github.com/productdevbook) in [#1188](https://github.com/productdevbook/hamur/pull/1188) ([8558e17](https://github.com/productdevbook/hamur/commit/8558e170bbadeb4b97ec4ed783d491bf51218a91))
  - Do not drop code after a migrated list or use names a config function lacks - by [@productdevbook](https://github.com/productdevbook) in [#1187](https://github.com/productdevbook/hamur/pull/1187) ([e79a091](https://github.com/productdevbook/hamur/commit/e79a091710e7f3ed70f8ce4bedbeffe72dc70a9e))
  - Read a shorthand use, commented imports and import attributes in the config editor - by [@productdevbook](https://github.com/productdevbook) in [#1186](https://github.com/productdevbook/hamur/pull/1186) ([c69dfef](https://github.com/productdevbook/hamur/commit/c69dfefc2e2c07c7229eb4c0603983996b2d2431))
  - End hamur preview's start probe at its deadline and bracket IPv6 hosts - by [@productdevbook](https://github.com/productdevbook) in [#1185](https://github.com/productdevbook/hamur/pull/1185) ([e535d07](https://github.com/productdevbook/hamur/commit/e535d075fc96fa04f4b36984a7ad5e061809615e))
  - Keep hamur add from writing files that lose or redeclare a name - by [@productdevbook](https://github.com/productdevbook) in [#1184](https://github.com/productdevbook/hamur/pull/1184) ([fe9eac3](https://github.com/productdevbook/hamur/commit/fe9eac3db6e1ca5bbb2e17d04d32d4bb6befe0c7))
  - Keep build --watch from building for its own new output directory - by [@productdevbook](https://github.com/productdevbook) in [#1183](https://github.com/productdevbook/hamur/pull/1183) ([00e4e79](https://github.com/productdevbook/hamur/commit/00e4e79fef16f6fbb26c2e031ecd7945bfa2b62b))
  - Load the islands runtime again after a failed import - by [@productdevbook](https://github.com/productdevbook) in [#1182](https://github.com/productdevbook/hamur/pull/1182) ([1ce59df](https://github.com/productdevbook/hamur/commit/1ce59df654feb2a18f787f31e77ac48e12c5da02))
  - Remove a given-up navigation's stylesheets after its waits - by [@productdevbook](https://github.com/productdevbook) in [#1181](https://github.com/productdevbook/hamur/pull/1181) ([4a2cc98](https://github.com/productdevbook/hamur/commit/4a2cc9839ea3703f2a7a12b3377296cdeef66e9b))
  - Read the #/ action of a GET form under the hash history - by [@productdevbook](https://github.com/productdevbook) in [#1180](https://github.com/productdevbook/hamur/pull/1180) ([1fbcb65](https://github.com/productdevbook/hamur/commit/1fbcb6585e80d9b6af0807fd178a5282dd911618))
  - Reconnect a live query with the input its key was made from - by [@productdevbook](https://github.com/productdevbook) in [#1179](https://github.com/productdevbook/hamur/pull/1179) ([fd8de94](https://github.com/productdevbook/hamur/commit/fd8de9498877eb7078983fb10551c5839794fa42))
  - Ignore dialog submits at unload and drop a click a newer navigation passed - by [@productdevbook](https://github.com/productdevbook) in [#1177](https://github.com/productdevbook/hamur/pull/1177) ([4a8466e](https://github.com/productdevbook/hamur/commit/4a8466ed6b042ae95c486f0427622d4971da7e70))
  - Keep URLSearchParams and FormData bodies in the useFetch key - by [@productdevbook](https://github.com/productdevbook) in [#1176](https://github.com/productdevbook/hamur/pull/1176) ([c3ea1d4](https://github.com/productdevbook/hamur/commit/c3ea1d448d58ca3eacd509d24e10f0b9b9f1aa4c))
  - Link a Markdown component stylesheet again after it failed - by [@productdevbook](https://github.com/productdevbook) in [#1175](https://github.com/productdevbook/hamur/pull/1175) ([42d9049](https://github.com/productdevbook/hamur/commit/42d90491d0895855302c1caa6adceded1656230e))
  - Keep a page announcement when the only Announcer unmounts - by [@productdevbook](https://github.com/productdevbook) in [#1174](https://github.com/productdevbook/hamur/pull/1174) ([a571d4f](https://github.com/productdevbook/hamur/commit/a571d4f38f99f805477494bd01f359f6642a9d9d))
  - Read string options and toolname attributes apart from comments - by [@productdevbook](https://github.com/productdevbook) in [#1173](https://github.com/productdevbook/hamur/pull/1173) ([6c03d3c](https://github.com/productdevbook/hamur/commit/6c03d3c33be8ac2dd765b8bf0d2037c221ec584d))
  - Compare page aliases with server routes and the revalidation path - by [@productdevbook](https://github.com/productdevbook) in [#1172](https://github.com/productdevbook/hamur/pull/1172) ([a301bde](https://github.com/productdevbook/hamur/commit/a301bdea0e343e78e8747e334a9b9b6bbe7890f0))
  - Leave out a root _not-found that .hamurignore names - by [@productdevbook](https://github.com/productdevbook) in [#1171](https://github.com/productdevbook/hamur/pull/1171) ([f2c808d](https://github.com/productdevbook/hamur/commit/f2c808dfa0e5c76c4cb54a44dad4475e2abdc7ac))
  - Refuse createDevServer overrides that its own process would lose - by [@productdevbook](https://github.com/productdevbook) in [#1170](https://github.com/productdevbook/hamur/pull/1170) ([e1a4405](https://github.com/productdevbook/hamur/commit/e1a44051c781bd3500134e3fd59d8cc9b9f4f151))
  - Stream the text/html answers of handlers in hamur dev - by [@productdevbook](https://github.com/productdevbook) in [#1169](https://github.com/productdevbook/hamur/pull/1169) ([96eb364](https://github.com/productdevbook/hamur/commit/96eb3649ac7a1605c16e9867f0524dfe44d04cd8))
  - Build a dev worker again when a file it read was saved during the build - by [@productdevbook](https://github.com/productdevbook) in [#1168](https://github.com/productdevbook/hamur/pull/1168) ([e26a922](https://github.com/productdevbook/hamur/commit/e26a92242d7e52d94f78fa2d4c7ae90beec3ce29))
  - Notice new and removed islands and components while hamur dev runs - by [@productdevbook](https://github.com/productdevbook) in [#1167](https://github.com/productdevbook/hamur/pull/1167) ([4f19b38](https://github.com/productdevbook/hamur/commit/4f19b3815130fa6eba3cc6abab15569ddabac5fb))
  - Keep a module's name after installModule and count its defaults in its time - by [@productdevbook](https://github.com/productdevbook) in [#1166](https://github.com/productdevbook/hamur/pull/1166) ([534b975](https://github.com/productdevbook/hamur/commit/534b9753885049004856ee0cc6cbf0eab98565fd))
  - Take setChunkErrors out of the dev entry of app.scripts: false - by [@productdevbook](https://github.com/productdevbook) in [#1165](https://github.com/productdevbook/hamur/pull/1165) ([b2fbd76](https://github.com/productdevbook/hamur/commit/b2fbd76f055cc46fd59a50313bafcc767c29c182))
  - Hold the dev lock of process 1 as live - by [@productdevbook](https://github.com/productdevbook) in [#1164](https://github.com/productdevbook/hamur/pull/1164) ([0bca4ff](https://github.com/productdevbook/hamur/commit/0bca4ff05df2a1ecf70689e9948f17a2fd53275a))
  - Watch a --dotenv file that is outside the app in hamur dev - by [@productdevbook](https://github.com/productdevbook) in [#1163](https://github.com/productdevbook/hamur/pull/1163) ([0f37a9d](https://github.com/productdevbook/hamur/commit/0f37a9da50979513915b06097cc429e3313479dc))
  - Handle the rest of a dev batch that holds an icon or image - by [@productdevbook](https://github.com/productdevbook) in [#1162](https://github.com/productdevbook/hamur/pull/1162) ([e030722](https://github.com/productdevbook/hamur/commit/e0307226c542c85ad3e16726f2d8a6ddcd5b7ad1))
  - Abort the signal of a dev request whose client left before the answer - by [@productdevbook](https://github.com/productdevbook) in [#1160](https://github.com/productdevbook/hamur/pull/1160) ([ddac3fe](https://github.com/productdevbook/hamur/commit/ddac3fe47a79fe1587b34ae0d378b6e58f00d68f))
  - Write one byte back to make Bun load a module again in dev - by [@productdevbook](https://github.com/productdevbook) in [#1159](https://github.com/productdevbook/hamur/pull/1159) ([ed05159](https://github.com/productdevbook/hamur/commit/ed051592754560e8fd2f52d75dc33ff1a7ed49d1))
  - Take out the tables below [serve.static] from the dev bunfig - by [@productdevbook](https://github.com/productdevbook) in [#1158](https://github.com/productdevbook/hamur/pull/1158) ([77183a8](https://github.com/productdevbook/hamur/commit/77183a80e9e923a4448d9170658c5f89ce298854))
  - Size the devtools analysis with the --config and --set of hamur dev - by [@productdevbook](https://github.com/productdevbook) in [#1157](https://github.com/productdevbook/hamur/pull/1157) ([68fe062](https://github.com/productdevbook/hamur/commit/68fe062fbb7a7104ba0ce275dc50b3d4d26bc526))
  - Refuse the detected framework in experimental.islandLibraries - by [@productdevbook](https://github.com/productdevbook) in [#1156](https://github.com/productdevbook/hamur/pull/1156) ([1945691](https://github.com/productdevbook/hamur/commit/194569162303129d24b3ee829ed99a4506f78eba))
  - Keep an encoded slash apart from a separator in the redirects file - by [@productdevbook](https://github.com/productdevbook) in [#1155](https://github.com/productdevbook/hamur/pull/1155) ([618a851](https://github.com/productdevbook/hamur/commit/618a8518eb52d8ba9756418fce74a068e0e33f1d))
  - Keep escaped quotes in a dotenv value and values set after a load - by [@productdevbook](https://github.com/productdevbook) in [#1154](https://github.com/productdevbook/hamur/pull/1154) ([bc397bd](https://github.com/productdevbook/hamur/commit/bc397bd4cfa380dba54a3644bfad8e09022a79fd))
  - Do not take the value of a command option for the app root - by [@productdevbook](https://github.com/productdevbook) in [#1153](https://github.com/productdevbook/hamur/pull/1153) ([623f173](https://github.com/productdevbook/hamur/commit/623f173179f02a66e24d85c3ea537bd2a5b50bb5))
  - Retry a ?wasm&init import whose compile failed - by [@productdevbook](https://github.com/productdevbook) in [#1152](https://github.com/productdevbook/hamur/pull/1152) ([4ac6442](https://github.com/productdevbook/hamur/commit/4ac6442b63bf84c4739e064097c634638b12ef16))
  - Keep map-only transform results, mark trim builds in the trace and drop a wrong static hint - by [@productdevbook](https://github.com/productdevbook) in [#1151](https://github.com/productdevbook/hamur/pull/1151) ([a71e289](https://github.com/productdevbook/hamur/commit/a71e2894d8b5dfa1851a13e68ecc26df3d699f51))
  - Tie a fetched OpenAPI document to its source and write types TypeScript accepts - by [@productdevbook](https://github.com/productdevbook) in [#1150](https://github.com/productdevbook/hamur/pull/1150) ([23634e4](https://github.com/productdevbook/hamur/commit/23634e476f7eb11eb8a329adcc18aaacef4176ac))
  - Keep children of a conditionally repeated GraphQL field optional - by [@productdevbook](https://github.com/productdevbook) in [#1149](https://github.com/productdevbook/hamur/pull/1149) ([3d3fc5c](https://github.com/productdevbook/hamur/commit/3d3fc5c9893031b5d98e5f2f2dee2645a0ed4e30))
  - Edit tsconfig references around commas and comments and keep nested type templates - by [@productdevbook](https://github.com/productdevbook) in [#1148](https://github.com/productdevbook/hamur/pull/1148) ([c1d8a72](https://github.com/productdevbook/hamur/commit/c1d8a72940eb9e676859426783b2894015bdef29))
  - Place named external packages first and trace their peer dependencies - by [@productdevbook](https://github.com/productdevbook) in [#1147](https://github.com/productdevbook/hamur/pull/1147) ([44d4379](https://github.com/productdevbook/hamur/commit/44d43791b490115f0d36f03e6a0d1d6fd678b7d9))
  - Keep the service worker caches of another app on the same origin - by [@productdevbook](https://github.com/productdevbook) in [#1146](https://github.com/productdevbook/hamur/pull/1146) ([ca54625](https://github.com/productdevbook/hamur/commit/ca546257b6129ef96ad66fd881e5c11ad026107f))
  - Preserve copied asset names and re-resolve changed peers - by [@productdevbook](https://github.com/productdevbook) in [#1145](https://github.com/productdevbook/hamur/pull/1145) ([56279f2](https://github.com/productdevbook/hamur/commit/56279f236b753daacc3b4f7f09a870929c0b4fb4))
  - Preserve shared worker names and reuse inline URLs - by [@productdevbook](https://github.com/productdevbook) in [#1144](https://github.com/productdevbook/hamur/pull/1144) ([369ce06](https://github.com/productdevbook/hamur/commit/369ce06a32ef4be8edde046c7b01ec0a951b9813))
  - Verify query inputs across the child build - by [@productdevbook](https://github.com/productdevbook) in [#1143](https://github.com/productdevbook/hamur/pull/1143) ([8b8a315](https://github.com/productdevbook/hamur/commit/8b8a315effd3d9e8ebc7165febc3c46764701b2a))
  - Verify prerendered links and prevent document overwrites - by [@productdevbook](https://github.com/productdevbook) in [#1142](https://github.com/productdevbook/hamur/pull/1142) ([f84f19b](https://github.com/productdevbook/hamur/commit/f84f19b4d0e3cc7314c1ba7c24bbb6dfb933a159))
  - Account for page folders in social images and script reports - by [@productdevbook](https://github.com/productdevbook) in [#1141](https://github.com/productdevbook/hamur/pull/1141) ([dd570b4](https://github.com/productdevbook/hamur/commit/dd570b497bc2dc9114156e6058971c261ef400b0))
  - Check inherited query keys against page parameters - by [@productdevbook](https://github.com/productdevbook) in [#1139](https://github.com/productdevbook/hamur/pull/1139) ([ffe1826](https://github.com/productdevbook/hamur/commit/ffe1826acb14ee18fdc746264e2417a70ff1c338))
  - Ignore comments in import bindings and plugin declarations - by [@productdevbook](https://github.com/productdevbook) in [#1137](https://github.com/productdevbook/hamur/pull/1137) ([e21e17b](https://github.com/productdevbook/hamur/commit/e21e17b9f2172e208168a4d18f56dc269f3cb31d))
  - Read handler options and aliases from the module binding - by [@productdevbook](https://github.com/productdevbook) in [#1136](https://github.com/productdevbook/hamur/pull/1136) ([94fed7b](https://github.com/productdevbook/hamur/commit/94fed7b8ce483713027ba5a61ef9f7f1453e1d1b))
  - Respect the build target of Markdown transforms - by [@productdevbook](https://github.com/productdevbook) in [#1135](https://github.com/productdevbook/hamur/pull/1135) ([1c43ffb](https://github.com/productdevbook/hamur/commit/1c43ffb725bcf27a3bd951ffe6291cc9413b5203))
  - Validate package outputs before replacing dist - by [@productdevbook](https://github.com/productdevbook) in [#1134](https://github.com/productdevbook/hamur/pull/1134) ([72a6537](https://github.com/productdevbook/hamur/commit/72a65374f0a37d07ed601c26ccde1cda9bb600b4))
  - Ignore commented island imports in builds and hot updates - by [@productdevbook](https://github.com/productdevbook) in [#1133](https://github.com/productdevbook/hamur/pull/1133) ([9e49280](https://github.com/productdevbook/hamur/commit/9e492800c5195f5b60f57ebd0078a5c756c83782))
  - Reject ambiguous named handler re-exports - by [@productdevbook](https://github.com/productdevbook) in [#1132](https://github.com/productdevbook/hamur/pull/1132) ([3379dc2](https://github.com/productdevbook/hamur/commit/3379dc2e862cc24ae88b3b7d00039ccf87d3defe))
  - Address fixed route params by their contents - by [@productdevbook](https://github.com/productdevbook) in [#1131](https://github.com/productdevbook/hamur/pull/1131) ([7ac84cb](https://github.com/productdevbook/hamur/commit/7ac84cbb113befd219a15cb38521cfb113353530))
  - Retain transitive CSS module compositions and comments - by [@productdevbook](https://github.com/productdevbook) in [#1130](https://github.com/productdevbook/hamur/pull/1130) ([0bac922](https://github.com/productdevbook/hamur/commit/0bac9221e44f7222551225d708d4d6deba2033eb))
  - Preserve text frames across WebSocket relays - by [@productdevbook](https://github.com/productdevbook) in [#1129](https://github.com/productdevbook/hamur/pull/1129) ([676ef4f](https://github.com/productdevbook/hamur/commit/676ef4f0766a05f4ddbcb87adcb25fe69757be66))
  - Preserve CRLF lines when writing an app key - by [@productdevbook](https://github.com/productdevbook) in [#1128](https://github.com/productdevbook/hamur/pull/1128) ([be26bad](https://github.com/productdevbook/hamur/commit/be26bad8863377d943a5972850f95594554a691c))
  - Honor MCP media preferences and structured text output - by [@productdevbook](https://github.com/productdevbook) in [#1127](https://github.com/productdevbook/hamur/pull/1127) ([cc2493c](https://github.com/productdevbook/hamur/commit/cc2493c71bbcf777c4bf65dc3014138cd1333ec9))
  - Read handler options past comments and quoted names - by [@productdevbook](https://github.com/productdevbook) in [#1126](https://github.com/productdevbook/hamur/pull/1126) ([6badc91](https://github.com/productdevbook/hamur/commit/6badc9164812ed63e5cd5d414d9b9a8c713eaada))
  - Resolve GraphQL scalar inputs and isolate resolver arguments - by [@productdevbook](https://github.com/productdevbook) in [#1125](https://github.com/productdevbook/hamur/pull/1125) ([78e400c](https://github.com/productdevbook/hamur/commit/78e400c0d9826d04f8bda938fa0a7c334a5ad8a9))
  - Separate fetch cache entries by service binding - by [@productdevbook](https://github.com/productdevbook) in [#1122](https://github.com/productdevbook/hamur/pull/1122) ([94494d7](https://github.com/productdevbook/hamur/commit/94494d700a1cb3cf44706f25b0e7726ee6691ecc))
  - Cancel multipart uploads rejected before the first file - by [@productdevbook](https://github.com/productdevbook) in [#1121](https://github.com/productdevbook/hamur/pull/1121) ([612a103](https://github.com/productdevbook/hamur/commit/612a1033b2cea11bc221fcb0339948cd1cfd9bcd))
  - Stop GraphQL subscription sources when event delivery fails - by [@productdevbook](https://github.com/productdevbook) in [#1120](https://github.com/productdevbook/hamur/pull/1120) ([128083e](https://github.com/productdevbook/hamur/commit/128083edd8cad9091162eef71e85115386d4e9b4))
  - Start prerender workers from one shared entry copy - by [@productdevbook](https://github.com/productdevbook) in [#1119](https://github.com/productdevbook/hamur/pull/1119) ([19b16e9](https://github.com/productdevbook/hamur/commit/19b16e95f796f2ac3e1dbf89dc861af00393a9e9))
  - Protect ISR seeds from concurrent changes and avoid unused markers - by [@productdevbook](https://github.com/productdevbook) in [#1118](https://github.com/productdevbook/hamur/pull/1118) ([85928f3](https://github.com/productdevbook/hamur/commit/85928f3bcf68caf943ed45eb3951cc7034c8ebe8))
  - Stop late cache readers joining expired fills - by [@productdevbook](https://github.com/productdevbook) in [#1117](https://github.com/productdevbook/hamur/pull/1117) ([1ff5135](https://github.com/productdevbook/hamur/commit/1ff5135ec99db2158257a076f30b8daa28459244))
  - Restore cached 204 and 205 responses without a body - by [@productdevbook](https://github.com/productdevbook) in [#1116](https://github.com/productdevbook/hamur/pull/1116) ([549c06d](https://github.com/productdevbook/hamur/commit/549c06d9d94d9a1604f79f9cd404dc7418eae435))
  - Observe pending GraphQL work when execution throws - by [@productdevbook](https://github.com/productdevbook) in [#1113](https://github.com/productdevbook/hamur/pull/1113) ([323dff8](https://github.com/productdevbook/hamur/commit/323dff8c7678ff05295c3695f09e1190b736c626))
  - Finish cookie and session writes before caching answers - by [@productdevbook](https://github.com/productdevbook) in [#1112](https://github.com/productdevbook/hamur/pull/1112) ([90c6726](https://github.com/productdevbook/hamur/commit/90c67264115c968156619698dc8b08fedcb75021))
  - Report the handler selected after rewrites and content negotiation - by [@productdevbook](https://github.com/productdevbook) in [#1107](https://github.com/productdevbook/hamur/pull/1107) ([0b88346](https://github.com/productdevbook/hamur/commit/0b883466f7348b6aa5519a648bf35f938b9251e2))
  - Omit inherited values from matched route parameters - by [@productdevbook](https://github.com/productdevbook) in [#1102](https://github.com/productdevbook/hamur/pull/1102) ([0bcc6a9](https://github.com/productdevbook/hamur/commit/0bcc6a96f3093ce3b023855838aa691e458c83ae))
  - Preserve existing watcher files and restore dev config edit order - by [@productdevbook](https://github.com/productdevbook) in [#1101](https://github.com/productdevbook/hamur/pull/1101) ([db286fd](https://github.com/productdevbook/hamur/commit/db286fddb85f5a2a77031402a4a804fbef864cd5))
  - Skip build cache storage when inputs change during compilation - by [@productdevbook](https://github.com/productdevbook) in [#1100](https://github.com/productdevbook/hamur/pull/1100) ([9ca2800](https://github.com/productdevbook/hamur/commit/9ca28008482728881f7812fd722b271174ef6e95))
  - Preserve after callback order during request disposal - by [@productdevbook](https://github.com/productdevbook) in [#1099](https://github.com/productdevbook/hamur/pull/1099) ([d7aa10c](https://github.com/productdevbook/hamur/commit/d7aa10c2b080dfd390562201d7ab4f4e121385cd))
  - Recheck expiry before removing a swept file - by [@productdevbook](https://github.com/productdevbook) in [#1098](https://github.com/productdevbook/hamur/pull/1098) ([9262497](https://github.com/productdevbook/hamur/commit/9262497b0f031e756c529ab4a3769d4088f910d3))
  - Relay text up to the topic payload limit - by [@productdevbook](https://github.com/productdevbook) in [#1097](https://github.com/productdevbook/hamur/pull/1097) ([dcc2b12](https://github.com/productdevbook/hamur/commit/dcc2b1267e3ce8bffde63d3f1233216f12621c33))
  - Prevent tasks from joining their own pending run - by [@productdevbook](https://github.com/productdevbook) in [#1096](https://github.com/productdevbook/hamur/pull/1096) ([9569fe8](https://github.com/productdevbook/hamur/commit/9569fe83276cebcd8aafb9876aa6c7129c7a0725))
  - Preserve text response bytes on buffered hosts - by [@productdevbook](https://github.com/productdevbook) in [#1095](https://github.com/productdevbook/hamur/pull/1095) ([770b217](https://github.com/productdevbook/hamur/commit/770b217a1d5fab2df169a1f633f9c4cc9ec60479))
  - Drain nested background work when serverless answers finish or fail - by [@productdevbook](https://github.com/productdevbook) in [#1093](https://github.com/productdevbook/hamur/pull/1093) ([6a595c5](https://github.com/productdevbook/hamur/commit/6a595c5b4af0834e6e077a25e993afcd6c0e056e))
  - Keep a request's headers for work after the answer on Bun - by [@productdevbook](https://github.com/productdevbook) in [#1092](https://github.com/productdevbook/hamur/pull/1092) ([9666984](https://github.com/productdevbook/hamur/commit/966698475e30b8aee46aaee6d7adc2b49cca3c57))
- **@hamur/adapter-angular**: Relink changed Angular packages even when their length is unchanged - by [@productdevbook](https://github.com/productdevbook) in [#1103](https://github.com/productdevbook/hamur/pull/1103) ([6a6294a](https://github.com/productdevbook/hamur/commit/6a6294a002d9fac022496d998c0399d2238dc8b7))
- **@hamur/adapter-preact**: Give useFormStatus the data of the post that was accepted - by [@productdevbook](https://github.com/productdevbook) in [#1178](https://github.com/productdevbook/hamur/pull/1178) ([1cb222e](https://github.com/productdevbook/hamur/commit/1cb222ee74a59dd5985182173bdc899bd55d956b))
- **@hamur/blob**: Retry replaced blob reads and separate cleanup from publication - by [@productdevbook](https://github.com/productdevbook) in [#1105](https://github.com/productdevbook/hamur/pull/1105) ([4d18d25](https://github.com/productdevbook/hamur/commit/4d18d2585e6b11dd328f2792d024f6f126ffd08d))
- **@hamur/content**: Snapshot live content filters before cache lookups - by [@productdevbook](https://github.com/productdevbook) in [#1104](https://github.com/productdevbook/hamur/pull/1104) ([299d0b5](https://github.com/productdevbook/hamur/commit/299d0b544776fc3724c32a0cb26cc78070dc9106))
- **@hamur/image**: Serve transformed images when cache reads fail - by [@productdevbook](https://github.com/productdevbook) in [#1106](https://github.com/productdevbook/hamur/pull/1106) ([5783e61](https://github.com/productdevbook/hamur/commit/5783e6102032ca965f23ec34c3cf738dc6fe18cd))
- **@hamur/polar**:
  - Capture Polar refund and usage inputs before waiting - by [@productdevbook](https://github.com/productdevbook) in [#1111](https://github.com/productdevbook/hamur/pull/1111) ([b13a4a5](https://github.com/productdevbook/hamur/commit/b13a4a59b5d37d966a06a35236fda31ad68f62bc))
  - Distinguish Polar payment time from order creation - by [@productdevbook](https://github.com/productdevbook) in [#1110](https://github.com/productdevbook/hamur/pull/1110) ([1a99bea](https://github.com/productdevbook/hamur/commit/1a99bea56f0a944844afdb290b849df3453e6ba1))
- **@hamur/pwa**: Refresh resized PWA icons when the source bytes change - by [@productdevbook](https://github.com/productdevbook) in [#1108](https://github.com/productdevbook/hamur/pull/1108) ([9c32a3e](https://github.com/productdevbook/hamur/commit/9c32a3e947265a0696ea020713879f15493e73a0))

### 🏎 Performance

- **hamur**:
  - Run a route's handler as one call object - by [@productdevbook](https://github.com/productdevbook) in [#1090](https://github.com/productdevbook/hamur/pull/1090) ([d4fbfb2](https://github.com/productdevbook/hamur/commit/d4fbfb24138d239b932399e429f155696a60878b))
  - Recognize exact JSON in the origin guard - by [@productdevbook](https://github.com/productdevbook) in [#1089](https://github.com/productdevbook/hamur/pull/1089) ([f33f6a6](https://github.com/productdevbook/hamur/commit/f33f6a6247ea5ec53cadb49d37e7e5e5f2c60aff))
  - Track the first JSON ancestor without a set - by [@productdevbook](https://github.com/productdevbook) in [#1088](https://github.com/productdevbook/hamur/pull/1088) ([df98791](https://github.com/productdevbook/hamur/commit/df98791b99a15435058b7afa2ae1cb5f33341930))
  - Reuse the declared body length and recognize exact JSON input - by [@productdevbook](https://github.com/productdevbook) in [#1087](https://github.com/productdevbook/hamur/pull/1087) ([9a7975d](https://github.com/productdevbook/hamur/commit/9a7975d1c49671ec8db8bfedf4ff1d878a8d774a))
  - Merge answer masks directly and remember empty route params - by [@productdevbook](https://github.com/productdevbook) in [#1086](https://github.com/productdevbook/hamur/pull/1086) ([cc7f0af](https://github.com/productdevbook/hamur/commit/cc7f0af3dbad68f050bc61bee819e9abb3de36bb))
  - Compose handler calls once per route plan - by [@productdevbook](https://github.com/productdevbook) in [#1085](https://github.com/productdevbook/hamur/pull/1085) ([c9b3af0](https://github.com/productdevbook/hamur/commit/c9b3af0fb49fce6981d15dc7b5604f1ba13ea039))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.8.0...v0.8.1)

## 0.8.0 (2026-12-25)

A shop using [Polar](https://polar.sh) can now let customers manage their purchases, seats and subscriptions in the app.

- **Plans and teams.** Sell seats or units, change quantities and bill every few weeks or months. For quarterly billing, use `interval: "month"` with `intervalCount: 3`. Several apps can share one Polar organization.
- **After the sale.** Customers can cancel, pause or resume a plan, view orders and invoices, manage license keys and download files. Your shop can issue full or partial refunds and hear when a payment is disputed.
- **Fewer repeat payments.** Checkout checks for paid orders even while benefits are pending. After a card-free trial ends, checkout returns `unpaid` so you can offer the billing portal. An older checkout can still be paid, so a payment event can identify an earlier order for you to review. Your shop decides whether to refund it.
- **Prices and integrations.** Archived products leave the price list. You can show tiers and choose a price by currency. `polarRequest` checks known API calls and types their replies.
- **Elsewhere in Hamur.** Qwik gains `@hamur/image/qwik`, `@hamur/icon/qwik` and `@hamur/og-image/qwik`. Qwik builds also work with the WebAssembly optimizer alone. On the server, `useTranslation(event, code)` selects a language without changing the request’s locale. `useSeoMeta` supports article metadata and warns about unknown keys in development. Upgrades can continue after a failed install and handle apps with older load files.

**Upgrading:** run `hamur upgrade --major`, then `hamur build`. The steps below are for shops using `@hamur/polar`.

**Before deploying a shop**, apply Polar migrations `0002` through `0008` to the production database with `hamur db migrate --prod`. Add `dispute.created` and `dispute.updated` to your existing webhook subscriptions. Keep your current token permissions and check the ones you use.

- **Plans and account deletion** need `subscriptions:read` and `subscriptions:write`, including for ended trials.
- **Checkout, orders and invoices** need `orders:read`. To identify duplicate payments, also grant `events:read` if you do not already have `events:write`.
- **Refunds** need `orders:read`, `products:read`, `refunds:read` and `refunds:write`. Ending the plan also needs `subscriptions:write`. A refund alone leaves access and future charges in place. **Dispute updates** need `disputes:read` to recover missed webhooks.
- **Seats** need `benefits:read`, `members:read`, `members:write`, `customer_seats:read` and `customer_seats:write`.
- **Licenses** need `license_keys:read` to list keys and `license_keys:write` with `products:read` to check, activate or release them. **Downloads** need `customer_sessions:write`.

### What to change

- **Customers.** Never use the same string for a team and a user. Give the team an ID like `team:42`. Set `per: "seat"` on each seat product and return `member` and `pays` from your team’s customer function.
- **Checkout and plan changes.** Handle `elsewhere` for a subscription outside this shop, `discount` for a refused discount and `quantity` for an invalid count. `subscribed` and `unpaid` now name a product. `changePlan` can return `quantity` when the products count differently, or `several` even with just one active plan. Pass `{ from: currentProduct }` to narrow the choice.
- **Products and billing.** If you construct these objects, add `intervalCount` to products and billing subscriptions, and `quantity` to subscriptions. Include `prices`, `per`, `least`, `most`, `tiering`, `tiers` and `tierCurrency` on products. A fixed price beside tiers can be only part of the total. Include `dispute` on orders.
- **Events.** Access grants and revocations carry `member`, the user ID for a seat or `null` for the whole customer. Paid orders carry `quantity` and `duplicateOf`. Use `null` when the count or earlier order is unknown.
- **API calls and tests.** For a known `polarRequest` template such as `/v1/orders/{id}`, pass `{ params: { id } }`. A plain string outside the contract still works. Add `endTrial`, `dispute`, `answer` and `benefit` to `FakePolar` mocks. Support both license and file fixtures in `benefit`, and `quantity` and `grant: false` in `pay`.
- **Download links.** Share the app link from `getDownloads`. Anyone with Polar’s signed address can download the file for one hour, even after access ends.

### 🚨 Breaking Changes

- **@hamur/polar**:
  - FakePolar.benefit mocks must accept file fixtures as well as license options. Existing calls keep their form. - in [#1083](https://github.com/productdevbook/hamur/pull/1083) ([651e1e8](https://github.com/productdevbook/hamur/commit/651e1e8b51e0c9f876473dd70063db0c7703f819))
  - Add benefit to FakePolar mocks. License handlers need license_keys:write and products:read. Listing keys needs license_keys:read. - in [#1082](https://github.com/productdevbook/hamur/pull/1082) ([9549017](https://github.com/productdevbook/hamur/commit/9549017b9a91ead07667ab24f669321548508b8e))
  - Known templates now check the method, parameters, query and body and return the documented response. Supply params for placeholders and add answer to FakePolar mocks. Plain string paths still return unknown. - in [#1081](https://github.com/productdevbook/hamur/pull/1081) ([b7bb1fd](https://github.com/productdevbook/hamur/commit/b7bb1fde3c50419d69fa96460009919a05429b08))
  - Include dispute in constructed Order objects and implement dispute in FakePolar mocks. Apply 0008_disputes before deployment, subscribe to dispute.created and dispute.updated, and grant disputes:read for repair. - in [#1080](https://github.com/productdevbook/hamur/pull/1080) ([5aec51a](https://github.com/productdevbook/hamur/commit/5aec51a4fdae9ead52cb9163f2ebbc91f11eee84))
  - Handle quantity in exhaustive checkout and plan failure messages and unit in product pricing. Include quantity in constructed billing subscriptions and paid events, and the pricing fields in Product fixtures. Apply 0006_quantity before deploying. - in [#1077](https://github.com/productdevbook/hamur/pull/1077) ([0379ce6](https://github.com/productdevbook/hamur/commit/0379ce661d0cbc0024c51fb83060114de3852677))
  - PolarAccessGranted and PolarAccessRevoked require member. Set it to null for customer grants or to the app user ID for seats. Apply the members migration before deploying. - in [#1073](https://github.com/productdevbook/hamur/pull/1073) ([3102d7d](https://github.com/productdevbook/hamur/commit/3102d7da9116b786b8ee5d9f7ffc54667d74260d))
  - PolarOrderPaid requires duplicateOf. Set it to null when constructing a payment without a known earlier order. Apply the checkout migration before deploying. - in [#1072](https://github.com/productdevbook/hamur/pull/1072) ([05fef12](https://github.com/productdevbook/hamur/commit/05fef12a28290dfdb707a1a1ad062b024754e7bf))
  - Handle the new discount reason in exhaustive checks of CheckoutFailure. A rejected discount now returns 409 and the buyer can choose to retry without it. - in [#1069](https://github.com/productdevbook/hamur/pull/1069) ([f6bec5d](https://github.com/productdevbook/hamur/commit/f6bec5dd070d78ffa66f6d69dc5383951705aa9b))
  - `startCheckout` needs `orders:read` to check one-time products with benefits. Tests can pass grant: false to fakePolar.pay to leave those benefits pending. - in [#1068](https://github.com/productdevbook/hamur/pull/1068) ([e4109d8](https://github.com/productdevbook/hamur/commit/e4109d89274a77f4e874f588703da941b2bc15fe))
  - Give deleteCustomer subscriptions:read and subscriptions:write even without open checkouts so it can revoke ended trials. FakePolar implementations must provide endTrial(customer, product). - in [#1067](https://github.com/productdevbook/hamur/pull/1067) ([07b99e9](https://github.com/productdevbook/hamur/commit/07b99e92c369f630deb2aa154df91dd9e48a8857))
  - `changePlan` returns `several` when an unpaid or paused plan is open beside an active one. Pass { from: currentProduct } to select a single subscription. - in [#1065](https://github.com/productdevbook/hamur/pull/1065) ([35d8997](https://github.com/productdevbook/hamur/commit/35d8997e255e610eec1bc14a7562353bc23172cd))
  - Product and the subscriptions of Billing have the new field intervalCount, which a value of these types that an app writes itself needs. - in [#1044](https://github.com/productdevbook/hamur/pull/1044) ([f4cb920](https://github.com/productdevbook/hamur/commit/f4cb9204425694a110e8cd2a544f87f32e18c25e))
  - `startCheckout` answers `{ reason: "elsewhere" }` for a customer whose only subscription is to a product that polar.products does not list, where it answered "subscribed" or "unpaid" with product: null. changePlan answers "none" there, so keep a plan in polar.products for as long as customers have it. - in [#1041](https://github.com/productdevbook/hamur/pull/1041) ([0e59a12](https://github.com/productdevbook/hamur/commit/0e59a12d0a6a8c5419c6592348b552911d6e6110))
  - Declarations of `@hamur/polar`: changed `PolarAccessGranted`, `PolarAccessRevoked`, `PolarOrderPaid`
  - Declarations of `@hamur/polar/server`: changed `Billing`, `CheckoutFailure`, `CheckoutOptions`, `PlanFailure`, `PolarRequestOptions`, `Product`, `polarRequest`
  - Declarations of `@hamur/polar/test`: changed `FakePolar`

### 🚀 Features

- **hamur**: Support article metadata and warn about unknown useSeoMeta keys in dev ([#1038](https://github.com/productdevbook/hamur/issues/1038)) - in [#1040](https://github.com/productdevbook/hamur/pull/1040) ([e242f2c](https://github.com/productdevbook/hamur/commit/e242f2c11001a1942825ee025f5f369c29038bb8))
- **@hamur/i18n**: Select a translator by locale on the server ([#1039](https://github.com/productdevbook/hamur/issues/1039)) - in [#1042](https://github.com/productdevbook/hamur/pull/1042) ([497fbbc](https://github.com/productdevbook/hamur/commit/497fbbcef5fb1d948dc66b4c807e6034b54c9a69))
- **@hamur/image**: Add the Qwik entry of @hamur/image, @hamur/icon and @hamur/og-image - in [#1031](https://github.com/productdevbook/hamur/pull/1031) ([f100166](https://github.com/productdevbook/hamur/commit/f1001660524b73d24a27e8c927e5d0ac97cbaf5d))
- **@hamur/polar**:
  - List purchased files and check access on download ([#1063](https://github.com/productdevbook/hamur/issues/1063)) - in [#1083](https://github.com/productdevbook/hamur/pull/1083) ([651e1e8](https://github.com/productdevbook/hamur/commit/651e1e8b51e0c9f876473dd70063db0c7703f819))
  - List, check and activate license keys ([#1062](https://github.com/productdevbook/hamur/issues/1062)) - in [#1082](https://github.com/productdevbook/hamur/pull/1082) ([9549017](https://github.com/productdevbook/hamur/commit/9549017b9a91ead07667ab24f669321548508b8e))
  - Type polarRequest from the pinned API ([#1061](https://github.com/productdevbook/hamur/issues/1061)) - in [#1081](https://github.com/productdevbook/hamur/pull/1081) ([b7bb1fd](https://github.com/productdevbook/hamur/commit/b7bb1fde3c50419d69fa96460009919a05429b08))
  - Notify apps of payment disputes and recover missed updates ([#1060](https://github.com/productdevbook/hamur/issues/1060)) - in [#1080](https://github.com/productdevbook/hamur/pull/1080) ([5aec51a](https://github.com/productdevbook/hamur/commit/5aec51a4fdae9ead52cb9163f2ebbc91f11eee84))
  - Manage seats and claim invitations by verified address ([#1059](https://github.com/productdevbook/hamur/issues/1059)) - in [#1078](https://github.com/productdevbook/hamur/pull/1078) ([064d3c1](https://github.com/productdevbook/hamur/commit/064d3c1a1a711e4cc3d624b02a63e9a2d0295adc))
  - Sell and change quantities of seats and units ([#1058](https://github.com/productdevbook/hamur/issues/1058)) - in [#1077](https://github.com/productdevbook/hamur/pull/1077) ([0379ce6](https://github.com/productdevbook/hamur/commit/0379ce661d0cbc0024c51fb83060114de3852677))
  - Show payers their orders and invoices ([#1057](https://github.com/productdevbook/hamur/issues/1057)) - in [#1076](https://github.com/productdevbook/hamur/pull/1076) ([bab6de1](https://github.com/productdevbook/hamur/commit/bab6de10add9f53267c49e907001f6d6e5aa19d5))
  - Refund an order once from an admin action ([#1056](https://github.com/productdevbook/hamur/issues/1056)) - in [#1075](https://github.com/productdevbook/hamur/pull/1075) ([c92576d](https://github.com/productdevbook/hamur/commit/c92576d904f3e8afd68f71571ede5658b10187db))
  - Cancel, pause and resume subscriptions from the app ([#1055](https://github.com/productdevbook/hamur/issues/1055)) - in [#1074](https://github.com/productdevbook/hamur/pull/1074) ([b75c0ad](https://github.com/productdevbook/hamur/commit/b75c0adbe87efff5fdd159bfc0bdc2bf790d40ef))
  - Scope access to seat holders and assign the first seat to the buyer ([#1051](https://github.com/productdevbook/hamur/issues/1051), [#1054](https://github.com/productdevbook/hamur/issues/1054)) - in [#1073](https://github.com/productdevbook/hamur/pull/1073) ([3102d7d](https://github.com/productdevbook/hamur/commit/3102d7da9116b786b8ee5d9f7ffc54667d74260d))
  - Claim the customer of another app of the organization ([#1036](https://github.com/productdevbook/hamur/issues/1036)) - in [#1053](https://github.com/productdevbook/hamur/pull/1053) ([09e3d7c](https://github.com/productdevbook/hamur/commit/09e3d7c059e0759027df08783b96c4f027a7a17b))
  - Plans that are paid every few intervals ([#1037](https://github.com/productdevbook/hamur/issues/1037)) - in [#1044](https://github.com/productdevbook/hamur/pull/1044) ([f4cb920](https://github.com/productdevbook/hamur/commit/f4cb9204425694a110e8cd2a544f87f32e18c25e))
  - Release @hamur/polar, with its guide and an example shop - in [#1026](https://github.com/productdevbook/hamur/pull/1026) ([a995cfb](https://github.com/productdevbook/hamur/commit/a995cfbfeee76c553eb9e971ba7bdeac774ccbb3))

### 🐞 Bug Fixes

- **hamur**: Carry hamur upgrade through an app with load files - in [#1028](https://github.com/productdevbook/hamur/pull/1028) ([1c8c1d7](https://github.com/productdevbook/hamur/commit/1c8c1d70b3758f71fc611fa020ce1094a65f4f35))
- **@hamur/adapter-qwik**: Compile a Qwik app where the optimizer has only its WebAssembly build - in [#1033](https://github.com/productdevbook/hamur/pull/1033) ([32da410](https://github.com/productdevbook/hamur/commit/32da410625faa7660dca42fd52ecd923dc3aa726))
- **@hamur/polar**:
  - Identify duplicate payments from overlapping checkouts ([#1048](https://github.com/productdevbook/hamur/issues/1048)) - in [#1072](https://github.com/productdevbook/hamur/pull/1072) ([05fef12](https://github.com/productdevbook/hamur/commit/05fef12a28290dfdb707a1a1ad062b024754e7bf))
  - Show only unambiguous prices and clarify billing outcomes ([#1052](https://github.com/productdevbook/hamur/issues/1052)) - in [#1071](https://github.com/productdevbook/hamur/pull/1071) ([cb45338](https://github.com/productdevbook/hamur/commit/cb4533865a3e3bb44ea11d087f61d8a8732ca074))
  - Leave archived products off the pricing page ([#1049](https://github.com/productdevbook/hamur/issues/1049)) - in [#1070](https://github.com/productdevbook/hamur/pull/1070) ([aa6f6cf](https://github.com/productdevbook/hamur/commit/aa6f6cffb1b042f77fb903419a46cfd36fa58b9e))
  - Return a checkout failure for a refused discount ([#1050](https://github.com/productdevbook/hamur/issues/1050)) - in [#1069](https://github.com/productdevbook/hamur/pull/1069) ([f6bec5d](https://github.com/productdevbook/hamur/commit/f6bec5dd070d78ffa66f6d69dc5383951705aa9b))
  - Prevent repeat payments while benefits await activation ([#1047](https://github.com/productdevbook/hamur/issues/1047)) - in [#1068](https://github.com/productdevbook/hamur/pull/1068) ([e4109d8](https://github.com/productdevbook/hamur/commit/e4109d89274a77f4e874f588703da941b2bc15fe))
  - Send customers with ended trials to the portal ([#1046](https://github.com/productdevbook/hamur/issues/1046)) - in [#1067](https://github.com/productdevbook/hamur/pull/1067) ([07b99e9](https://github.com/productdevbook/hamur/commit/07b99e92c369f630deb2aa154df91dd9e48a8857))
  - Recover older fake order intervals from their dates ([#1037](https://github.com/productdevbook/hamur/issues/1037), [#1064](https://github.com/productdevbook/hamur/issues/1064)) - in [#1066](https://github.com/productdevbook/hamur/pull/1066) ([4d8d1b0](https://github.com/productdevbook/hamur/commit/4d8d1b0b6e36cd74aa3f1bdd444da4865f312359))
  - Require a unique subscription before changing a plan ([#1045](https://github.com/productdevbook/hamur/issues/1045)) - in [#1065](https://github.com/productdevbook/hamur/pull/1065) ([35d8997](https://github.com/productdevbook/hamur/commit/35d8997e255e610eec1bc14a7562353bc23172cd))
  - Keep billing periods on upgrade with mysql2 and older fake orders ([#1037](https://github.com/productdevbook/hamur/issues/1037)) - in [#1064](https://github.com/productdevbook/hamur/pull/1064) ([e84ddb7](https://github.com/productdevbook/hamur/commit/e84ddb7dcde828dddbfdbec124868ffa75d2dbb8))
  - Leave the subscriptions of another app of the organization alone ([#1035](https://github.com/productdevbook/hamur/issues/1035)) - in [#1041](https://github.com/productdevbook/hamur/pull/1041) ([0e59a12](https://github.com/productdevbook/hamur/commit/0e59a12d0a6a8c5419c6592348b552911d6e6110))

### 📖 Documentation

- Add today's benchmark run ([b4da52e](https://github.com/productdevbook/hamur/commit/b4da52e02caca0769b1d19a2ae7c2fdf38fa90f3))
- Add a page on the playground and link the examples to it - in [#1034](https://github.com/productdevbook/hamur/pull/1034) ([fd24162](https://github.com/productdevbook/hamur/commit/fd24162bcfaa9fac19f71541b109962d851021d5))
- Show the pagination sample in Qwik - in [#1030](https://github.com/productdevbook/hamur/pull/1030) ([76c38c9](https://github.com/productdevbook/hamur/commit/76c38c96127d3cf8c039c386f33be98c68187dee))
- Add today's benchmark run ([d81fcde](https://github.com/productdevbook/hamur/commit/d81fcdeb5b9ec985fff80173371bec56d7e01809))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.7.0...v0.8.0)

## 0.7.0 (2026-12-24)

A page is quicker to see and quicker to use in this release, and a tap made before its code runs is no longer lost.

- **Faster first load.** The scripts of a page stand behind its content, so it paints before they load: a docs page on a phone profile at 1.6 Mbit/s went from 1.93 to 0.81 s. The code a site always starts with comes in a few files instead of a hundred.
- **Taps before hydration.** What a visitor taps, chooses or sends before the app runs is kept, and answered once that part of the page is ready.
- **Less work per request** on the server, for pages with many links, in the cache and on Node. Large apps build with less work and send smaller pages.
- **`hamur dev`** updates the open page after every kind of save, in every UI library.
- **Redis, S3 and queues.** A Redis or an S3 that does not answer no longer holds a request, tasks stop before a server shuts down, and a failed write leaves nothing half done.
- **Migration guides** were followed word for word on real apps, and what those apps met is fixed. [migrate.hamur.dev](https://migrate.hamur.dev) has a prompt for each framework.

The core is ready for payments with [Polar](https://polar.sh): `@hamur/polar` comes to npm as a package of its own, right after this release.

**Upgrading:** run `hamur upgrade --major`, then `hamur build`. Most apps have nothing to change; the list below has every case.

### What to change

- **Route rules and redirects:** a key that nothing reads fails the build. Fix its spelling or remove it.
- **`useAction` and `useForm`:** the state and the result no longer have the type of a returned `redirect()`. Remove a check for one.
- **Vue:** what `useFetch` and `useAsyncData` return can be awaited. An async function that returns it directly gives its result after the read.
- **`getCachedData`:** the app it receives has no `head`. Call `useHead()` in the component.
- **`@hamur/content`:** the `format` of an image is one of the formats Hamur reads, no longer any string.
- **An adapter of your own:** read `app.head` and `app.asyncData` of an island's app through `headOf(app)` and `asyncDataOf(app)` of `hamur/adapter`, or take `wholeApp(app)`.

### 🚨 Breaking Changes

- **hamur**:
  - A key of a route rule or a redirect that nothing reads fails the build, so fix its spelling or remove it. With @hamur/content, the format of an image is one of the formats Hamur reads and no longer any string. - in [#998](https://github.com/productdevbook/hamur/pull/998) ([66f2fef](https://github.com/productdevbook/hamur/commit/66f2fef2f2afc5dd6de3eea760f7d48d6b19cc5c))
- **@hamur/adapter-preact**: The app that getCachedData receives has no head; call useHead() in the component. An adapter outside this repository reads app.head and app.asyncData of an island's app through headOf(app) and asyncDataOf(app) of hamur/adapter, or takes wholeApp(app). - in [#1009](https://github.com/productdevbook/hamur/pull/1009) ([146cf34](https://github.com/productdevbook/hamur/commit/146cf3474cb2855f38b64ac9ab41a9a5d96e18bc))
- **@hamur/adapter-qwik**: The state of useAction and the result of useForm no longer have the type of a returned redirect(), so remove a check for one. In Vue, what useFetch and useAsyncData return can be awaited: an async function that returns it directly gives its result after the read. - in [#986](https://github.com/productdevbook/hamur/pull/986) ([f11eb80](https://github.com/productdevbook/hamur/commit/f11eb80f7a944710f7b60574fb6b85f415757c25))

### 🚀 Features

- Link the project's account on X - in [#1004](https://github.com/productdevbook/hamur/pull/1004) ([eb7e032](https://github.com/productdevbook/hamur/commit/eb7e032eee060c8500e5421110b92d9b41e42312))
- **polar:** Usage billing, guest checkout and deleted accounts - in [#989](https://github.com/productdevbook/hamur/pull/989) ([312da72](https://github.com/productdevbook/hamur/commit/312da72979a3de72a607da8a805466b5cd7b0185))
- **polar:** Events for the app, and a task that repairs missed webhooks - in [#981](https://github.com/productdevbook/hamur/pull/981) ([abb8a71](https://github.com/productdevbook/hamur/commit/abb8a711a757ec5ff8ba8188ab315c91e3263aab))
- **polar:** Play Polar in hamur dev and in tests - in [#971](https://github.com/productdevbook/hamur/pull/971) ([d7d5de6](https://github.com/productdevbook/hamur/commit/d7d5de6d1b0e1811e4ba276228241d9efbb67458))
- **docs:** Show the site's new look when a page is shared - in [#952](https://github.com/productdevbook/hamur/pull/952) ([6e159ef](https://github.com/productdevbook/hamur/commit/6e159efce91368c1a1f4955e17b384ec498408b7))
- **hamur**:
  - Keep a tap made before hydration and answer it after - in [#1010](https://github.com/productdevbook/hamur/pull/1010) ([06ec5f0](https://github.com/productdevbook/hamur/commit/06ec5f0120566dd9ca5ac84e44c30fb929119ac4))
  - Hamur polar check and sync, and a Polar tab in the devtools - in [#999](https://github.com/productdevbook/hamur/pull/999) ([1a3e442](https://github.com/productdevbook/hamur/commit/1a3e442372f9a0dd4732c78ae63744e34c4d28ce))
  - Migrate.hamur.dev, share cards and the CI run on hamur.dev - in [#993](https://github.com/productdevbook/hamur/pull/993) ([eb8edb8](https://github.com/productdevbook/hamur/commit/eb8edb8c1903bdb7be4ce398efcb27861e173bab))
  - Sell products, open the portal and change plans - in [#976](https://github.com/productdevbook/hamur/pull/976) ([94519ed](https://github.com/productdevbook/hamur/commit/94519edf331a636f34c25614c66a0f243f8c2131))
  - Keep what a customer has and say who may open what - in [#968](https://github.com/productdevbook/hamur/pull/968) ([4183a63](https://github.com/productdevbook/hamur/commit/4183a638fb5ca00535e85c9076d543457a79b87c))
  - Add the package, its tables and the client of Polar - in [#967](https://github.com/productdevbook/hamur/pull/967) ([ef20a62](https://github.com/productdevbook/hamur/commit/ef20a62f6e7774a215c683627fca9025eb3e6a2b))
- **@hamur/devtools**: The dome of dough sits on a keyboard key, on every site - in [#1017](https://github.com/productdevbook/hamur/pull/1017) ([0e70fc6](https://github.com/productdevbook/hamur/commit/0e70fc663a1d4daee91f8d9a91874817e974e281))
- **@hamur/og-image**: Give every page of the menu its own Open Graph image - in [#958](https://github.com/productdevbook/hamur/pull/958) ([ab73840](https://github.com/productdevbook/hamur/commit/ab73840087dd4c75b41fdde05a00f40fe3c34ae6))

### 🐞 Bug Fixes

- **polar:** Tell access in order, and write nothing back for a deleted account - in [#1024](https://github.com/productdevbook/hamur/pull/1024) ([e92e219](https://github.com/productdevbook/hamur/commit/e92e219c616ded6bb342439f20e9256f33c175a1))
- **polar:** Read the buyer immediately when settlement takes no time - in [#1021](https://github.com/productdevbook/hamur/pull/1021) ([e58c71c](https://github.com/productdevbook/hamur/commit/e58c71c5433ce94f9d0eef852ed22aab31ed702c))
- Types of the UI site and of three UI parts agree with what runs - in [#1002](https://github.com/productdevbook/hamur/pull/1002) ([e0299bd](https://github.com/productdevbook/hamur/commit/e0299bd6dab12d92c649a0ec66cd2c1552891098))
- **polar:** Answer in the fake as Polar's sandbox does - in [#972](https://github.com/productdevbook/hamur/pull/972) ([6c80018](https://github.com/productdevbook/hamur/commit/6c80018820a2740a9c86e87f0c13ce4f6865d336))
- **hamur**:
  - Rewrite an import() after a string that ends in the word "import", and keep brackets in the file name of a code block - in [#1016](https://github.com/productdevbook/hamur/pull/1016) ([5921105](https://github.com/productdevbook/hamur/commit/59211059344e516e10fccdb763e087daadda047f))
  - Take the modules that work in Angular and Qwik apps in hamur module add - in [#1006](https://github.com/productdevbook/hamur/pull/1006) ([eaaea05](https://github.com/productdevbook/hamur/commit/eaaea0549ef6a86be3b857506ead23fcf66deea4))
  - What apps moved to Hamur met in the core, lighter large apps, and fixes to the cache, islands, dev and migration guides - in [#998](https://github.com/productdevbook/hamur/pull/998) ([66f2fef](https://github.com/productdevbook/hamur/commit/66f2fef2f2afc5dd6de3eea760f7d48d6b19cc5c))
  - Notice a silent Redis and bound the publishes that wait for it - in [#984](https://github.com/productdevbook/hamur/pull/984) ([6923fdb](https://github.com/productdevbook/hamur/commit/6923fdb2a7d27c22041ae00d7dd81719a6aad374))
  - Give up on a Redis that does not answer on Bun too - in [#980](https://github.com/productdevbook/hamur/pull/980) ([a0276a5](https://github.com/productdevbook/hamur/commit/a0276a5a1fc3553fe240df22f438e4b17421ab7c))
  - Send a request again when Node lost its pooled connection - in [#978](https://github.com/productdevbook/hamur/pull/978) ([9d86afb](https://github.com/productdevbook/hamur/commit/9d86afba570b3dd0397f0ba8c7634bba1d290cef))
  - Stop waiting for an S3 that does not answer - in [#977](https://github.com/productdevbook/hamur/pull/977) ([cebc73b](https://github.com/productdevbook/hamur/commit/cebc73b646d287a1c51c7ab12da77af8f18e27e3))
  - Recover missed saves of external files and restart inputs - in [#973](https://github.com/productdevbook/hamur/pull/973) ([cc54891](https://github.com/productdevbook/hamur/commit/cc54891fb0ac33ae7b5ddff1cf724b2799e47e8a))
  - Clearer errors for a second hamur and a full disk, and indexed CMS lists - in [#964](https://github.com/productdevbook/hamur/pull/964) ([3f85df4](https://github.com/productdevbook/hamur/commit/3f85df453a85b12e0de11407503733fad92bfe33))
  - Stop tasks before the drain waits, and start an app whose queue is in the database - in [#961](https://github.com/productdevbook/hamur/pull/961) ([fea0cb8](https://github.com/productdevbook/hamur/commit/fea0cb80012905734fd5077a9e7d30f5eca8b617))
  - Update the open page after every kind of save, in every UI library - in [#955](https://github.com/productdevbook/hamur/pull/955) ([b03fd6e](https://github.com/productdevbook/hamur/commit/b03fd6e03263b4760ccaaeca09b961f3b49fcb03))
  - Show no error on a reads edit and no old page after a content edit - in [#951](https://github.com/productdevbook/hamur/pull/951) ([ad95793](https://github.com/productdevbook/hamur/commit/ad95793058f9e870864c7354b2574fe26f2ada06))
- **@hamur/adapter-qwik**: What apps moved to Hamur met in the UI adapters - in [#986](https://github.com/productdevbook/hamur/pull/986) ([f11eb80](https://github.com/productdevbook/hamur/commit/f11eb80f7a944710f7b60574fb6b85f415757c25))
- **@hamur/cms**: Make every guide work when it is followed word for word - in [#963](https://github.com/productdevbook/hamur/pull/963) ([b2714c6](https://github.com/productdevbook/hamur/commit/b2714c612616bb4f4c0271182832c2f2c1aa6f73))
- **@hamur/db**:
  - Keep a late renewal from locking a queue row whose run has ended - in [#1023](https://github.com/productdevbook/hamur/pull/1023) ([07f0a8b](https://github.com/productdevbook/hamur/commit/07f0a8b94330854bc6d94089aeb3bf70cb1b081b))
  - Keep a failed write from leaving files or a half transaction behind - in [#969](https://github.com/productdevbook/hamur/pull/969) ([2274a85](https://github.com/productdevbook/hamur/commit/2274a8578dd87b823b3e7ce024fa37b2f5b6fd01))

### 🏎 Performance

- **hamur**:
  - Load a page's start in a few files instead of a hundred - in [#1015](https://github.com/productdevbook/hamur/pull/1015) ([efb15a3](https://github.com/productdevbook/hamur/commit/efb15a352ad3f8a5df872a37bd4a40979159280c))
  - Write the attributes of a link into one object - in [#1020](https://github.com/productdevbook/hamur/pull/1020) ([8110eb9](https://github.com/productdevbook/hamur/commit/8110eb9671be4f5175215e9274e2608ccff627f1))
  - Import an app plugin once in production, not once per request - in [#1018](https://github.com/productdevbook/hamur/pull/1018) ([46dcad7](https://github.com/productdevbook/hamur/commit/46dcad733a6bc1aa454c7e1fa6d86e36628150eb))
  - Render pages with many links faster on the server - in [#1011](https://github.com/productdevbook/hamur/pull/1011) ([c633855](https://github.com/productdevbook/hamur/commit/c633855d24299c1cab537117f82462605b51fc2b))
  - Less work per request in SSR, the cache and Node - in [#1007](https://github.com/productdevbook/hamur/pull/1007) ([2315130](https://github.com/productdevbook/hamur/commit/23151305e87429b36bf53f0a85127812aa47da32))
  - Paint before the scripts load - in [#1003](https://github.com/productdevbook/hamur/pull/1003) ([8aa682b](https://github.com/productdevbook/hamur/commit/8aa682bc8f94234b54298717cbeca316c6734ac9))
  - Smaller pages for large apps, less work in builds and prerendering - in [#1001](https://github.com/productdevbook/hamur/pull/1001) ([7580649](https://github.com/productdevbook/hamur/commit/75806493c05ba432d3f4308fbaf4fc869ed4589e))
  - Reuse self-contained Vue and Svelte server compiles across rebuilds - in [#953](https://github.com/productdevbook/hamur/pull/953) ([1b64738](https://github.com/productdevbook/hamur/commit/1b64738c7222598142b598024fdc7a2b00b3372b))
- **@hamur/adapter-preact**: Load less code for a page with islands - in [#1009](https://github.com/productdevbook/hamur/pull/1009) ([146cf34](https://github.com/productdevbook/hamur/commit/146cf3474cb2855f38b64ac9ab41a9a5d96e18bc))

### 📖 Documentation

- Show every group of the docs in the menu of each docs page - in [#1022](https://github.com/productdevbook/hamur/pull/1022) ([4620c75](https://github.com/productdevbook/hamur/commit/4620c75650edcdf814e520e1086bfa494b83a3e7))
- **web:** Redesign server.hamur.dev - in [#1008](https://github.com/productdevbook/hamur/pull/1008) ([8a218b9](https://github.com/productdevbook/hamur/commit/8a218b9203434ea5d6742990ec46d94dc1d4befa))
- Install version 0.2.0 of the VS Code extension - in [#954](https://github.com/productdevbook/hamur/pull/954) ([58ddd92](https://github.com/productdevbook/hamur/commit/58ddd926f5257f04fa39970ef7418a27e5e8e04a))
- Add today's benchmark run ([aeeea41](https://github.com/productdevbook/hamur/commit/aeeea418430027063e055213782c066e1ef74aee))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.6.0...v0.7.0)

## 0.6.0 (2026-12-23)

The reads release. A page, a layout and a slot page now name their data in the file itself, and load files are gone:

```tsx
import { param, read, useData } from "@hamur/adapter-react"
import { getPost } from "#server"

export const reads = { post: read(getPost, { id: param("id") }) }

export default function Post() {
  const { post } = useData(reads)
  return <h1>{post.title}</h1>
}
```

The build reads that declaration without running it. So a click can ask for the data beside the page's code instead of after it, a value is kept by its handler and its input, and `hamur routes` lists what each page reads and when it starts. [Data](https://server.hamur.dev/data) shows all of it.

The rest of the release: a server built by `hamur` runs on Node 26 or newer, or on Bun; `hamur audit` reports how a built site loads, and `hamur audit --rules seo` replaces `hamur seo audit`; a Qwik page can hold islands of other libraries; and the server and the build do less work for each request and page.

**Upgrading:** run `hamur upgrade --major`, commit, then `hamur upgrade --fix --dry-run` to see the change and `hamur upgrade --fix` to write it. It moves a load file into its page, writes a handler in `server/` where the load had code of its own, and prints a line for each file to check or to finish by hand. [From `.load.ts` to `reads`](https://server.hamur.dev/cli#from-loadts-to-reads) has the rules.

### From load files to reads

#### Load files fail the build

A `.load` file beside a page or a layout stops the build and `hamur dev`:

```text
HAMUR_E1507 load files are gone; the page names its data in export const reads. Run: hamur upgrade --fix
```

The command does not read a `.load.tsx` or `.load.jsx` file. Write its reads by hand and delete it.

#### What `hamur upgrade --fix` leaves to you

It leaves a load file as it is, with the reason and the line, when a part of it has no new place:

- constants and values of the URL, which the component can hold itself
- `parent()`, `context`, `depends()`, `prime()`, the `fetch` of the load and the whole `query`
- `head`, `headers` and `blocking = false`
- a call of a handler that is not a `GET`, or of a module's API
- data that another file reads with `useRouteData`, `useMatches` or `useData`
- code of its own on a page that ran its load on the server alone, since a handler has an address anyone can call
- a load file beside a Markdown page, in a layer, or imported by another file

The [full list](https://server.hamur.dev/cli#from-loadts-to-reads) is in the docs. Read each handler it wrote: check what it answers to a caller that is not the page. Route middleware of the page does not stand before that address.

#### What to write instead

| Gone                                                 | Write                                                                                                                             |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `load`                                               | `export const reads`, with a `GET` handler, or a function of `app/` in an app without a server                                    |
| a promise the load did not await, `blocking = false` | `read(fn, input, { lazy: true })` and `Await`                                                                                     |
| `params`                                             | `param("id")` for each                                                                                                            |
| `query`, `search`, `searchKeys`                      | `searchParam("page")` for each key. For keys you cannot name, `useAsyncData(handler, () => input)` in the component               |
| `parent()`, one load that waits for another          | one handler that calls the other. During one request a `GET` handler runs once per input                                          |
| `context`, a value of route middleware               | the handler's own `middleware`                                                                                                    |
| `draft`                                              | `useDraftMode(event).enabled` in the handler                                                                                      |
| a load that skips its call                           | a handler that answers with an empty value                                                                                        |
| a constant, a spread or a computed input             | a literal in the declaration, or the code in the handler                                                                          |
| `depends("posts")` and `router.refresh("posts")`     | `router.refresh(listPosts)`, or `router.refresh([getPost, listPosts])`                                                            |
| `untrack`, `noteDependency`                          | nothing: a read depends on its handler and its input                                                                              |
| `prime`                                              | nothing: `useAsyncData(handler, input)` takes the value of a read with the same handler and input                                 |
| `head`                                               | `useHead` or `useSeoMeta` in the component, with the data of the read                                                             |
| `headers`, `parentHeaders`, `setHeaders`             | `useResponseHeader` in the component, or a route rule for a fixed value                                                           |
| `serialization`                                      | nothing for `"always"`. To keep data out of the document, an [island page](https://server.hamur.dev/rendering-modes#island-pages) |
| `entries` as a function                              | a literal list, or a handler: `export const entries = listPostParams` in the page                                                 |
| `export const dynamicParams`                         | `meta.dynamicParams` in the page                                                                                                  |

#### Changed and removed names

- **`useData()` takes its declaration.** Write `useData(reads)`, in Angular `injectData(reads)`. `useData()`, `useData<T>()` and `useData("name")` are gone. For the data of a page or a layout above, import its `reads` and pass them.
- **`useRouteData`** is gone, with `injectRouteData`, `RouteDataName` and `RouteDataOf`. `useMatches()` stays; the `data` of a match holds the values by the name of the read.
- **`router.refresh("key")`** runs the `useAsyncData` and `useFetch` entries of that key and nothing of the page. Name the handler to run a read again.
- **`navigate(to, { refresh: ["key"] })`** is gone. Call `router.refresh(handler)` after the navigation, or pass `refreshAll: true`.
- **`router.prefetch(to)`** still resolves to `{ type: "loaded" }`, without `data`.
- **`hamur/app`** no longer exports `Load`, `LoadContext`, `LoadHead`, `Loader`, `LoaderContext`, `SharedLoaderContext`, `LoaderData`, `HamurLoaders` and `noteDependency`. The generated `Route.Load`, `Route.LoadContext`, `Route.LoadData` and `Route.ParentData` are gone too.
- **`@hamur/i18n/load`** is gone. In a handler, use `useTranslation(event)` of `@hamur/i18n/server`, and pass the locale of the page with `param("locale")`.
- **`app.prefetchPreloadTags`** is gone from the config: it worked on the `head` of a load file. Delete it.
- **`hamur add loader`** and `hamur add page --loader` are gone. Use `hamur add page <name> --read <handler>`.
- **`page:data`**: `data` holds the values by route name and then by the name of the read, as in `data["blog-slug"].post`.
- **`hamur/test`**: the `data` of `renderPage` replaces reads by name, `{ data: { post: { title: "Hi" } } }`, and a read it leaves out runs. A record of `createRouteStub` takes `reads` in place of `load`.
- **`hamur/adapter`**: `routeDataOf`, `RouteLoaderData` and `UseDataArgs` are gone. `matchesOf(route, data, reads)` is `matchesOf(route, reads)`. `DraftPage` takes and gives values by route name and read name.
- **`.hamur/routes.json`**: a page has `reads` in place of `loader`.

#### Changes without an error

- **Route middleware holds the reads back.** On a page with route middleware, the first click loads the page's code and then asks for the data: two round trips. A hover loads the code alone. When the middleware does not change who asks, say so with [`defineRouteMiddleware(fn, { readsWait: false })`](https://server.hamur.dev/api-reference/app#defineroutemiddleware-routemiddlewareoptions), and the reads start at the click. `meta.validate`, a guard and a blocker hold them back too. The middleware of `@hamur/i18n` does not.
- **`.md` and `.mdx` pages have no reads.** A component in the page gets its data with `useAsyncData`. An `.mdx` page can still list its paths in `entries`; a `.md` page cannot.
- **A private answer makes the page private.** When the handler of a read answers with `cache-control: private`, `no-store` or `no-cache`, the document is `private, no-store`. No route rule or component can make it public again.
- **A handler's other cache headers stay off the page.** A `max-age` or an `etag` it sets speaks for its own answer. Say how long a page may be kept in its route rule, or with `useResponseHeader`.
- **A repeated query key is a list.** `?tag=a&tag=b` is a 400 for a handler whose `input` takes one string.

#### Links into the docs

Three headings changed, and their old links open the page at its top:

- `/islands-and-streaming#blocking-false` is now `/islands-and-streaming#a-page-that-waits-for-nothing`
- `/api-reference/adapter#matchesof-routedataof-matchedroute-routedataname-routedataof` is now `/api-reference/adapter#matchesof-matchedroute`
- the heading of the adapter API types that starts with `RouteValue` no longer lists `RouteLoaderData` and `UseDataArgs`

### 🚨 Breaking Changes

- **hamur**:
  - Load files, useRouteData and useData() without an argument are gone. Run `hamur upgrade --fix`, which writes the reads. - in [#922](https://github.com/productdevbook/hamur/pull/922) ([dd5e0fb](https://github.com/productdevbook/hamur/commit/dd5e0fb3825d536c0d00c781515445331259fe50))
  - Give page:data, the draft page and route stubs the reads of the page - in [#904](https://github.com/productdevbook/hamur/pull/904) ([ac182a1](https://github.com/productdevbook/hamur/commit/ac182a1d12f745dcfefcc9c807f1fb90fbd9ef14))
  - A server built by hamur refuses to start on Node 24 and 25. Run it on Node 26 and set the platform's Node to 26. The presets aws-amplify, azure-swa, edgeone-pages, stormkit, zeabur, koyeb, cleavr and flightcontrol no longer build until their platforms offer Node 26. - in [#818](https://github.com/productdevbook/hamur/pull/818) ([7fb9524](https://github.com/productdevbook/hamur/commit/7fb95243a23626e60fada47bda04fc3d1b158d86))
  - A handler can no longer have method "CONNECT" or "TRACE", and a handler with method "*" no longer gets such a request. Delete the route: Hamur answers both methods, and TRACK, with 501. - in [#815](https://github.com/productdevbook/hamur/pull/815) ([15c9278](https://github.com/productdevbook/hamur/commit/15c927867977b119247c1eaa04df2c1a2c17d7a5))
  - An event is no plain object: `{ ...event }`, `Object.keys(event)` and `JSON.stringify(event)` have only `request`, `method` and `runtime`, and a `Proxy` or an `Object.create` of an event cannot read the other fields. Pass the event itself, or an object of the fields you need. - in [#784](https://github.com/productdevbook/hamur/pull/784) ([5fb6001](https://github.com/productdevbook/hamur/commit/5fb6001a3d0f66aafc0716be93b69850be82dc19))
  - A page or layout file with `export * from` fails the build, since the build cannot tell whether it exports `reads`, so name what the file re-exports. - in [#779](https://github.com/productdevbook/hamur/pull/779) ([d853688](https://github.com/productdevbook/hamur/commit/d853688b9a1832c8416b7bc8f81e22a6c6d239cb))
- **@hamur/adapter-qwik**: Type the default export of an .mdx import by the adapter - in [#757](https://github.com/productdevbook/hamur/pull/757) ([5ac7127](https://github.com/productdevbook/hamur/commit/5ac7127369a5d3520ac891c3c619e180c57160e0))

### 🚀 Features

- Give the docs site its new look - in [#926](https://github.com/productdevbook/hamur/pull/926) ([55114e8](https://github.com/productdevbook/hamur/commit/55114e81f106919252a64d0e537ce1540b494b40))
- **docs:** Make a playground link of a reproduction from the docs MCP server - in [#772](https://github.com/productdevbook/hamur/pull/772) ([572007d](https://github.com/productdevbook/hamur/commit/572007d6cdc2b45c522a75ce0f889a33e6b02fb2))
- **hamur**:
  - Remove load files; a page names its data in reads - in [#922](https://github.com/productdevbook/hamur/pull/922) ([dd5e0fb](https://github.com/productdevbook/hamur/commit/dd5e0fb3825d536c0d00c781515445331259fe50))
  - Cut payload parts from the reads of a page - in [#905](https://github.com/productdevbook/hamur/pull/905) ([6433eca](https://github.com/productdevbook/hamur/commit/6433ecaceab33159ee1b59cd33793b0bfdbca380))
  - Give page:data, the draft page and route stubs the reads of the page - in [#904](https://github.com/productdevbook/hamur/pull/904) ([ac182a1](https://github.com/productdevbook/hamur/commit/ac182a1d12f745dcfefcc9c807f1fb90fbd9ef14))
  - Watch the reads of a page as its loads were watched - in [#903](https://github.com/productdevbook/hamur/pull/903) ([bc4a794](https://github.com/productdevbook/hamur/commit/bc4a794c9a911b68220eb311802575b8d5c842d0))
  - List the paths of an .mdx page with entries - in [#895](https://github.com/productdevbook/hamur/pull/895) ([bcada8c](https://github.com/productdevbook/hamur/commit/bcada8c6dd74c4ce7a0f94edad49a1e20f83ad52))
  - Fail a handler that answers rewrite() - in [#900](https://github.com/productdevbook/hamur/pull/900) ([6897428](https://github.com/productdevbook/hamur/commit/68974283797200a0c58f21e464686bf10de19d91))
  - Write reads with hamur add, init and migrate - in [#860](https://github.com/productdevbook/hamur/pull/860) ([057eaf3](https://github.com/productdevbook/hamur/commit/057eaf384eedabcdf65d8aeadd67280217dcdac1))
  - Move load files to reads with hamur upgrade --fix - in [#852](https://github.com/productdevbook/hamur/pull/852) ([fb78b73](https://github.com/productdevbook/hamur/commit/fb78b73b835b80665c87bc27496c9ccae0cec9b3))
  - Give a page's reads values in a test and show them in the devtools - in [#849](https://github.com/productdevbook/hamur/pull/849) ([2533b5f](https://github.com/productdevbook/hamur/commit/2533b5f9a55560b9ed333a20cb51f04071f81044))
  - Share a page's read with its components and read functions of app/ - in [#844](https://github.com/productdevbook/hamur/pull/844) ([2884bf2](https://github.com/productdevbook/hamur/commit/2884bf2d2be95d4aac7fd47ac87be13fe5071c2d))
  - Give the reads of a localized page its locale - in [#843](https://github.com/productdevbook/hamur/pull/843) ([4ae2e86](https://github.com/productdevbook/hamur/commit/4ae2e869ab63a85090aebae426b31e3fdf9cf370))
  - List the paths of a dynamic page in the page itself - in [#838](https://github.com/productdevbook/hamur/pull/838) ([721d078](https://github.com/productdevbook/hamur/commit/721d078ae2f862e7b5edb3f05b9374aaf37a68c8))
  - Run the lazy reads of a page in the browser - in [#829](https://github.com/productdevbook/hamur/pull/829) ([8163582](https://github.com/productdevbook/hamur/commit/8163582c2b8a802c6a35b3d7a8bbc79f7b98290c))
  - Fill the lazy reads of a shell per request and run reads on data-only pages - in [#828](https://github.com/productdevbook/hamur/pull/828) ([9be18a7](https://github.com/productdevbook/hamur/commit/9be18a7f40c466e3dcedc21c53ce2f748ffd377d))
  - Let the reads of a page start before a middleware that declares it - in [#827](https://github.com/productdevbook/hamur/pull/827) ([86c062d](https://github.com/productdevbook/hamur/commit/86c062d8aedbf3a9d9ab698be081d370f5af82ca))
  - Prefetch the reads of a page, and run them again with router.refresh() - in [#820](https://github.com/productdevbook/hamur/pull/820) ([f697307](https://github.com/productdevbook/hamur/commit/f6973077f23b73b8343d8cc1d98045bdce101e84))
  - Start the reads of a page at the click - in [#817](https://github.com/productdevbook/hamur/pull/817) ([d0d7752](https://github.com/productdevbook/hamur/commit/d0d77526044dc0d59508241c296e24d5f0cfa0e6))
  - Require Node 26 - in [#818](https://github.com/productdevbook/hamur/pull/818) ([7fb9524](https://github.com/productdevbook/hamur/commit/7fb95243a23626e60fada47bda04fc3d1b158d86))
  - Check in the public API of every package and give each entry a stability tier - in [#816](https://github.com/productdevbook/hamur/pull/816) ([c4d8862](https://github.com/productdevbook/hamur/commit/c4d8862b340f8a8370d91121c3de8712d4f73c10))
  - Run the reads of a page in the browser - in [#813](https://github.com/productdevbook/hamur/pull/813) ([3637e15](https://github.com/productdevbook/hamur/commit/3637e15c7f9cee03994d26a34d66851afb75fb4b))
  - Answer CONNECT, TRACE and TRACK with 501 on every preset - in [#815](https://github.com/productdevbook/hamur/pull/815) ([15c9278](https://github.com/productdevbook/hamur/commit/15c927867977b119247c1eaa04df2c1a2c17d7a5))
  - Mount an island again when its file changes under hamur dev, on every page - in [#802](https://github.com/productdevbook/hamur/pull/802) ([10d01b9](https://github.com/productdevbook/hamur/commit/10d01b9a9a74cb11aa4b6b9133d3f52701ee7e61))
  - Run the reads of a page on the server before it renders - in [#783](https://github.com/productdevbook/hamur/pull/783) ([466331b](https://github.com/productdevbook/hamur/commit/466331b05e2e108b7213fe5daf145e85fa01ea4b))
  - Read the reads of a page into the route table - in [#779](https://github.com/productdevbook/hamur/pull/779) ([d853688](https://github.com/productdevbook/hamur/commit/d853688b9a1832c8416b7bc8f81e22a6c6d239cb))
  - Declare the data of a page with read, as types - in [#773](https://github.com/productdevbook/hamur/pull/773) ([150847f](https://github.com/productdevbook/hamur/commit/150847f878a0abaf8b6c3a7ab65751cfd4848991))
  - Audit how a built site loads with hamur audit - in [#767](https://github.com/productdevbook/hamur/pull/767) ([3a8b91f](https://github.com/productdevbook/hamur/commit/3a8b91f93bc4c53684e94cd0a72ecca715634366))
- **@hamur/adapter-qwik**:
  - Host islands of other libraries - in [#806](https://github.com/productdevbook/hamur/pull/806) ([fc6f690](https://github.com/productdevbook/hamur/commit/fc6f69072aa6f0066051c78ad527e77a1074ae83))
  - Type the default export of an .mdx import by the adapter - in [#757](https://github.com/productdevbook/hamur/pull/757) ([5ac7127](https://github.com/productdevbook/hamur/commit/5ac7127369a5d3520ac891c3c619e180c57160e0))
- **@hamur/adapter-react**: Give the data of a page's reads in every adapter - in [#804](https://github.com/productdevbook/hamur/pull/804) ([bdb3cd3](https://github.com/productdevbook/hamur/commit/bdb3cd3cbaf80f404f78b34b8fb02f816598d258))

### 🐞 Bug Fixes

- The large-app dev row counts a slow page load as slow, not wrong - in [#805](https://github.com/productdevbook/hamur/pull/805) ([c4b6629](https://github.com/productdevbook/hamur/commit/c4b6629a0bf2eaeaf037deca2eab30f527e9fb49))
- **hamur**:
  - Bring the open page up to date after a middleware edit and a deleted page - in [#950](https://github.com/productdevbook/hamur/pull/950) ([5675b74](https://github.com/productdevbook/hamur/commit/5675b74410c61a77a81a8db1ec3e7cec98257e87))
  - Keep refresh revisions in emitted modules and respect pending navigation - in [#948](https://github.com/productdevbook/hamur/pull/948) ([550570c](https://github.com/productdevbook/hamur/commit/550570cd4917859bb6fc200d690112ddc89d1d2f))
  - Build the server again when a file's imports change - in [#934](https://github.com/productdevbook/hamur/pull/934) ([b298f74](https://github.com/productdevbook/hamur/commit/b298f745bd45a844ce7966ad66ac503c71bfab00))
  - Keep every refresh of page reads, and run the reads of a layout it picks - in [#898](https://github.com/productdevbook/hamur/pull/898) ([b5bb0c0](https://github.com/productdevbook/hamur/commit/b5bb0c07809400aabe72bd769032fc4d4735424a))
  - Move more load files with hamur upgrade --fix - in [#894](https://github.com/productdevbook/hamur/pull/894) ([fdd2453](https://github.com/productdevbook/hamur/commit/fdd24537db4e5b460690445c14493fd38cb21f55))
  - Drop a prerendered page that only mentions the word meta - in [#884](https://github.com/productdevbook/hamur/pull/884) ([f241737](https://github.com/productdevbook/hamur/commit/f2417379f17ae8e660fb29f309481a93b87edc15))
  - Keep fatal on the error a handler call gives its caller - in [#887](https://github.com/productdevbook/hamur/pull/887) ([ddbf29d](https://github.com/productdevbook/hamur/commit/ddbf29d0f7a59658a7a4ca7cf212239821f8da63))
  - Give each read of a page a server span - in [#876](https://github.com/productdevbook/hamur/pull/876) ([bfedabc](https://github.com/productdevbook/hamur/commit/bfedabcedf74498693d09922bc5a43db2936a579))
  - Join a hover's reads when an older value is cached - in [#877](https://github.com/productdevbook/hamur/pull/877) ([8967267](https://github.com/productdevbook/hamur/commit/8967267fa2f8dd28ce023bce71324d4043f93b02))
  - Send cached answers and server function values whole - in [#879](https://github.com/productdevbook/hamur/pull/879) ([78c9213](https://github.com/productdevbook/hamur/commit/78c9213ea74bb92bd6033486216479cfd001c33e))
  - Report Svelte, Solid, Angular and Qwik compiler positions to Bun - in [#835](https://github.com/productdevbook/hamur/pull/835) ([7e7d046](https://github.com/productdevbook/hamur/commit/7e7d0461bdcb19656320f82c03cea972455910bb))
  - Prerender a page on every server preset - in [#821](https://github.com/productdevbook/hamur/pull/821) ([8a7bbc9](https://github.com/productdevbook/hamur/commit/8a7bbc9ee95673ee873f20462e4ab4c5d242fab6))
  - Answers of the auth, seo, i18n, db and blob modules, log redaction and platform headers - in [#812](https://github.com/productdevbook/hamur/pull/812) ([e9e6ee3](https://github.com/productdevbook/hamur/commit/e9e6ee3876586e08780089759842196ede898101))
  - Keep cached answers, cookies, Vary and sessions right - in [#814](https://github.com/productdevbook/hamur/pull/814) ([0c7a60a](https://github.com/productdevbook/hamur/commit/0c7a60a1a04a99fec48ff22d28654d64206d9cad))
  - Run the close hooks when hamur dev stops on Windows, and on Ctrl+C everywhere - in [#808](https://github.com/productdevbook/hamur/pull/808) ([37fe43c](https://github.com/productdevbook/hamur/commit/37fe43c7b1caeeafbd9b69ecf09180aa886d08a0))
  - Preload only the first faces of a sliced font, and load no code for a client plugin that only brings CSS ([#786](https://github.com/productdevbook/hamur/issues/786), [#790](https://github.com/productdevbook/hamur/issues/790), [#787](https://github.com/productdevbook/hamur/issues/787)) - in [#796](https://github.com/productdevbook/hamur/pull/796) ([0463e44](https://github.com/productdevbook/hamur/commit/0463e44ea47c07e71be70ad39fdda1b279cb1c7e))
  - An island of another library follows a changed component - in [#803](https://github.com/productdevbook/hamur/pull/803) ([55bb4cf](https://github.com/productdevbook/hamur/commit/55bb4cf2bf5196fcbfb58e20f58a458d9045d4a4))
  - Answer a refused upload with its 413 on the node preset, and never stall an upload - in [#809](https://github.com/productdevbook/hamur/pull/809) ([e820799](https://github.com/productdevbook/hamur/commit/e820799ed782bc119229f017b6c6adc76923ff70))
  - Keep what a read says of its own answer off the page - in [#800](https://github.com/productdevbook/hamur/pull/800) ([a5115e6](https://github.com/productdevbook/hamur/commit/a5115e6beb9f63dd0e7a61bbf15d1fd385e76c98))
  - Four preset answers that differed from bun and node - in [#810](https://github.com/productdevbook/hamur/pull/810) ([c1a4421](https://github.com/productdevbook/hamur/commit/c1a442158a62e385794569df68bcafa85eba91e1))
  - Keep the files of a waiting release out of the active worker's precache ([#747](https://github.com/productdevbook/hamur/issues/747)) - in [#794](https://github.com/productdevbook/hamur/pull/794) ([be3ce53](https://github.com/productdevbook/hamur/commit/be3ce533b00ac2032af65f2bc1f9d1ccca6b437e))
  - Render a prerendered page on demand when bypassCache runs in a request hook ([#788](https://github.com/productdevbook/hamur/issues/788)) - in [#793](https://github.com/productdevbook/hamur/pull/793) ([814e348](https://github.com/productdevbook/hamur/commit/814e3481b1251b374f91779ec3ad79b826a84f82))
  - Match rules, redirects and platform routes in the letter case the app asks for - in [#782](https://github.com/productdevbook/hamur/pull/782) ([1faab7a](https://github.com/productdevbook/hamur/commit/1faab7ac5607137f86a6136eb0b2fb5daba0b572))
  - Compare the patterns of guarded cached paths as app.caseSensitive says - in [#780](https://github.com/productdevbook/hamur/pull/780) ([9417536](https://github.com/productdevbook/hamur/commit/9417536edfb43a69086a33f8df61971ebfa9a4e6))
  - Keep an answer under an access rule out of every platform cache - in [#775](https://github.com/productdevbook/hamur/pull/775) ([ae9455c](https://github.com/productdevbook/hamur/commit/ae9455c0b809b0369343dc49d1883481a8bcb123))
  - Leave files and params under an access rule out of what every visitor can read - in [#776](https://github.com/productdevbook/hamur/pull/776) ([7442fae](https://github.com/productdevbook/hamur/commit/7442fae642038df7606fd9ea0ac32bd8a7c5b579))
  - Start hamur dev from the config as it is now - in [#770](https://github.com/productdevbook/hamur/pull/770) ([9f394d0](https://github.com/productdevbook/hamur/commit/9f394d0c60edb1ddbf17f96df6f242c8724f2023))
  - Answer files under an access rule from the server on every preset - in [#771](https://github.com/productdevbook/hamur/pull/771) ([891f680](https://github.com/productdevbook/hamur/commit/891f680aef916bce3b3744f5981a243e5cd7e540))
  - Give the islands of an error page useError() and clearError() - in [#752](https://github.com/productdevbook/hamur/pull/752) ([24c5751](https://github.com/productdevbook/hamur/commit/24c57516162ab28e807212fe4e482664e05becf5))
  - Keep the React Compiler to React's files - in [#765](https://github.com/productdevbook/hamur/pull/765) ([92cf2ac](https://github.com/productdevbook/hamur/commit/92cf2ac9f15dc835f54ff6935ee84a87983f8caf))
  - Do not report a literal import() with an escape as computed - in [#761](https://github.com/productdevbook/hamur/pull/761) ([297a684](https://github.com/productdevbook/hamur/commit/297a684c9f1220f42b4bd657e8af1563988cd1b3))
  - Keep the dev certificate across a restart on Windows - in [#760](https://github.com/productdevbook/hamur/pull/760) ([a08c6a4](https://github.com/productdevbook/hamur/commit/a08c6a47d50798792b50b336a95844edcf6f0ff4))
  - Load one copy of a linked library and refuse a nested link in init on Windows - in [#763](https://github.com/productdevbook/hamur/pull/763) ([f2557f0](https://github.com/productdevbook/hamur/commit/f2557f0312305032040556cca05660a998a8cf72))
  - Warn of a stream rule on a page its layout, the app root or a parent route buffers - in [#755](https://github.com/productdevbook/hamur/pull/755) ([752396a](https://github.com/productdevbook/hamur/commit/752396a11109cb287e20d777471f2fa3a80e5617))
  - Hold only a library folder's islands in a glob from outside it - in [#756](https://github.com/productdevbook/hamur/pull/756) ([bcdf929](https://github.com/productdevbook/hamur/commit/bcdf92900e5b2508ff39576b281dac30251e658c))
  - Find the installed hamur binary on Windows in hamur upgrade - in [#754](https://github.com/productdevbook/hamur/pull/754) ([13a9495](https://github.com/productdevbook/hamur/commit/13a9495a5e179c3eac275ce1bec740ae6755040a))
  - Say what parseMarkdown is missing and in which runtime - in [#751](https://github.com/productdevbook/hamur/pull/751) ([50b1a77](https://github.com/productdevbook/hamur/commit/50b1a77334d2887f7106c78eba0e67cdb5fdd0ca))
  - Apply the compression threshold and server.etag to a handler's JSON answer - in [#748](https://github.com/productdevbook/hamur/pull/748) ([380f154](https://github.com/productdevbook/hamur/commit/380f154bb8945a09f02b05408472a3b9c801c222))
- **@hamur/adapter-angular**: UseRouter().navigate works inside an island of another library - in [#758](https://github.com/productdevbook/hamur/pull/758) ([3ebbb6b](https://github.com/productdevbook/hamur/commit/3ebbb6bf6a66be83a7aa0e4edf529d794a732e74))

### 🏎 Performance

- **hamur**:
  - Keep a save on the quick path when the names it imports exist - in [#945](https://github.com/productdevbook/hamur/pull/945) ([eaf6b1e](https://github.com/productdevbook/hamur/commit/eaf6b1e252e6af29b472efdddd3de1dab9b0dcad))
  - Resume incremental SSR when the client update is sent - in [#915](https://github.com/productdevbook/hamur/pull/915) ([588689a](https://github.com/productdevbook/hamur/commit/588689aaa63e4b582a225aa984674f8bc4f250d5))
  - Skip the probe retry delay when watches have already reported - in [#911](https://github.com/productdevbook/hamur/pull/911) ([2864574](https://github.com/productdevbook/hamur/commit/2864574cc76a8fc3c39843bc69ff977380b57ce9))
  - Make the Web request only when it is read - in [#902](https://github.com/productdevbook/hamur/pull/902) ([0666013](https://github.com/productdevbook/hamur/commit/0666013cd1e7d9cdbbfbb857ddcb5248144934ae))
  - Compact chunk traversal and scan written forms before decoding - in [#899](https://github.com/productdevbook/hamur/pull/899) ([1372033](https://github.com/productdevbook/hamur/commit/1372033357b505543a8966b9471995b08f7d06e4))
  - Reuse server import scans for unchanged module content - in [#888](https://github.com/productdevbook/hamur/pull/888) ([7906fb3](https://github.com/productdevbook/hamur/commit/7906fb3ecb78ca8ab57ae7f3e96d9166b070e663))
  - Read static files on Node without a stream adapter, and hash a cache tag once - in [#891](https://github.com/productdevbook/hamur/pull/891) ([3cb7587](https://github.com/productdevbook/hamur/commit/3cb758730849c86db5535fea0715cd895a5761da))
  - Merge component source maps one generated line at a time - in [#890](https://github.com/productdevbook/hamur/pull/890) ([a4bc82e](https://github.com/productdevbook/hamur/commit/a4bc82e28923d37a4109be5fc246f33616024934))
  - Avoid repeated realpath calls during module transforms - in [#882](https://github.com/productdevbook/hamur/pull/882) ([3770c67](https://github.com/productdevbook/hamur/commit/3770c678c88b1203fe4c084c3cc726385a73f654))
  - Leave plugin, path rule and slot code out of apps that do not use it - in [#881](https://github.com/productdevbook/hamur/pull/881) ([fbf17ac](https://github.com/productdevbook/hamur/commit/fbf17ac7cbd4db4d148a6eeb77ccaaef8b0de761))
  - Index incoming imports in the guard by importer and specifier - in [#875](https://github.com/productdevbook/hamur/pull/875) ([3bf6270](https://github.com/productdevbook/hamur/commit/3bf6270dc2996cb05a0b4849ccad27416f756a4e))
  - Keep the keys that opened a session - in [#880](https://github.com/productdevbook/hamur/pull/880) ([0a2042d](https://github.com/productdevbook/hamur/commit/0a2042dad300527f52440bbcd07c95a7452605c9))
  - Do less work for each rendered page - in [#878](https://github.com/productdevbook/hamur/pull/878) ([3c8b1f0](https://github.com/productdevbook/hamur/commit/3c8b1f07e6fd857028b0ed57de7c93ee9a1ca989))
  - Load the React renderer and the Node bridge when they are used - in [#869](https://github.com/productdevbook/hamur/pull/869) ([0457d8f](https://github.com/productdevbook/hamur/commit/0457d8fa3f70620d63a1237731d89eab8df154a5))
  - Distinguish trimmed server chunks with a single underscore - in [#868](https://github.com/productdevbook/hamur/pull/868) ([5f32307](https://github.com/productdevbook/hamur/commit/5f32307b1861bb6915329db3050484cca6dd1946))
  - Keep client-only wrappers and focus handling out of the first load - in [#867](https://github.com/productdevbook/hamur/pull/867) ([922d03f](https://github.com/productdevbook/hamur/commit/922d03fe3063e0d6e1db0d16618549ac3845b181))
  - Deduplicate manifest imports in first-seen order with a set - in [#862](https://github.com/productdevbook/hamur/pull/862) ([8d9de93](https://github.com/productdevbook/hamur/commit/8d9de93bbd6eb7fdc44d06b95a696b34b3949c8c))
  - Queue import scans by module until the guard needs the graph - in [#865](https://github.com/productdevbook/hamur/pull/865) ([1fb9cea](https://github.com/productdevbook/hamur/commit/1fb9cea2d3fe7557c37afc4cc8a3c3cc3b740eaf))
  - Append public paths and index prerendered URLs for reports - in [#866](https://github.com/productdevbook/hamur/pull/866) ([bc67e78](https://github.com/productdevbook/hamur/commit/bc67e7814c15bad9d7c7206b1001cd78eaabb3e1))
  - Batch shared page and folder reads for unused layout warnings - in [#859](https://github.com/productdevbook/hamur/pull/859) ([a63dc39](https://github.com/productdevbook/hamur/commit/a63dc391d201be9c96b2c85319e0b87f0e60fab5))
  - Use component workers for large Vue and Svelte dev server builds - in [#858](https://github.com/productdevbook/hamur/pull/858) ([dfc564c](https://github.com/productdevbook/hamur/commit/dfc564cc3d7941bbd1ef46871b7056c7245fafd0))
  - Collect large build temporaries before the next server pass - in [#855](https://github.com/productdevbook/hamur/pull/855) ([6130812](https://github.com/productdevbook/hamur/commit/6130812a96ab54cc12a595cd0bc32084ca52d9e2))
  - Release the first server output before trim - in [#853](https://github.com/productdevbook/hamur/pull/853) ([241e057](https://github.com/productdevbook/hamur/commit/241e057ddfdd122e38f6d66d9c651ad13d552910))
  - Stream report.json one entry at a time - in [#850](https://github.com/productdevbook/hamur/pull/850) ([a965270](https://github.com/productdevbook/hamur/commit/a9652707098bf35304cbcb267f7e507a43d10a44))
  - Scan each stable chunk once and deduplicate graph edges by index - in [#845](https://github.com/productdevbook/hamur/pull/845) ([e0e2f28](https://github.com/productdevbook/hamur/commit/e0e2f282d5f7b6e5de44ea12bd619b2938968f97))
  - Skip HTML id scans when prerender cannot check fragments - in [#841](https://github.com/productdevbook/hamur/pull/841) ([d862de3](https://github.com/productdevbook/hamur/commit/d862de33ca2a48e2bef791a0554145938573496a))
  - Reuse first-load calculations across routes with matching imports - in [#839](https://github.com/productdevbook/hamur/pull/839) ([bf5fb53](https://github.com/productdevbook/hamur/commit/bf5fb5362c1e78ab7c8fba4f41e2218b7e321aa2))
  - Answer a route without a promise where nothing waits - in [#834](https://github.com/productdevbook/hamur/pull/834) ([2c29a08](https://github.com/productdevbook/hamur/commit/2c29a0897681f6b91fe7608fbc299f249d9d4176))
  - Minify large client builds across Bun processes - in [#826](https://github.com/productdevbook/hamur/pull/826) ([ae87ff0](https://github.com/productdevbook/hamur/commit/ae87ff0c9f18866281361d3ed5b61fcd1f4e3cfb))
  - Read a JSON body and answer with fewer promises - in [#824](https://github.com/productdevbook/hamur/pull/824) ([8e55c74](https://github.com/productdevbook/hamur/commit/8e55c742dbad8cfdb2916fe0f538960e4c4b28d9))
  - Format import guard paths only on refusal - in [#823](https://github.com/productdevbook/hamur/pull/823) ([57512e9](https://github.com/productdevbook/hamur/commit/57512e9e54ca1a981a7d2e90319e17ced0d2c611))
  - Reuse unchanged Vue components when trimming the server bundle - in [#822](https://github.com/productdevbook/hamur/pull/822) ([163cbef](https://github.com/productdevbook/hamur/commit/163cbef37baf324ea3acf5918c0fa838e47f4683))
  - Keep the chunk minifier working directory small - in [#819](https://github.com/productdevbook/hamur/pull/819) ([5d10b94](https://github.com/productdevbook/hamur/commit/5d10b9444d96a50346512f37d8be702aec73069a))
  - Collect route query values in one pass and skip absent queries - in [#750](https://github.com/productdevbook/hamur/pull/750) ([68615ac](https://github.com/productdevbook/hamur/commit/68615ace61ae42822ec2781818fc37e49d0c1807))
  - Run every request from one entry, and split the plan by responsibility - in [#811](https://github.com/productdevbook/hamur/pull/811) ([84fb0d3](https://github.com/productdevbook/hamur/commit/84fb0d35a59eef3ce4240b9263b2a3f6a61493a9))
  - Find public files in the table the build wrote - in [#801](https://github.com/productdevbook/hamur/pull/801) ([9053907](https://github.com/productdevbook/hamur/commit/90539077dbec681341e97f686f105e4f2ce7e437))
  - Run a platform's own steps inside the request's plan - in [#792](https://github.com/productdevbook/hamur/pull/792) ([1fc9444](https://github.com/productdevbook/hamur/commit/1fc9444da010eabdbb571354c035f30f275ef0f3))
  - Compose a server function and its middleware once - in [#791](https://github.com/productdevbook/hamur/pull/791) ([49a270f](https://github.com/productdevbook/hamur/commit/49a270f6c4c3dba8c3d761a837750fa66d53815c))
  - Run only the answer steps that something asked for - in [#785](https://github.com/productdevbook/hamur/pull/785) ([c60f38c](https://github.com/productdevbook/hamur/commit/c60f38c0148c0221af325d5080379cfea0b7bc21))
  - Make what an event holds when it is first read - in [#784](https://github.com/productdevbook/hamur/pull/784) ([5fb6001](https://github.com/productdevbook/hamur/commit/5fb6001a3d0f66aafc0716be93b69850be82dc19))
  - Match a request only against the route rules its route can meet - in [#778](https://github.com/productdevbook/hamur/pull/778) ([88306cc](https://github.com/productdevbook/hamur/commit/88306ccdd46717ecc2c1e4aa82636487e6d1b39f))
  - Load only the modules a command needs - in [#777](https://github.com/productdevbook/hamur/pull/777) ([b6b19c7](https://github.com/productdevbook/hamur/commit/b6b19c78a9173b3d9b35bd09e58a844857a8990e))
  - Compose a request's plan of only the steps its route needs - in [#774](https://github.com/productdevbook/hamur/pull/774) ([10bcf49](https://github.com/productdevbook/hamur/commit/10bcf49493e3c51cfce0674869913b47da016ca7))
- **@hamur/adapter-svelte**: Share compiler workers between Vue and Svelte - in [#842](https://github.com/productdevbook/hamur/pull/842) ([4759eea](https://github.com/productdevbook/hamur/commit/4759eeaf11117b2d7585181a79f4c5d00b0db1b1))
- **@hamur/adapter-vue**:
  - Reuse import scanners by script loader in dev - in [#863](https://github.com/productdevbook/hamur/pull/863) ([08b0080](https://github.com/productdevbook/hamur/commit/08b0080e617ad5b4fde410bbad43511685424b88))
  - Compile Vue components across a bounded worker pool - in [#833](https://github.com/productdevbook/hamur/pull/833) ([592f1ec](https://github.com/productdevbook/hamur/commit/592f1ec988dce3e6421c6f40db9016c272844045))

### 💅 Refactors

- **docs:** Run the site's browser code as page scripts - in [#764](https://github.com/productdevbook/hamur/pull/764) ([46e4645](https://github.com/productdevbook/hamur/commit/46e46451fe10313d55d1f25f8e9aaecf32f7d4c0))
- **hamur**:
  - Find a request's route entry before any step runs - in [#769](https://github.com/productdevbook/hamur/pull/769) ([2c20f03](https://github.com/productdevbook/hamur/commit/2c20f038e66047136f8f7ec5566bafad130f89bd))
  - Run a request's steps and its answer's steps from one ordered list - in [#759](https://github.com/productdevbook/hamur/pull/759) ([a9cc742](https://github.com/productdevbook/hamur/commit/a9cc7425a86e54c01580f12e3627455e63dc765e))
- **@hamur/starters**: Use reads in the examples, playgrounds, starters and bench apps - in [#870](https://github.com/productdevbook/hamur/pull/870) ([9e62691](https://github.com/productdevbook/hamur/commit/9e62691fbdea14d2d8dfe01dc1c9a69e213932bd))

### 📖 Documentation

- Page reads as the one way to the data of a page - in [#913](https://github.com/productdevbook/hamur/pull/913) ([142bc0b](https://github.com/productdevbook/hamur/commit/142bc0b2d284b2e5f5928c8f0c81951716b2296e))
- Add today's benchmark run ([c4a4b13](https://github.com/productdevbook/hamur/commit/c4a4b138e422867e563bf1b49e3aa37c87488f73))
- Show islands of other libraries with type-checked samples and list their limits - in [#798](https://github.com/productdevbook/hamur/pull/798) ([c176d3e](https://github.com/productdevbook/hamur/commit/c176d3ee6ec809e5b27553e8f6f6bdd303ed8b49))
- Add the monorepo recipe - in [#753](https://github.com/productdevbook/hamur/pull/753) ([0030c29](https://github.com/productdevbook/hamur/commit/0030c291977495d8a56be3a452a6070f66116bf6))
- Add today's benchmark run ([ae2f536](https://github.com/productdevbook/hamur/commit/ae2f53649e5f23004043352b8608f4e5ffbcfcb6))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.5.0...v0.6.0)

## 0.5.0 (2026-12-21)

The speed release. A page visited before shows its kept data at once and loads it again in the background: `staleReload` is `"background"` by default, and `app: { data: { staleReload: "blocking" } }` keeps the page before until the load answers, as in 0.4. The server does less work per request, on Bun and on Node, and an app with a `load` sends less JavaScript on its first page.

### 🚀 Features

- **hamur**: Show the kept data of a visited page at once and load it again in the background - in [#734](https://github.com/productdevbook/hamur/pull/734) ([a9db820](https://github.com/productdevbook/hamur/commit/a9db820beb3a72c11c2c1171a1c1f6a81cb5b2a7))

### 🐞 Bug Fixes

- **hamur**: Keep no query and a bounded number of answers in the precache, and precache the web app manifest ([#729](https://github.com/productdevbook/hamur/issues/729), [#730](https://github.com/productdevbook/hamur/issues/730)) - in [#744](https://github.com/productdevbook/hamur/pull/744) ([9f89c6e](https://github.com/productdevbook/hamur/commit/9f89c6e2719f8120d4aee60661abfa7a53d62ae9))
- **@hamur/starters**: Publish the starter folders of @hamur/starters - in [#741](https://github.com/productdevbook/hamur/pull/741) ([c3de27e](https://github.com/productdevbook/hamur/commit/c3de27ee53b1f9b4533af40542189c802104d6ad))

### 🏎 Performance

- **hamur**:
  - Less of the server's own work per request - in [#745](https://github.com/productdevbook/hamur/pull/745) ([84ae471](https://github.com/productdevbook/hamur/commit/84ae47195f62e2850f759bb6dcacbe3770ab6ded))
  - Less work per request on the server - in [#739](https://github.com/productdevbook/hamur/pull/739) ([5b44bc9](https://github.com/productdevbook/hamur/commit/5b44bc9225620510db1e3e7f43df6773b596a546))
  - Leave what runs the loads and their background refresh out of the first load - in [#737](https://github.com/productdevbook/hamur/pull/737) ([673641b](https://github.com/productdevbook/hamur/commit/673641b5cee96b578be5edb8b42f88673b10d32a))
  - Send a page that is ready without reading it back through a Blob - in [#735](https://github.com/productdevbook/hamur/pull/735) ([cf9ea25](https://github.com/productdevbook/hamur/commit/cf9ea251a4c4ab2790ac0dd4d2b58b623618b692))

### 💅 Refactors

- Show page data with useAsyncData in the example apps and the docs site pages - in [#742](https://github.com/productdevbook/hamur/pull/742) ([35576df](https://github.com/productdevbook/hamur/commit/35576dfe7bbc52bd0277c68e3340de5d038beaf3))
- **hamur**: Show page data with useAsyncData in the starters and the basic template - in [#743](https://github.com/productdevbook/hamur/pull/743) ([874ea05](https://github.com/productdevbook/hamur/commit/874ea0535a33bb2acea876512cdd1ce389fc2288))

### 📖 Documentation

- Add today's benchmark run ([fec3815](https://github.com/productdevbook/hamur/commit/fec3815450efe74371d2ccc5a8ff8e4a1a0dd340))
- Add today's benchmark run ([dc41986](https://github.com/productdevbook/hamur/commit/dc41986a5c93dd800a5c10ae701ec31a790e41c7))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.4.0...v0.5.0)

## 0.4.0 (2026-12-20)

The CMS release. `@hamur/cms` is new: an admin with a block editor, live preview, a media library, members and roles, reviews and dates, forms, comments, menus, translations and redirects, for one site or many sites of one app. It reads Markdown files and database rows as one collection, several people can write in one body, and a WordPress export, a Markdown folder or an exported site can be brought in. Start one with `bunx hamur init --template cms`.

Documents can also come from a database at run time now: `@hamur/content` has database collections, and a document's components are found by name in every adapter. An app without `ssr` is smaller and runs no page module on the server, and every public report up to this release is answered.

**Upgrading:** run `bun upgrade` first, then `hamur upgrade --major`. In an app with an `@hamur/ui-*`, `@hamur/emoji-data` or `@hamur/phone-data` package run `bunx hamur@0.4.0 upgrade --major` instead, because the command of 0.3 writes an older version for those. The addresses of prerendered social images change once, by themselves. [Upgrading from 0.3 to 0.4](https://server.hamur.dev/migration#upgrading-from-03-to-04) says what to do for each change.

### 🚨 Breaking Changes

- **hamur**:
  - Hamur needs Bun 1.5.0 or newer and refuses to start on an older one. Run `bun upgrade`, and raise the Bun version of your CI, your Docker image and your host. - in [#661](https://github.com/productdevbook/hamur/pull/661) ([17f69ff](https://github.com/productdevbook/hamur/commit/17f69ff59aeed072ae20e919ef326427178da997))
  - `MarkdownRenderer` and `MarkdownRendererProps` are no longer exported from `@hamur/adapter-<library>`, for every library. Import them from `@hamur/adapter-<library>/markdown`. - in [#672](https://github.com/productdevbook/hamur/pull/672) ([dd48324](https://github.com/productdevbook/hamur/commit/dd4832487dca76e30ffb4ed9492655350b4b4bca))
  - `#hamur/` modules are in a namespace of their own, `hamur-virtual`. This touches only a Bun plugin of your own, whose `onResolve` sees `#hamur/…` as the `importer`: resolve from `resolveDir`. - in [#666](https://github.com/productdevbook/hamur/pull/666) ([5a22e64](https://github.com/productdevbook/hamur/commit/5a22e64536004337ec27739c4784dfa7642a7aae))
  - `site.tenants[].id`: two entries whose first hosts differ only in `.` and `-`, or a first host of more than 63 characters, fail the config. Give such an entry an `id`. - in [#716](https://github.com/productdevbook/hamur/pull/716) ([0bfe7d7](https://github.com/productdevbook/hamur/commit/0bfe7d7d9ca2e39b1d7e9df5b6c6a9b0dc81f1fa))
- **@hamur/auth**: With `site.tenants` a session and an access token count only on the tenant they were made on. Visitors sign in once on each tenant's host. Add `tenant_id` to `access_tokens` with `update access_tokens set tenant_id = 'base'` (or a tenant's id) to keep the tokens you have. - in [#716](https://github.com/productdevbook/hamur/pull/716) ([0bfe7d7](https://github.com/productdevbook/hamur/commit/0bfe7d7d9ca2e39b1d7e9df5b6c6a9b0dc81f1fa))
- **@hamur/seo**: `linkChecker` with `failOnError` also fails on `broken-asset`, a file a page loads that is not there. Add the file, or set `rules: { "broken-asset": "warning" }`. - in [#716](https://github.com/productdevbook/hamur/pull/716) ([0bfe7d7](https://github.com/productdevbook/hamur/commit/0bfe7d7d9ca2e39b1d7e9df5b6c6a9b0dc81f1fa))

### 🚀 Features

- Turn the site's front pages into a bakery, in ten languages - in [#721](https://github.com/productdevbook/hamur/pull/721) ([1de9ac6](https://github.com/productdevbook/hamur/commit/1de9ac6e62d648e8b6f085bb2e3bc8e8a36fe05e))
- **hamur**:
  - Tell of every later build, and leave files out of the precache ([#632](https://github.com/productdevbook/hamur/issues/632), [#637](https://github.com/productdevbook/hamur/issues/637)) - in [#714](https://github.com/productdevbook/hamur/pull/714) ([6fa0939](https://github.com/productdevbook/hamur/commit/6fa0939450ce8e81e6f6bf9d6baa3429bae4f36f))
  - State on Navigate, and a pre of your own from markdown:highlight ([#638](https://github.com/productdevbook/hamur/issues/638), [#639](https://github.com/productdevbook/hamur/issues/639)) - in [#713](https://github.com/productdevbook/hamur/pull/713) ([bb1d59e](https://github.com/productdevbook/hamur/commit/bb1d59e1f62d897452395d90d76f2ee814da2d34))
  - Let a module name a directory to watch ([#634](https://github.com/productdevbook/hamur/issues/634)) - in [#710](https://github.com/productdevbook/hamur/pull/710) ([f531787](https://github.com/productdevbook/hamur/commit/f5317872e7ea63b3715a9654953242503e067978))
  - Compile the bun-compile executable ahead of time with build.bytecode "aot" - in [#673](https://github.com/productdevbook/hamur/pull/673) ([60b3803](https://github.com/productdevbook/hamur/commit/60b3803611f4924be3b10ad26fa46bb75e98577e))
  - Load the components a run-time document names by themselves - in [#662](https://github.com/productdevbook/hamur/pull/662) ([d641e22](https://github.com/productdevbook/hamur/commit/d641e22fa19d62ae30828ba657056e32c3de8d33))
  - Pass devServer.allowedHosts to Bun's dev server - in [#664](https://github.com/productdevbook/hamur/pull/664) ([b2ee713](https://github.com/productdevbook/hamur/commit/b2ee713a7b18d81cee9d4c60e0a20169b2d16b0f))
  - One definition of a Markdown node for the check and the renderers - in [#652](https://github.com/productdevbook/hamur/pull/652) ([e99db44](https://github.com/productdevbook/hamur/commit/e99db449a1b5b635385d0903aab54765d8253d82))
  - bypassCache and CMS preview links signed per tenant and entry - in [#610](https://github.com/productdevbook/hamur/pull/610) ([cdf3c16](https://github.com/productdevbook/hamur/commit/cdf3c16ff5ab68f8b2099bc5cf48475679c40994))
  - Every cache key the core builds carries the tenant - in [#594](https://github.com/productdevbook/hamur/pull/594) ([10e6f11](https://github.com/productdevbook/hamur/commit/10e6f11a8e55cd707b80026b033b4d832caaa284))
  - Tenant ids and a run-time tenant source for site.tenants - in [#589](https://github.com/productdevbook/hamur/pull/589) ([c50dfb4](https://github.com/productdevbook/hamur/commit/c50dfb420b23bc7155570f7b44338885906b95a5))
  - cacheTag returns a promise and reads tag versions when called - in [#587](https://github.com/productdevbook/hamur/pull/587) ([c77a7fa](https://github.com/productdevbook/hamur/commit/c77a7fa762790f2deb31f49457661d37a22992ff))
  - Write a Markdown AST back to Markdown with stringifyMarkdown - in [#585](https://github.com/productdevbook/hamur/pull/585) ([b96bc96](https://github.com/productdevbook/hamur/commit/b96bc96ecc1e71be6c734bb281a924ad48b71f2e))
  - Point coding agents and migration reports at the first-party modules - in [#583](https://github.com/productdevbook/hamur/pull/583) ([14d2523](https://github.com/productdevbook/hamur/commit/14d25237c9a970d25441f6d917d0d1b3219da783))
- **@hamur/adapter-angular**: Find a run-time document's components by name in every adapter - in [#672](https://github.com/productdevbook/hamur/pull/672) ([dd48324](https://github.com/productdevbook/hamur/commit/dd4832487dca76e30ffb4ed9492655350b4b4bca))
- **@hamur/auth**: Access tokens carry their tenant - in [#592](https://github.com/productdevbook/hamur/pull/592) ([14c5ad0](https://github.com/productdevbook/hamur/commit/14c5ad04b844a067d4010e244f8967f64300cea5))
- **@hamur/cms**:
  - Write in one body together - in [#704](https://github.com/productdevbook/hamur/pull/704) ([220a5f1](https://github.com/productdevbook/hamur/commit/220a5f1eabc3b5de8f0764f196df59f5f1f95ac5))
  - One document for a body that several people write - in [#701](https://github.com/productdevbook/hamur/pull/701) ([a443fea](https://github.com/productdevbook/hamur/commit/a443fea67fbf215f9ff32784d406c29f99c5e331))
  - Say who may read a collection - in [#703](https://github.com/productdevbook/hamur/pull/703) ([1b51532](https://github.com/productdevbook/hamur/commit/1b51532bad7b8daf5c790a08e35bdb2f01a4dd8e))
  - A database per site - in [#699](https://github.com/productdevbook/hamur/pull/699) ([99c1bc9](https://github.com/productdevbook/hamur/commit/99c1bc937e1cb5cbf4ac305f537b30bba416fd2c))
  - Extend the admin, and let a site choose a theme - in [#698](https://github.com/productdevbook/hamur/pull/698) ([0feba00](https://github.com/productdevbook/hamur/commit/0feba005ac4a2a2cdd928771dd1cd1fd9158b317))
  - Comments with moderation - in [#700](https://github.com/productdevbook/hamur/pull/700) ([87493b9](https://github.com/productdevbook/hamur/commit/87493b95b932d4b27eba2cd3b20690719ea8ec8d))
  - Show who edits a field, and keep it theirs - in [#697](https://github.com/productdevbook/hamur/pull/697) ([7050e9a](https://github.com/productdevbook/hamur/commit/7050e9a30c4713a66c800b25675203eb0dfefc98))
  - Forms that store what visitors send - in [#693](https://github.com/productdevbook/hamur/pull/693) ([bf0b07b](https://github.com/productdevbook/hamur/commit/bf0b07b00c38e10eac37e139504457275f412f1c))
  - Import a Markdown folder or an exported site - in [#694](https://github.com/productdevbook/hamur/pull/694) ([b158200](https://github.com/productdevbook/hamur/commit/b15820013627c9b57c127f9f4a8a57b8b7faafda))
  - Linked translations - in [#692](https://github.com/productdevbook/hamur/pull/692) ([88d8a39](https://github.com/productdevbook/hamur/commit/88d8a39d7ac66b512a6a9b781c01084076065411))
  - Import a WordPress export - in [#688](https://github.com/productdevbook/hamur/pull/688) ([1d7e35e](https://github.com/productdevbook/hamur/commit/1d7e35e8018dc82c445ad9a083ebbee458fef202))
  - Remove the revisions of deleted entries after cms.retentionDays - in [#689](https://github.com/productdevbook/hamur/pull/689) ([5fc48bb](https://github.com/productdevbook/hamur/commit/5fc48bb76c2c4bc40dbc69f0e91f8b44fb18a603))
  - A cms starter and a setup page for the first admin - in [#686](https://github.com/productdevbook/hamur/pull/686) ([de5749f](https://github.com/productdevbook/hamur/commit/de5749fd14d99e5f7cbd6edc8c401d69738e1fb4))
  - Reviews, date pickers and moving the dates of an entry - in [#687](https://github.com/productdevbook/hamur/pull/687) ([b12d787](https://github.com/productdevbook/hamur/commit/b12d7877eb528d4759954c6382d920e139ae7462))
  - The trash, the revisions of an entry and the audit log in the admin - in [#684](https://github.com/productdevbook/hamur/pull/684) ([ce5fa25](https://github.com/productdevbook/hamur/commit/ce5fa25c0a2e48bb6bba5add7b975a6ccbad965f))
  - Plans with limits and usage for the sites of the CMS - in [#680](https://github.com/productdevbook/hamur/pull/680) ([c759054](https://github.com/productdevbook/hamur/commit/c759054e4477fdfea51d3ebdbf1d6ed86afd9634))
  - Edit a text as Markdown in the admin - in [#682](https://github.com/productdevbook/hamur/pull/682) ([fdf0f33](https://github.com/productdevbook/hamur/commit/fdf0f33759c1b9fb58644f66639b48acf390c387))
  - Suspend, export and delete a site of the CMS - in [#678](https://github.com/productdevbook/hamur/pull/678) ([ebabeb6](https://github.com/productdevbook/hamur/commit/ebabeb6a06cf08625af71cb81e867c51bc1cb0a5))
  - Live preview and edit in place in the CMS admin - in [#676](https://github.com/productdevbook/hamur/pull/676) ([f056746](https://github.com/productdevbook/hamur/commit/f056746596268cc9988a6a5d55f29a36fa18b840))
  - Remove the location and other metadata from files uploaded to the CMS - in [#677](https://github.com/productdevbook/hamur/pull/677) ([3cc2e61](https://github.com/productdevbook/hamur/commit/3cc2e6192bf123956a57eb0f92bbce28dd452647))
  - A media library in the CMS admin - in [#648](https://github.com/productdevbook/hamur/pull/648) ([178bec5](https://github.com/productdevbook/hamur/commit/178bec5c19f385f87e76351b8a66c7fd87d884ce))
  - A block editor in the CMS admin - in [#649](https://github.com/productdevbook/hamur/pull/649) ([e8c0309](https://github.com/productdevbook/hamur/commit/e8c030972bbe2f113798a8f4897b5c923c18c8e8))
  - Members of a CMS site, moving between sites and the platform role - in [#654](https://github.com/productdevbook/hamur/pull/654) ([6addae7](https://github.com/productdevbook/hamur/commit/6addae7a69be199e798f2193fa1317a9acc7448c))
  - Signup and own domains for the sites of a CMS - in [#650](https://github.com/productdevbook/hamur/pull/650) ([8cea517](https://github.com/productdevbook/hamur/commit/8cea51740777c6281b74372b5a40775139034331))
  - A write API for the CMS, with tokens - in [#644](https://github.com/productdevbook/hamur/pull/644) ([72448c9](https://github.com/productdevbook/hamur/commit/72448c98dc642f81717b3c940298ca52e9583a99))
  - A stable id for CMS webhooks and the addresses an event leaves behind - in [#651](https://github.com/productdevbook/hamur/pull/651) ([6fda3e7](https://github.com/productdevbook/hamur/commit/6fda3e7dc2247f1617e779dea98cb656524cd3ee))
  - CMS webhooks, a rebuild hook and a separate admin deployment - in [#642](https://github.com/productdevbook/hamur/pull/642) ([d8ad005](https://github.com/productdevbook/hamur/commit/d8ad0052f20ff2e349b345907f5496c2b3514284))
  - CMS roles as Cedar policies, invites, and policies a module declares - in [#615](https://github.com/productdevbook/hamur/pull/615) ([2a71373](https://github.com/productdevbook/hamur/commit/2a713737121ec8a8e050517fda09c295e9a32473))
  - Collections made in the CMS admin, a read API for them, and hamur cms pull - in [#616](https://github.com/productdevbook/hamur/pull/616) ([dd4599f](https://github.com/productdevbook/hamur/commit/dd4599f426eb1ab3c2b7d6298368806d89361625))
  - The CMS builds its search index at run time, per tenant and collection - in [#614](https://github.com/productdevbook/hamur/pull/614) ([b46d21c](https://github.com/productdevbook/hamur/commit/b46d21ccaa41c9ea9373eea0b69463835393e799))
  - CMS menus, singletons, redirect rules and redirects on a slug change - in [#612](https://github.com/productdevbook/hamur/pull/612) ([ac4b794](https://github.com/productdevbook/hamur/commit/ac4b794eb4ede077136588b6fa65f94a40973bf4))
  - The CMS serves llms.txt, raw Markdown, its sitemap source and feeds at run time - in [#611](https://github.com/productdevbook/hamur/pull/611) ([d349a38](https://github.com/productdevbook/hamur/commit/d349a387519b8b05e367b0a56a31b53a0eb45dff))
  - The CMS admin shell, lists and forms from schemas - in [#608](https://github.com/productdevbook/hamur/pull/608) ([8a77306](https://github.com/productdevbook/hamur/commit/8a77306ef8892134fd0a284feb4665d5b0f36b02))
  - A module declares the app events it emits with addAppEvents - in [#606](https://github.com/productdevbook/hamur/pull/606) ([eb2a983](https://github.com/productdevbook/hamur/commit/eb2a9831dd9797606177df65031d1d5c37f6d068))
  - Tenancy by rows, the CMS's tenant source, sessions per tenant and the handoff - in [#607](https://github.com/productdevbook/hamur/pull/607) ([39ef5d9](https://github.com/productdevbook/hamur/commit/39ef5d95c303dfface1be8c0ccbcf4a3954a408f))
  - CMS publishing, the guarded write batch, revisions, cms:announce and cms:due - in [#604](https://github.com/productdevbook/hamur/pull/604) ([345d9a4](https://github.com/productdevbook/hamur/commit/345d9a4556ce0698a90594bc51cf31b47491c80e))
  - Mixed collections, files and rows in one collection - in [#603](https://github.com/productdevbook/hamur/pull/603) ([a9c9011](https://github.com/productdevbook/hamur/commit/a9c90110b0ab94fe7a88e7724c8632fd74d31ff0))
  - The CMS needs a shared tag index and refuses isr where it cannot purge - in [#596](https://github.com/productdevbook/hamur/pull/596) ([61befbe](https://github.com/productdevbook/hamur/commit/61befbe790840ea46a7d930673eea5caf1ae744a))
  - The @hamur/cms package, its config, its tables and hamur cms migrate - in [#590](https://github.com/productdevbook/hamur/pull/590) ([3e2b432](https://github.com/productdevbook/hamur/commit/3e2b4324cbba0c9314c9cee3209dd5bcbc372fa6))
- **@hamur/content**:
  - Say who may read a collection - in [#696](https://github.com/productdevbook/hamur/pull/696) ([f14003f](https://github.com/productdevbook/hamur/commit/f14003fc5d960000962697237d2fbc137fc87480))
  - Edit markup in ContentRenderer under preview mode, and an Angular entry for @hamur/content - in [#605](https://github.com/productdevbook/hamur/pull/605) ([55da823](https://github.com/productdevbook/hamur/commit/55da82367257fc2a5ece307c1a25f38775c8c6e6))
  - Database collections in @hamur/content with the request's gates - in [#598](https://github.com/productdevbook/hamur/pull/598) ([63cf5bb](https://github.com/productdevbook/hamur/commit/63cf5bbc1a83dc1c0546d21d68fe984d18edd3a3))
  - A SQL form of the content query engine - in [#588](https://github.com/productdevbook/hamur/pull/588) ([edf910f](https://github.com/productdevbook/hamur/commit/edf910f44b1b059dc66e99cab93b995e95340f05))
- **@hamur/db**:
  - Cap, migrate and check the databases openDatabase opens - in [#702](https://github.com/productdevbook/hamur/pull/702) ([5f61154](https://github.com/productdevbook/hamur/commit/5f61154138801601f9e8285baac8212041c3fe14))
  - openDatabase opens a connection at run time - in [#595](https://github.com/productdevbook/hamur/pull/595) ([988cda1](https://github.com/productdevbook/hamur/commit/988cda1d5673d5f0ca29984f6498f67dbdc0dda5))
  - Refuse app SQL that names a cms_ table - in [#591](https://github.com/productdevbook/hamur/pull/591) ([536fc74](https://github.com/productdevbook/hamur/commit/536fc7481926db1145b809928113b028efa3c351))
- **@hamur/image**:
  - Image sources of a module, signed upload lengths and binary prerendered files - in [#653](https://github.com/productdevbook/hamur/pull/653) ([9841529](https://github.com/productdevbook/hamur/commit/98415295cdff4d6cd5301d569208e066d05212eb))
  - Let an image blob store refuse a key before it is read - in [#586](https://github.com/productdevbook/hamur/pull/586) ([3b48ac2](https://github.com/productdevbook/hamur/commit/3b48ac28e5376db9d578d6318b0ce7fc3cd400af))
- **@hamur/seo**:
  - Check the files a page names, and draw equal social images once ([#640](https://github.com/productdevbook/hamur/issues/640), [#641](https://github.com/productdevbook/hamur/issues/641)) - in [#711](https://github.com/productdevbook/hamur/pull/711) ([c686401](https://github.com/productdevbook/hamur/commit/c6864016b299e9312f826ca948eb6cfa9de97806))
  - Call sitemap sources in process with the request's event - in [#593](https://github.com/productdevbook/hamur/pull/593) ([e944d7a](https://github.com/productdevbook/hamur/commit/e944d7ac33098522aef9722b4f7b64a530e3e2fa))

### 🐞 Bug Fixes

- Rehearse the next minor release after a breaking commit - in [#658](https://github.com/productdevbook/hamur/pull/658) ([89ba0da](https://github.com/productdevbook/hamur/commit/89ba0daa99dbdf628909ca080964929c0f628631))
- **hamur**:
  - Leave another tenant's session as it is on a read, and five smaller bugs - in [#720](https://github.com/productdevbook/hamur/pull/720) ([47301e2](https://github.com/productdevbook/hamur/commit/47301e226f4c5750791d618ff21f2f33f30f0542))
  - Bound what a YAML alias expands to, and keep an export to what its reader may see - in [#718](https://github.com/productdevbook/hamur/pull/718) ([8c88b8b](https://github.com/productdevbook/hamur/commit/8c88b8ba8d8ce918991b0bf6f387357c66760173))
  - Lose no text at a bold URL, and keep Markdown the same on its way out and back - in [#719](https://github.com/productdevbook/hamur/pull/719) ([4e813f9](https://github.com/productdevbook/hamur/commit/4e813f9eb48d6df579d72057fe9dc2b865a12b78))
  - Render an optional child at the address of its layout, and honour entries in dev and prerender ([#631](https://github.com/productdevbook/hamur/issues/631), [#623](https://github.com/productdevbook/hamur/issues/623), [#624](https://github.com/productdevbook/hamur/issues/624)) - in [#709](https://github.com/productdevbook/hamur/pull/709) ([edb4eb2](https://github.com/productdevbook/hamur/commit/edb4eb2c50db8013e0f115757672011775831782))
  - `ssr: false` runs no page module on the server ([#619](https://github.com/productdevbook/hamur/issues/619)) - in [#712](https://github.com/productdevbook/hamur/pull/712) ([9b8ed81](https://github.com/productdevbook/hamur/commit/9b8ed818adf972808d54cc041d8cb008106eb7e0))
  - Keep a static app without ssr in one document, online and offline ([#617](https://github.com/productdevbook/hamur/issues/617), [#618](https://github.com/productdevbook/hamur/issues/618), [#626](https://github.com/productdevbook/hamur/issues/626)) - in [#708](https://github.com/productdevbook/hamur/pull/708) ([bdccc08](https://github.com/productdevbook/hamur/commit/bdccc08bf45b7367b59b06cac24f8188ba7a611a))
  - Keep system-ui as written, and import the file whose name matches in case ([#627](https://github.com/productdevbook/hamur/issues/627), [#628](https://github.com/productdevbook/hamur/issues/628), [#629](https://github.com/productdevbook/hamur/issues/629)) - in [#707](https://github.com/productdevbook/hamur/pull/707) ([056c9df](https://github.com/productdevbook/hamur/commit/056c9df6a6e9571c6fb507df5d84d2c0b5a53aab))
  - Render components without ssr, know module hooks in typegen, keep alternate links ([#636](https://github.com/productdevbook/hamur/issues/636), [#635](https://github.com/productdevbook/hamur/issues/635), [#620](https://github.com/productdevbook/hamur/issues/620)) - in [#705](https://github.com/productdevbook/hamur/pull/705) ([f0e1d91](https://github.com/productdevbook/hamur/commit/f0e1d915880e55374329bb4a1f03ab5d17cdf7d6))
  - Count the addresses of one IPv6 network as one client in rate limits - in [#695](https://github.com/productdevbook/hamur/pull/695) ([35f13f0](https://github.com/productdevbook/hamur/commit/35f13f0d99a2063a1459e8c5679341a987410425))
  - Wait for the unit store before hamur dev removes its server folder - in [#669](https://github.com/productdevbook/hamur/pull/669) ([83b7ff3](https://github.com/productdevbook/hamur/commit/83b7ff33231b44b54881e69679e3d5b1c87fa36f))
  - Keep unmapped code unmapped in composed source maps and rewrite nested helper calls - in [#670](https://github.com/productdevbook/hamur/pull/670) ([cecdbf5](https://github.com/productdevbook/hamur/commit/cecdbf585cbde9505f458db003c5130d318553b0))
  - Keep server code out of client source maps, and name the source of a compiled file - in [#667](https://github.com/productdevbook/hamur/pull/667) ([7f553e8](https://github.com/productdevbook/hamur/commit/7f553e84d155a2e7fc30f304f882e8e1d810168b))
  - Keep a save made while a new top-level directory gets its watch - in [#659](https://github.com/productdevbook/hamur/pull/659) ([720f509](https://github.com/productdevbook/hamur/commit/720f50917eaeb988a525cd15faa1e7529a1c7540))
  - Escape the slug in the html starter's blog page - in [#646](https://github.com/productdevbook/hamur/pull/646) ([f39db0b](https://github.com/productdevbook/hamur/commit/f39db0b2bb221645bb225d3e202d3f83a11b8022))
  - Module replaces rejects a package.json that is not an object, and the pwa note and migrate skill say only what they do - in [#600](https://github.com/productdevbook/hamur/pull/600) ([41644c4](https://github.com/productdevbook/hamur/commit/41644c4c31617d0991238eef35676645d6fdfeda))
  - Key tenant cache entries by host name, bound tenant lookups to 5 seconds - in [#601](https://github.com/productdevbook/hamur/pull/601) ([4ed35b1](https://github.com/productdevbook/hamur/commit/4ed35b1bf9cea806a3e9fca6a522bf049c01792c))
  - Keep stringifyMarkdown output reading back to the same AST - in [#599](https://github.com/productdevbook/hamur/pull/599) ([6906593](https://github.com/productdevbook/hamur/commit/69065938b95f62a5f3ea103f0ae336725606d2cf))
  - Match site tenants on the request's own host under app.origin - in [#584](https://github.com/productdevbook/hamur/pull/584) ([e0bcee9](https://github.com/productdevbook/hamur/commit/e0bcee952d915c1edef3bf83e0e12f2ac049ceb7))
- **@hamur/auth**: Make the way from 0.3 to 0.4 whole - in [#716](https://github.com/productdevbook/hamur/pull/716) ([0bfe7d7](https://github.com/productdevbook/hamur/commit/0bfe7d7d9ca2e39b1d7e9df5b6c6a9b0dc81f1fa))
- **@hamur/cms**:
  - Keep what is typed, and check a preview as a save - in [#717](https://github.com/productdevbook/hamur/pull/717) ([fd6b235](https://github.com/productdevbook/hamur/commit/fd6b235087079d119cd7f41269b1a5fd28a00828))
  - Keep draft mode on when the preview is reopened at once - in [#681](https://github.com/productdevbook/hamur/pull/681) ([b4f7f6f](https://github.com/productdevbook/hamur/commit/b4f7f6feb34144c8468eea209d340824f0b7ef0b))
  - Keep the member and platform lists of the admin in step, and link the sites list at app.origin - in [#671](https://github.com/productdevbook/hamur/pull/671) ([fcbeb08](https://github.com/productdevbook/hamur/commit/fcbeb0866dd9129de107e3d24a7ed24530f31501))
  - Hide the menu items a CMS member may not read, and two stale states - in [#643](https://github.com/productdevbook/hamur/pull/643) ([4e1737a](https://github.com/productdevbook/hamur/commit/4e1737abe8ad1276b974a3e1a5c006605eae99b1))
- **@hamur/content**: Let a Prose file extend its library's default component - in [#609](https://github.com/productdevbook/hamur/pull/609) ([a6e403f](https://github.com/productdevbook/hamur/commit/a6e403f67a6ed53ecb46ed5e85d14840cc7ec9a7))
- **@hamur/db**: The cms_ table guard reads SQL without false refusals and misses - in [#602](https://github.com/productdevbook/hamur/pull/602) ([75bd602](https://github.com/productdevbook/hamur/commit/75bd602ee79a2f2e2b075804fd294fdb5d2253c1))
- **@hamur/image**: Find images below a renamed assets directory, renew a push subscription of an old key ([#625](https://github.com/productdevbook/hamur/issues/625), [#633](https://github.com/productdevbook/hamur/issues/633)) - in [#706](https://github.com/productdevbook/hamur/pull/706) ([a38db18](https://github.com/productdevbook/hamur/commit/a38db1829876e00e2ac4488ccb336249216b43d1))
- **@hamur/starters**: Limit login attempts in the saas starter - in [#690](https://github.com/productdevbook/hamur/pull/690) ([81e12a9](https://github.com/productdevbook/hamur/commit/81e12a9e323efd07982cd417aff7c1530ba8a6de))

### 🏎 Performance

- **hamur**: Leave out of the client what the app does not use ([#621](https://github.com/productdevbook/hamur/issues/621), [#622](https://github.com/productdevbook/hamur/issues/622)) - in [#715](https://github.com/productdevbook/hamur/pull/715) ([baafcde](https://github.com/productdevbook/hamur/commit/baafcde5f2e60fb8b6ac30f1fc5304fecd8b6802))

### 💅 Refactors

- **hamur**:
  - Load virtual modules from a namespace of their own - in [#666](https://github.com/productdevbook/hamur/pull/666) ([5a22e64](https://github.com/productdevbook/hamur/commit/5a22e64536004337ec27739c4784dfa7642a7aae))
  - Remove the workarounds that Bun 1.5 makes unnecessary - in [#663](https://github.com/productdevbook/hamur/pull/663) ([1f568eb](https://github.com/productdevbook/hamur/commit/1f568eb84289406462df4c89b8ec8e364be5db0f))

### 📖 Documentation

- Explain how a run-time document finds its components - in [#675](https://github.com/productdevbook/hamur/pull/675) ([5a4643f](https://github.com/productdevbook/hamur/commit/5a4643f8467ecf0e03f76cc8446ba3f5ee174b89))
- Drop the early preview notes now that every package is released - in [#582](https://github.com/productdevbook/hamur/pull/582) ([60c9255](https://github.com/productdevbook/hamur/commit/60c9255386967dbc96e88aa3737e98b7f23230bd))
- **@hamur/starters**: A guide to the CMS - in [#691](https://github.com/productdevbook/hamur/pull/691) ([1cba3ff](https://github.com/productdevbook/hamur/commit/1cba3ffc721d7c71818b1825c6dde7cd926c41ce))

The UI libraries have their own release notes: [UI v0.7.0](https://github.com/productdevbook/hamur/releases/tag/ui-v0.7.0).

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.3.3...v0.4.0)

## 0.3.3 (2026-12-18)

The router release. A reload and Back paint at the saved scroll position from the first frame, also for an app with an `appId`, and a container's position comes back too. Links, forms and `navigateTo` take a path with a query object and typed queries, `navigate` returns its result, and data is fresh after a handler's redirect. An optional param may stand before other segments, `[[lang]]/about.tsx`, with `@hamur/i18n` as well. Slots fail alone, island swaps are announced and prefetched, and a new app can start with a theme of /ui/create.

### 🚀 Features

- Build a theme for the styled components at /ui/create - in [#575](https://github.com/productdevbook/hamur/pull/575) ([a703ef6](https://github.com/productdevbook/hamur/commit/a703ef6af2acc2c84f7350d25001292e886f9d38))
- Finish the styled UI layer on our own components - in [#568](https://github.com/productdevbook/hamur/pull/568) ([11521c3](https://github.com/productdevbook/hamur/commit/11521c3db17c6b07951fa43e2a65464b689b5ec5))
- **hamur**:
  - Start a new app with a theme of /ui/create - in [#576](https://github.com/productdevbook/hamur/pull/576) ([a4e64a2](https://github.com/productdevbook/hamur/commit/a4e64a20e359578416c1b8c662856c358fa96cdd))
  - Announce and prefetch island swaps, and swap on GET forms and navigateTo - in [#574](https://github.com/productdevbook/hamur/pull/574) ([bfdff5f](https://github.com/productdevbook/hamur/commit/bfdff5f67a115ecca47a1ad05fa3d7a754056740))
  - Path and query locations, typed queries, and navigation options on forms and every link - in [#572](https://github.com/productdevbook/hamur/pull/572) ([b3981b6](https://github.com/productdevbook/hamur/commit/b3981b6bada56cb37cb0520196802504db55e10e))
  - Slots fail alone, boundaries hold no paint, and optional params before other segments - in [#570](https://github.com/productdevbook/hamur/pull/570) ([7e8989c](https://github.com/productdevbook/hamur/commit/7e8989c6ba5c66ee2588596b30716897dbcea078))
- **@hamur/i18n**: @hamur/i18n copies a page with an optional param before other segments - in [#579](https://github.com/productdevbook/hamur/pull/579) ([7cc29b8](https://github.com/productdevbook/hamur/commit/7cc29b887b5eb911a22552381ac718f2d176af8b))

### 🐞 Bug Fixes

- **hamur**:
  - A reload of an app with an appId is at its scroll position from the first frame - in [#578](https://github.com/productdevbook/hamur/pull/578) ([3ff6573](https://github.com/productdevbook/hamur/commit/3ff65737b155cda664c4a8e4101ed189c749af88))
  - Keep every entry's scroll position, restore it earlier, and leave browser-animated pops alone - in [#571](https://github.com/productdevbook/hamur/pull/571) ([29eebb3](https://github.com/productdevbook/hamur/commit/29eebb381a1b12243a9d1f8bed2ab1256cce7160))
  - Fresh data after a handler's redirect, and a result for navigate - in [#569](https://github.com/productdevbook/hamur/pull/569) ([9b02058](https://github.com/productdevbook/hamur/commit/9b02058ffc3ab29cb4f7dd0d57ec5bffc465c93b))
  - Paint a reload at its scroll position - in [#567](https://github.com/productdevbook/hamur/pull/567) ([0017fe0](https://github.com/productdevbook/hamur/commit/0017fe08380cc048551c7d9fd95389ee742e9d5c))
  - Write the shown URL in an island's links and forms - in [#566](https://github.com/productdevbook/hamur/pull/566) ([b08dd09](https://github.com/productdevbook/hamur/commit/b08dd09690d89d0d61d631d7c8c0fec3967c516e))
- **@hamur/content**: Hold each content collection once in the server bundle - in [#565](https://github.com/productdevbook/hamur/pull/565) ([2cab9f3](https://github.com/productdevbook/hamur/commit/2cab9f3c69fa378ee50ec0b85e4b5645e7bd7190))

### 📖 Documentation

- **hamur**: The migration pages name the router's counterparts - in [#573](https://github.com/productdevbook/hamur/pull/573) ([3067d38](https://github.com/productdevbook/hamur/commit/3067d38d9954cdba045152a73df187ad3ca53b86))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.3.2...v0.3.3)

## 0.3.2 (2026-12-17)

A patch release with no breaking changes. `hamur generate` writes a script-free page that has module scripts of its own, an island page follows a handler's redirect, and `output` in `app/reroute.ts` sees the visitor's origin on the server, so links and form actions are right on a mapped host. The modules treat every static preset, `cloudflare-pages-static` included, as they treat `static`, and fonts are preloaded on Vercel with skew protection on.

### 🚀 Features

- Add changelog pages to both sites and the handbook to hamur.dev - in [#560](https://github.com/productdevbook/hamur/pull/560) ([58d32ce](https://github.com/productdevbook/hamur/commit/58d32cecadbac1a7aaf03599bc40456c321260b4))

### 🐞 Bug Fixes

- Write GitHub release notes from the changelog - in [#557](https://github.com/productdevbook/hamur/pull/557) ([bb17ee5](https://github.com/productdevbook/hamur/commit/bb17ee5c19afcce65ce8b45dc20930f8e26c0527))
- **hamur**:
  - Follow a handler's redirect on an island page - in [#561](https://github.com/productdevbook/hamur/pull/561) ([b1d7241](https://github.com/productdevbook/hamur/commit/b1d72417be660a6235a6c207bda9ba6852c77616))
  - Give the reroute file's output the request's origin on the server - in [#559](https://github.com/productdevbook/hamur/pull/559) ([198a1e1](https://github.com/productdevbook/hamur/commit/198a1e1aa8dcaa9088f543c2ac04259df90e544c))
  - Write a script-free page that has module scripts of its own - in [#558](https://github.com/productdevbook/hamur/pull/558) ([2fd4ffb](https://github.com/productdevbook/hamur/commit/2fd4ffb33198fc515f4dc95a6a8a385b5e0dccd0))
- **@hamur/content**: Detect a static build by the preset's runtime, not its name - in [#562](https://github.com/productdevbook/hamur/pull/562) ([c05b184](https://github.com/productdevbook/hamur/commit/c05b1841a311c64ee6ef231e6e50e9c84ff7e42d))
- **@hamur/fonts**: Preload fonts when Vercel pins the stylesheet URL - in [#563](https://github.com/productdevbook/hamur/pull/563) ([587ed59](https://github.com/productdevbook/hamur/commit/587ed5960a1821d8e870cc1be5eb00ebe730f594))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.3.1...v0.3.2)

## 0.3.1 (2026-12-17)

A patch release with no new features. `@hamur/fonts` now writes fallback faces for a font family your app declares itself, so text no longer shifts when the font arrives, and `hamur.config` files load synchronously in the config-file plugin.

### 🐞 Bug Fixes

- Load both sites' fonts through @hamur/fonts - in [#548](https://github.com/productdevbook/hamur/pull/548) ([aa45f0b](https://github.com/productdevbook/hamur/commit/aa45f0b4952f29b2bc09a8f59c5ed9489c88f4d6))
- **hamur**: Load hamur.config files synchronously in the config-file plugin - in [#547](https://github.com/productdevbook/hamur/pull/547) ([da1e2a0](https://github.com/productdevbook/hamur/commit/da1e2a0a6e53f9b03fe56cb98fa42b7f65e5470e))
- **@hamur/fonts**: Write fallback faces for a family the app declares itself - in [#552](https://github.com/productdevbook/hamur/pull/552) ([1b7c2fc](https://github.com/productdevbook/hamur/commit/1b7c2fc3a74c0771310332622d2858c6b58cee6a))

The UI libraries have their own release notes: [UI v0.6.0](https://github.com/productdevbook/hamur/releases/tag/ui-v0.6.0).

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.3.0...v0.3.1)

## 0.3.0 (2026-12-16)

Upgrade with `bunx hamur migrate config --write`.

### 🚨 Breaking Changes

- **hamur**:
  - The config is a module tree: one `use` list replaces `modules`, `extends` and `moduleDependencies`, and `configKey` and the module options augmentation are gone. A module's options are its call: `use: [db({ ... }), sitemap({ hostname })]`. - in [#537](https://github.com/productdevbook/hamur/pull/537) ([b73c4c6](https://github.com/productdevbook/hamur/commit/b73c4c6c8da2b9a24e9e0f642b0e603060f756bd))
  - A layer is an imported config, listed in `use` like a module. - in [#537](https://github.com/productdevbook/hamur/pull/537) ([b73c4c6](https://github.com/productdevbook/hamur/commit/b73c4c6c8da2b9a24e9e0f642b0e603060f756bd))
  - The config is a function of `{ mode, command, dev, test }`: `defineConfig` takes only `(context) => config`, and a config file that exports an object fails with `HAMUR_E0015`. - in [#537](https://github.com/productdevbook/hamur/pull/537) ([b73c4c6](https://github.com/productdevbook/hamur/commit/b73c4c6c8da2b9a24e9e0f642b0e603060f756bd))
  - The `$development`, `$production`, `$test` and `$env` blocks are gone; read `mode`, `dev` and `test` in the config function instead. - in [#537](https://github.com/productdevbook/hamur/pull/537) ([b73c4c6](https://github.com/productdevbook/hamur/commit/b73c4c6c8da2b9a24e9e0f642b0e603060f756bd))

### 🚀 Features

- **hamur**: Build the app, its layers and its modules as one tree listed in use - in [#537](https://github.com/productdevbook/hamur/pull/537) ([b73c4c6](https://github.com/productdevbook/hamur/commit/b73c4c6c8da2b9a24e9e0f642b0e603060f756bd))

### 🐞 Bug Fixes

- **hamur**:
  - Say how to break a cycle of uses - in [#544](https://github.com/productdevbook/hamur/pull/544) ([085672a](https://github.com/productdevbook/hamur/commit/085672af4a5f34e95bdb07f554e124379f31f00e))
  - Say in the agent format how many migrate rows need a hand edit - in [#543](https://github.com/productdevbook/hamur/pull/543) ([0b70783](https://github.com/productdevbook/hamur/commit/0b7078391f518b0027c3402a293d6b9a339decb6))
  - Fail the load of a first-party options key, a module pair and moduleDependencies on a module - in [#542](https://github.com/productdevbook/hamur/pull/542) ([353a0d6](https://github.com/productdevbook/hamur/commit/353a0d6b42fc773df846a7a6c5cc13f703192edc))
  - Keep the config's indentation in migrate config, and no row for a block that sets every key - in [#541](https://github.com/productdevbook/hamur/pull/541) ([82b2a94](https://github.com/productdevbook/hamur/commit/82b2a94fe6acb5316c759248fcb97954a7b54cbd))
  - Root a layer at the hamur.config file that default-exports it - in [#540](https://github.com/productdevbook/hamur/pull/540) ([2c8dcfe](https://github.com/productdevbook/hamur/commit/2c8dcfe413d9ab86c2edf67f7c992ff462323443))
  - Name moduleDependencies' replacement and test unknown keys in every branch - in [#539](https://github.com/productdevbook/hamur/pull/539) ([6e31ddb](https://github.com/productdevbook/hamur/commit/6e31ddb3352a1d72c8a09a2f424c2701f92ee895))
  - Replace queried and SVG module files through replaceFile - in [#533](https://github.com/productdevbook/hamur/pull/533) ([ce6d1fa](https://github.com/productdevbook/hamur/commit/ce6d1fad22085c6faab3ab8f7c5e7952431975f0))
  - Name project files with / on Windows in the link check and the door error - in [#527](https://github.com/productdevbook/hamur/pull/527) ([13599ca](https://github.com/productdevbook/hamur/commit/13599ca657ac28085d30a4fdf3c1cbf9cddb4bd9))
- **@hamur/adapter-html**: Write vue and html module ids with / on Windows - in [#525](https://github.com/productdevbook/hamur/pull/525) ([33364ce](https://github.com/productdevbook/hamur/commit/33364ce1824a457c659449f0261ce95e73b80d5a))
- **@hamur/fonts**: Replace font cache files Windows holds open, and retry the removal of test folders - in [#526](https://github.com/productdevbook/hamur/pull/526) ([4a7f9f7](https://github.com/productdevbook/hamur/commit/4a7f9f7376968655e9f3f5fb9bfa884fedb7276f))
- **@hamur/vite-compat**: Give Vite plugins ids written with / on Windows - in [#531](https://github.com/productdevbook/hamur/pull/531) ([c9903f5](https://github.com/productdevbook/hamur/commit/c9903f5bc0e8bfcf64ed60134e074c4edfd1a260))

### 📖 Documentation

- Add a monorepo example with a shared layer package and a local layer - in [#545](https://github.com/productdevbook/hamur/pull/545) ([dc9ddba](https://github.com/productdevbook/hamur/commit/dc9ddba5281df2dc2b6306a1aa9253398633292f))
- Map Nuxt's config forms to use and the config function - in [#538](https://github.com/productdevbook/hamur/pull/538) ([0b69c12](https://github.com/productdevbook/hamur/commit/0b69c12448bed4c774529d5db3c724ce89d35764))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.2.0...v0.3.0)

## 0.2.0 (2026-12-16)

### 🚀 Features

- **hamur**:
  - Count page scripts in the route report - in [#520](https://github.com/productdevbook/hamur/pull/520) ([bda3d2f](https://github.com/productdevbook/hamur/commit/bda3d2f2bc668349e2449a83c25f19e62e9a1cd6))
  - `app.hydrate` makes every page an island page - in [#517](https://github.com/productdevbook/hamur/pull/517) ([76c4cb9](https://github.com/productdevbook/hamur/commit/76c4cb9da9a2ee45afca76e8f8ecd91cb7b4063f))
  - Page scripts, a small script of a component without an island - in [#515](https://github.com/productdevbook/hamur/pull/515) ([38c609e](https://github.com/productdevbook/hamur/commit/38c609ef1037a448bbe2651c881534a135f6ee06))

### 🐞 Bug Fixes

- **hamur**:
  - Link the stylesheets of server-only components and server islands - in [#524](https://github.com/productdevbook/hamur/pull/524) ([611bb8e](https://github.com/productdevbook/hamur/commit/611bb8ecbeddc648e5322b4bf97071c444630476))
  - Keep the stylesheets of components on island and server-only pages - in [#512](https://github.com/productdevbook/hamur/pull/512) ([07107c3](https://github.com/productdevbook/hamur/commit/07107c34717217c0f06e1e33986f5d3ba46753df))
- **@hamur/adapter-vue**: Keep the edit of a component saved together with a module it imports - in [#516](https://github.com/productdevbook/hamur/pull/516) ([dee9e24](https://github.com/productdevbook/hamur/commit/dee9e2408566922163898acd5a07860b9b3e56e4))

### 🏎 Performance

- Serve sponsor avatars as WebP at the size they are shown - in [#522](https://github.com/productdevbook/hamur/pull/522) ([4e85c25](https://github.com/productdevbook/hamur/commit/4e85c2541089c0fd05757770a8d972b5bea4bb90))
- The docs site hydrates islands, not whole pages - in [#509](https://github.com/productdevbook/hamur/pull/509) ([862ab87](https://github.com/productdevbook/hamur/commit/862ab87e78cdae3841cdf9e3a4af1060e0f8fb42))
- Less repeated build work in the tests - in [#505](https://github.com/productdevbook/hamur/pull/505) ([470af04](https://github.com/productdevbook/hamur/commit/470af0495656907076c08c4e3145ba08ea389b47))
- **hamur**: Build declarations once per tsconfig and drop repeated CI work - in [#498](https://github.com/productdevbook/hamur/pull/498) ([0dfe915](https://github.com/productdevbook/hamur/commit/0dfe915e1797ee93d9441fe9e3a9c0cb7b1a9e6d))
- **@hamur/adapter-angular**: Less repeated work in the browser tests and the published packages - in [#506](https://github.com/productdevbook/hamur/pull/506) ([701c0bf](https://github.com/productdevbook/hamur/commit/701c0bf708f634c860f99b4a83f163edb0b10e45))
- **@hamur/content**: Content search needs no client plugin - in [#510](https://github.com/productdevbook/hamur/pull/510) ([e6469db](https://github.com/productdevbook/hamur/commit/e6469db7b5a6e1a777cf8f249472fef8a8531739))

### 📖 Documentation

- Say which stylesheets an island page and a server-only page link - in [#511](https://github.com/productdevbook/hamur/pull/511) ([1495530](https://github.com/productdevbook/hamur/commit/149553047f5420b17f099c440c62086f58517e13))
- Say how a static site ships little or no JavaScript - in [#507](https://github.com/productdevbook/hamur/pull/507) ([4ab7439](https://github.com/productdevbook/hamur/commit/4ab743946f0c56dd50b2edc973af1d9825826f3d))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.1.0...v0.2.0)

## 0.1.0 (2026-12-15)

### 🚨 Breaking Changes

- **hamur**: `hamur/diagnostics/<block>` and `hamur/diagnostics/<block>/HAMUR_<code>` are gone, for every block. The table of a package is `@hamur/<package>/diagnostics` (`hamur/diagnostics/auth` is `@hamur/auth/diagnostics`). A package writes its code from its own constant `{ code, message }`, passed to `diagnostic` or `DiagnosticError` of `hamur/kit` or `hamur/server/internal`. The text of hamur's own codes is at https://server.hamur.dev/errors/HAMUR_<code> and has no import path. `DiagnosticCode` no longer holds the codes of the packages. - by [@productdevbook](https://github.com/productdevbook) in [#497](https://github.com/productdevbook/hamur/pull/497) ([9ccf9f0](https://github.com/productdevbook/hamur/commit/9ccf9f08fd814a891e131f9a9ce8fea8183b2c2e))
- **@hamur/starters**: Hamur refuses to start on Bun 1.4.4. Run `bun upgrade`. - by [@productdevbook](https://github.com/productdevbook) in [#501](https://github.com/productdevbook/hamur/pull/501) ([d2d2ff2](https://github.com/productdevbook/hamur/commit/d2d2ff29a1fdf17a2b8d3baa190c5533e79c1d7f))

### 🚀 Features

- Release hamur ui 0.5.0 - by [@productdevbook](https://github.com/productdevbook) in [#489](https://github.com/productdevbook/hamur/pull/489) ([d353ef1](https://github.com/productdevbook/hamur/commit/d353ef11779215f60ac079cad23cbfb5a56b0b30))
- **hamur**:
  - Hamur upgrade moves every first-party package to one exact version - by [@productdevbook](https://github.com/productdevbook) in [#482](https://github.com/productdevbook/hamur/pull/482) ([0d12cd2](https://github.com/productdevbook/hamur/commit/0d12cd2e7b862beb04c6efc076d1c349e94c58c8))
  - Read a package's diagnostics from its own table - by [@productdevbook](https://github.com/productdevbook) in [#479](https://github.com/productdevbook/hamur/pull/479) ([55728f6](https://github.com/productdevbook/hamur/commit/55728f6b2d217af4de92a2b5e70debae52579dbe))

### 🐞 Bug Fixes

- Keep every line of a breaking change in the release notes ([ad5b8b6](https://github.com/productdevbook/hamur/commit/ad5b8b67828dc697da4083b51acec2548fdd87de))
- **hamur**:
  - Find a request read another prerendered page's call made first - by [@productdevbook](https://github.com/productdevbook) in [#499](https://github.com/productdevbook/hamur/pull/499) ([b2d7a4a](https://github.com/productdevbook/hamur/commit/b2d7a4af61a51b3cde3edf232d7cee771a97da33))
  - Read Windows paths and stack frames in packages - by [@productdevbook](https://github.com/productdevbook) in [#493](https://github.com/productdevbook/hamur/pull/493) ([e708d6f](https://github.com/productdevbook/hamur/commit/e708d6f3bd03fa013855970e5cdb97bd2fce7e27))
  - Match a Windows stack frame to its load file - by [@productdevbook](https://github.com/productdevbook) in [#483](https://github.com/productdevbook/hamur/pull/483) ([82dadb1](https://github.com/productdevbook/hamur/commit/82dadb1a3cc318f7250f19c19b2470711d9be0e5))
  - Write project paths with / on Windows - by [@productdevbook](https://github.com/productdevbook) in [#481](https://github.com/productdevbook/hamur/pull/481) ([1dd16fa](https://github.com/productdevbook/hamur/commit/1dd16fa2ca2dc81bbffd4cbf6d218863e39768f1))
  - Replace a storage file Windows holds open - by [@productdevbook](https://github.com/productdevbook) in [#480](https://github.com/productdevbook/hamur/pull/480) ([a4069d2](https://github.com/productdevbook/hamur/commit/a4069d2118e4f5d5b6b72ea2a65579e512af8710))
- **@hamur/adapter-preact**: A layout shows no error once the page after an error page is on screen - by [@productdevbook](https://github.com/productdevbook) in [#500](https://github.com/productdevbook/hamur/pull/500) ([456c72b](https://github.com/productdevbook/hamur/commit/456c72bc56b9aaa34771bfd8d77f972f36399f03))
- **@hamur/adapter-qwik**: Keep a useState or useCookie write made while the client starts - by [@productdevbook](https://github.com/productdevbook) in [#502](https://github.com/productdevbook/hamur/pull/502) ([cc90a85](https://github.com/productdevbook/hamur/commit/cc90a85b188e06cf19ff6e7f6d75f1799fb2caa5))
- **@hamur/adapter-svelte**: Keep svelte's flags when a hot update evaluates them again - by [@productdevbook](https://github.com/productdevbook) in [#486](https://github.com/productdevbook/hamur/pull/486) ([0cb392a](https://github.com/productdevbook/hamur/commit/0cb392a3c00af0307c6acd7fcd95fb1243f5a1d6))
- **@hamur/adapter-vue**: UseError in a layout follows the page on screen - by [@productdevbook](https://github.com/productdevbook) in [#503](https://github.com/productdevbook/hamur/pull/503) ([0ee2f4f](https://github.com/productdevbook/hamur/commit/0ee2f4f361cdc8284caaa5c0f4fdafb35236faf4))

### 💅 Refactors

- **hamur**: Remove the diagnostics paths of hamur - by [@productdevbook](https://github.com/productdevbook) in [#497](https://github.com/productdevbook/hamur/pull/497) ([9ccf9f0](https://github.com/productdevbook/hamur/commit/9ccf9f08fd814a891e131f9a9ce8fea8183b2c2e))
- **@hamur/db**: Let the adapters and modules own their diagnostics, one message per code - by [@productdevbook](https://github.com/productdevbook) in [#487](https://github.com/productdevbook/hamur/pull/487) ([5ee5a72](https://github.com/productdevbook/hamur/commit/5ee5a72817c279f4a6d27f63b95e359587e2b4ff))

### 📖 Documentation

- Every package is released at hamur's version - by [@productdevbook](https://github.com/productdevbook) in [#494](https://github.com/productdevbook/hamur/pull/494) ([4a81f4c](https://github.com/productdevbook/hamur/commit/4a81f4cf328889f81d681738f6824139b545c2d3))

##### [View changes on GitHub](https://github.com/productdevbook/hamur/compare/v0.0.9...v0.1.0)

## Earlier releases

The notes of the versions before 0.1.0 are on GitHub: [0.0.9](https://github.com/productdevbook/hamur/releases/tag/v0.0.9), [0.0.8](https://github.com/productdevbook/hamur/releases/tag/v0.0.8), [0.0.7](https://github.com/productdevbook/hamur/releases/tag/v0.0.7), [0.0.6](https://github.com/productdevbook/hamur/releases/tag/v0.0.6), [0.0.5](https://github.com/productdevbook/hamur/releases/tag/v0.0.5), [0.0.4](https://github.com/productdevbook/hamur/releases/tag/v0.0.4), [0.0.3](https://github.com/productdevbook/hamur/releases/tag/v0.0.3), [0.0.2](https://github.com/productdevbook/hamur/releases/tag/v0.0.2), [0.0.1](https://github.com/productdevbook/hamur/releases/tag/v0.0.1).
