import { join } from "node:path"

/** Set to "1" in every build `setup` and the test preload make; a module that would send reads it (`@hamur/mail` forces its outbox). */
export const TEST_BUILD_ENV = "HAMUR_TEST_BUILD"

export const testBuildResult = (buildDir: string) => join(buildDir, "test-app.json")
