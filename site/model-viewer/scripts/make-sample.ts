import { buildSampleRobot } from "./sample-robot.ts"

const target = new URL("../assets/sample-robot.glb", import.meta.url)
const size = await Bun.write(target, buildSampleRobot())
console.log(`${target.pathname} (${size} bytes)`)
