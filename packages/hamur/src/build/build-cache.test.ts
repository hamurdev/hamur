  expect(await Bun.file(join(dir, "old02.inputs.json")).exists()).toBe(false)
  expect(await Bun.file(join(dir, "old03.inputs.json")).exists()).toBe(true)
}, 120_000)

test("pruneBuildCache drops an index whose archive is gone", async () => {
  const { root } = await app()
  const dir = cacheDirOf(root)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "a.tar"), "x")
  await writeFile(join(dir, "a.inputs.json"), "{}")
  await writeFile(join(dir, "b.inputs.json"), "{}")
  await pruneBuildCache(dir)
  expect((await readdir(dir)).toSorted()).toEqual(["a.inputs.json", "a.tar"])
})

test("canonical sorts keys and reads functions, RegExps and toJSON values", () => {
  expect(canonical({ b: 1, a: [true, null] })).toBe(canonical({ a: [true, null], b: 1 }))
  expect(
    canonical(
      new Map([
        ["a", 1],
        ["b", 2],
      ]),
    ),
  ).toBe(
    canonical(
      new Map([
        ["b", 2],
        ["a", 1],
      ]),
    ),
  )
  expect(canonical(new Set(["a", "b"]))).toBe(canonical(new Set(["b", "a"])))
  expect(canonical({ f: () => 1 })).not.toBe(canonical({ f: () => 2 }))
  expect(canonical({ r: /a/ })).not.toBe(canonical({ r: /b/ }))
  expect(canonical(new URL("https://a.example"))).not.toBe(canonical(new URL("https://b.example")))
  const cyclic: Record<string, unknown> = {}
  cyclic.self = cyclic
  expect(canonical(cyclic)).toBe(`{"self":cycle}`)
})

test("canonical writes a path under rootDir apart from any string and keeps one outside it", () => {
  expect(canonical({ dir: "/work/a/app/.output", root: "/work/a/app" }, "/work/a/app")).toBe(
    `{"dir":root:"/.output","root":root:""}`,
  )
  expect(canonical("<rootDir>/data", "/work/a/app")).not.toBe(canonical("/work/a/app/data", "/work/a/app"))
