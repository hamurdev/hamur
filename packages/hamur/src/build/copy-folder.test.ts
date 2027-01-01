import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { cp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { slashPath } from "../shared/slash-path.ts"
import { copyFolder } from "./copy-folder.ts"

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hamur-copy-folder-"))
  mkdirSync(join(root, "out"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const at = (path: string) => join(root, path)
function file(path: string, text = path, mode = 0o644) {
  mkdirSync(dirname(at(path)), { recursive: true })
  writeFileSync(at(path), text)
  chmodSync(at(path), mode)
}

/** Runs the copy and returns the paths the link rule was asked for; a path in `refused` throws there. */
async function copy(options: { named?: (path: string) => boolean | void; refused?: string } = {}) {
  const asked: string[] = []
  await copyFolder(
    at("public"),
    at("out"),
    async (source) => options.named?.(slashPath(source.slice(root.length + 1))) ?? true,
    (source) => {
      const path = slashPath(source.slice(root.length + 1))
      asked.push(path)
      if (path === options.refused) throw new Error("refused " + path)
      return true
    },
  )
  return asked
}

/** A name rule that lets everything through and runs `change` the first time it is asked for `path`. */
function when(path: string, change: () => void) {
  let changed = false
  return (asked: string) => {
    if (changed || asked !== path) return
    changed = true
    change()
  }
}

const unixTest = test.skipIf(process.platform === "win32")

test("asks the link rule for the folder and for links, not for each real file", async () => {
  for (let i = 0; i < 40; i++) file(`public/${i % 4}/${i}.txt`)
  symlinkSync("../0/0.txt", at("public/1/link"))
  expect(await copy()).toEqual(["public", "public/1/link"])
  expect(readdirSync(at("out"), { recursive: true })).toHaveLength(45)
  expect(readlinkSync(at("out/1/link"))).toBe(at("public/0/0.txt"))
})

test("a refused link in a nested folder stops the copy before any file is written", async () => {
  file("public/a.txt")
  file("public/one/two/b.txt")
  file("server/mail.txt")
  symlinkSync("../../../server/mail.txt", at("public/one/two/link"))
  await expect(copy({ refused: "public/one/two/link" })).rejects.toThrow("refused public/one/two/link")
  expect(
    readdirSync(at("out"), { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()),
  ).toEqual([])
})

test("a file that becomes a link after it was listed is asked about, and its target is not copied", async () => {
  file("public/a.txt")
  file("server/mail.txt", "secret")
  const swap = when("public/a.txt", () => {
    rmSync(at("public/a.txt"))
    symlinkSync("../server/mail.txt", at("public/a.txt"))
  })
  await expect(copy({ named: swap, refused: "public/a.txt" })).rejects.toThrow("refused public/a.txt")
  expect(readdirSync(at("out"))).toEqual([])
})

for (const listed of [true, false])
  test(`a folder that becomes a link ${listed ? "after" : "before"} its files were listed is not copied through`, async () => {
    file("public/docs/mail.txt", "public")
    file("server/mail.txt", "secret")
    const refused = listed ? "public/docs/mail.txt" : "public/docs"
    const swap = when(refused, () => {
      renameSync(at("public/docs"), at("moved"))
      symlinkSync("../server", at("public/docs"))
    })
    await expect(copy({ named: swap, refused })).rejects.toThrow("refused " + refused)
    expect(readdirSync(at("out"), { recursive: true }).filter((path) => String(path).endsWith(".txt"))).toEqual([])
  })

test("leaves out what the name rule refuses, and everything below it", async () => {
  file("public/.git/config")
  file("public/a/.env")
  file("public/a/b.txt")
  const named: string[] = []
  await copy({
    named: (path) => {
      named.push(path)
      return !path.includes("/.")
    },
  })
  expect(readdirSync(at("out"), { recursive: true }).toSorted()).toEqual(["a", join("a", "b.txt")])
  expect(named).not.toContain("public/.git/config")
})

test("replaces a file and a link that are already there, without writing through the link", async () => {
  file("kept.txt", "kept")
  file("out/a.txt", "a much longer layer text", 0o444)
  symlinkSync(at("kept.txt"), at("out/b.txt"))
  file("public/a.txt", "app")
  file("public/b.txt", "app")
  await copy()
  expect(readFileSync(at("out/a.txt"), "utf8")).toBe("app")
  expect(lstatSync(at("out/b.txt")).isFile()).toBe(true)
  expect(readFileSync(at("kept.txt"), "utf8")).toBe("kept")
})

unixTest("keeps the modes of files and folders, whatever the umask, and of a folder that was there", async () => {
  file("public/all.txt", "all", 0o666)
  file("public/closed/only.txt", "only", 0o400)
  mkdirSync(at("public/empty"))
  file("public/shared/new.txt")
  mkdirSync(at("out/shared"))
  chmodSync(at("public/empty"), 0o777)
  chmodSync(at("public/closed"), 0o500)
  chmodSync(at("public/shared"), 0o700)
  chmodSync(at("out/shared"), 0o755)
  const mode = (path: string) => lstatSync(at(path)).mode & 0o7777
  try {
    await copy()
    expect(
      ["all.txt", "closed", "closed/only.txt", "empty", "shared"].map((path) => mode("out/" + path).toString(8)),
    ).toEqual(["666", "500", "400", "777", "755"])
  } finally {
    chmodSync(at("public/closed"), 0o700)
    if (lstatSync(at("out/closed"), { throwIfNoEntry: false })) chmodSync(at("out/closed"), 0o700)
  }
})

unixTest("a failed copy leaves no folder more open than its source", async () => {
  file("public/logo")
  file("out/logo/index.svg")
  file("public/photos/a.jpg")
  chmodSync(at("public/photos"), 0o700)
  await expect(copy()).rejects.toThrow()
  expect(lstatSync(at("out/photos")).mode & 0o777).toBe(0o700)
})

const failures: Record<string, () => void> = {
  "a folder over a file": () => {
    file("public/a/b.txt")
    file("out/a")
  },
  "a file over a folder": () => {
    file("public/a")
    file("out/a/b.txt")
  },
  "a folder over a link": () => {
    file("public/a/b.txt")
    symlinkSync(at("public"), at("out/a"))
  },
  "a public folder that is a link": () => {
    file("real/a.txt")
    symlinkSync(at("real"), at("public"))
  },
  "a FIFO": () => {
    mkdirSync(at("public"))
    Bun.spawnSync(["mkfifo", at("public/pipe")])
  },
  "an unreadable folder": () => {
    file("public/a/b.txt")
    chmodSync(at("public/a"), 0)
  },
  "an unreadable file": () => file("public/a.txt", "a", 0),
}
for (const [name, arrange] of Object.entries(failures))
  test.skipIf(process.platform === "win32" || (process.getuid?.() === 0 && name.startsWith("an unreadable")))(
    `${name} fails as cp does`,
    async () => {
      arrange()
      const failure = (error: NodeJS.ErrnoException) => [error.code, error.message]
      const expected = await cp(at("public"), at("out"), { recursive: true, filter: async () => true }).then(
        () => undefined,
        failure,
      )
      if (name === "an unreadable folder") chmodSync(at("out/a"), 0o700)
      if (name.startsWith("an unreadable")) rmSync(at("out/a"), { recursive: true, force: true })
      expect(expected).toBeDefined()
      expect(await copy().then(() => undefined, failure)).toEqual(expected)
      if (name === "an unreadable folder") chmodSync(at("public/a"), 0o700)
    },
  )
