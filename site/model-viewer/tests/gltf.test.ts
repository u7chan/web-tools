import { describe, expect, test } from "bun:test"
import { buildSampleRobot } from "../scripts/sample-robot.ts"
import { readGltfJson } from "../src/load-gltf.ts"
import { ModelLoadError } from "../src/model.ts"

const encode = (text: string) =>
  new TextEncoder().encode(text).buffer as ArrayBuffer

describe("readGltfJson", () => {
  test("reads the JSON chunk of a GLB", () => {
    const json = readGltfJson(buildSampleRobot().buffer)
    expect(json.asset.version).toBe("2.0")
    expect(json.materials).toHaveLength(5)
  })

  test("reads a .gltf text file", () => {
    const json = readGltfJson(encode('{"asset":{"version":"2.0"}}'))
    expect(json.asset.version).toBe("2.0")
  })

  test.each(["not json", "{}", ""])("rejects %p", (text) => {
    expect(() => readGltfJson(encode(text))).toThrow(ModelLoadError)
  })

  test("reports a GLB that was cut off in the middle of its JSON", () => {
    const truncated = buildSampleRobot().buffer.slice(0, 200)
    expect(() => readGltfJson(truncated)).toThrow("途中で切れている")
  })

  test("names the version problem for glTF 1.0 binaries", () => {
    const glb = new DataView(new ArrayBuffer(20))
    glb.setUint32(0, 0x46546c67, true)
    glb.setUint32(4, 1, true)
    expect(() => readGltfJson(glb.buffer)).toThrow("glTF 1.0")
  })
})

test("the committed sample matches its generator", async () => {
  const committed = Bun.file(
    new URL("../assets/sample-robot.glb", import.meta.url),
  )
  expect(new Uint8Array(await committed.arrayBuffer())).toEqual(
    buildSampleRobot(),
  )
})
