import type { AnimationClip, Mesh } from "three"
import sampleUrl from "../assets/sample-robot.glb?url"
import { collectDroppedFiles } from "./collect-files.ts"
import { create, find } from "./dom.ts"
import { setUpLightPad } from "./light-pad.ts"
import { isCompanionFile, isModelFile, loadModel } from "./load-model.ts"
import { type LoadedModel, ModelLoadError } from "./model.ts"
import {
  markSelectedPart,
  renderFacts,
  renderHud,
  renderMaterials,
  renderParts,
} from "./panels.ts"
import { loadSettings, saveSettings } from "./settings-store.ts"
import {
  buildTimelineTicks,
  clipFrameCount,
  detectClipFps,
  frameAt,
} from "./timeline.ts"
import { type Settings, Viewer, type ViewName } from "./viewer.ts"

const settings: Settings = loadSettings()

const notice = find("#notice")
const loading = find("#loading")

function showNotice(message: string) {
  find("#notice-text").textContent = message
  notice.hidden = false
}

function startViewer(): Viewer | null {
  try {
    return new Viewer(find("#stage"), settings)
  } catch (cause) {
    console.error(cause)
    showNotice(
      "3D を表示できません。ブラウザの WebGL 2（ハードウェアアクセラレーション）が有効か確認してください。",
    )
    return null
  }
}

const viewer = startViewer()
if (viewer) run(viewer)
setUpTabs()

function run(viewer: Viewer) {
  let current: { file: File; companions: File[] } | null = null
  let model: LoadedModel | null = null
  let gridCell: number | null = null
  let selected: Mesh | null = null
  let latestRequest = 0

  const updateHud = () => {
    if (model) renderHud(model, gridCell, selected)
  }
  viewer.onGridChange = (cell) => {
    gridCell = cell
    updateHud()
  }
  viewer.onFps = (value) => {
    find("#fps").textContent = String(value)
  }
  viewer.onSelect = (mesh) => {
    selected = mesh
    updateHud()
    if (model) markSelectedPart(model, mesh)
  }

  setUpHudToggle()
  const timeline = setUpTimeline(viewer)
  const motion = setUpMotion(viewer, timeline)

  async function open(file: File, companions: File[]) {
    const request = ++latestRequest
    notice.hidden = true
    loading.hidden = false
    // Parsing blocks the main thread, so let the loading message paint first.
    await new Promise((resolve) => setTimeout(resolve, 30))
    try {
      const loaded = await loadModel(file, companions, viewer.renderer)
      if (request !== latestRequest) {
        loaded.dispose()
        return
      }
      // Adding textures reopens the same file, which should not change the mode.
      const keepsMode = current?.file === file
      current = { file, companions }
      // Read before the viewer moves the model or swaps its materials.
      renderFacts(loaded)
      renderMaterials(loaded, viewer)
      renderParts(loaded, viewer)
      model = loaded
      viewer.setModel(loaded)
      updateHud()
      showClips(loaded, keepsMode)
      find("#file-name").textContent = file.name
      find("#skeleton-row").hidden = loaded.boneCount === 0
      reportMissingTextures(loaded)
    } catch (cause) {
      if (request !== latestRequest) return
      console.error(cause)
      showNotice(
        cause instanceof ModelLoadError
          ? cause.message
          : "モデルを表示できませんでした。",
      )
    } finally {
      if (request === latestRequest) loading.hidden = true
    }
  }

  function reportMissingTextures(loaded: LoadedModel) {
    const missing = new Set(
      [...loaded.materials.values()]
        .flat()
        .filter(({ status }) => status === "missing")
        .map(({ file }) => file),
    )
    if (missing.size === 0) return
    showNotice(
      `テクスチャが ${missing.size} 件見つかりません（${[...missing].slice(0, 3).join("、")}${missing.size > 3 ? " ほか" : ""}）。画像ファイルを追加で開くと反映されます。`,
    )
  }

  function showClips({ clips }: LoadedModel, keepsMode: boolean) {
    find("#clip").replaceChildren(
      ...clips.map((clip, index) =>
        create("option", {
          value: String(index),
          textContent: clip.name || `アニメーション ${index + 1}`,
        }),
      ),
    )
    timeline.setClips(clips)
    viewer.setPlaybackRate(Number(find<HTMLSelectElement>("#speed").value))
    motion.reset(clips.length > 0, keepsMode)
  }

  function openFiles(files: File[]) {
    if (files.length === 0) return
    const [file] = files.filter(isModelFile)
    const others = files.filter(isCompanionFile)
    if (file) {
      void open(file, others)
    } else if (current && others.length > 0) {
      void open(current.file, [...current.companions, ...others])
    } else {
      showNotice(
        "このファイルは開けません。GLB / glTF / FBX を選んでください。",
      )
    }
  }

  setUpFileInputs(openFiles)
  const persist = () => saveSettings(settings)
  viewer.onLightDirectionChange = persist
  setUpSettings(viewer, settings, persist)
  setUpLightPad(viewer)
  setUpCustomColor("background", "backgroundColor")
  setUpCustomColor("floorTint", "floorColor")
  setUpViews(viewer)
  setUpScreenshot(viewer, () => current?.file.name ?? "model")
  setUpShortcuts(viewer)

  void (async () => {
    const response = await fetch(sampleUrl)
    const sample = new File([await response.blob()], "sample-robot.glb")
    if (latestRequest === 0) await open(sample, [])
  })()
}

function setUpHudToggle() {
  const toggle = find("#hud-toggle")
  // The figures would cover much of the model on a phone.
  const isSmall = matchMedia("(max-width: 799px), (max-height: 500px)").matches
  toggle.ariaExpanded = String(!isSmall)
  toggle.addEventListener("click", () => {
    toggle.ariaExpanded = String(toggle.ariaExpanded !== "true")
  })
}

function setUpFileInputs(openFiles: (files: File[]) => void) {
  const picker = find<HTMLInputElement>("#picker")
  find("#open").addEventListener("click", () => picker.click())
  picker.addEventListener("change", () => {
    openFiles([...(picker.files ?? [])])
    picker.value = ""
  })

  const drop = find("#drop")
  const carriesFiles = (event: DragEvent) =>
    event.dataTransfer?.types.includes("Files") ?? false
  window.addEventListener("dragover", (event) => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    drop.hidden = false
  })
  window.addEventListener("dragleave", (event) => {
    if (event.relatedTarget === null) drop.hidden = true
  })
  window.addEventListener("drop", async (event) => {
    if (!event.dataTransfer || !carriesFiles(event)) return
    event.preventDefault()
    drop.hidden = true
    openFiles(await collectDroppedFiles(event.dataTransfer))
  })
}

function setUpSettings(
  viewer: Viewer,
  current: Settings,
  onChange: () => void,
) {
  for (const input of document.querySelectorAll<HTMLInputElement>(
    'input[name]:not([name="mode"])',
  )) {
    const name = input.name as keyof Settings
    const initial = current[name]
    if (input.type === "checkbox") input.checked = Boolean(initial)
    else if (input.type === "radio") input.checked = input.value === initial
    else if (initial !== null && initial !== undefined)
      input.value = String(initial)

    const apply = () => {
      const value =
        input.type === "checkbox"
          ? input.checked
          : input.type === "range"
            ? input.valueAsNumber
            : input.value
      viewer.update({ [name]: value } as Partial<Settings>)
      onChange()
    }
    input.addEventListener("input", apply)
  }
}

/** Picking a colour also switches to it, whichever choice was active. */
function setUpCustomColor(choice: string, colorName: string) {
  const custom = find<HTMLInputElement>(
    `input[name="${choice}"][value="custom"]`,
  )
  const color = find(`input[name="${colorName}"]`)
  const choose = () => {
    if (!custom.checked) custom.click()
  }
  color.addEventListener("click", choose)
  color.addEventListener("input", choose)
}

function setUpViews(viewer: Viewer) {
  const buttons =
    document.querySelectorAll<HTMLButtonElement>("button[data-view]")
  for (const button of buttons) {
    button.addEventListener("click", () =>
      viewer.setView(button.dataset.view as ViewName),
    )
  }
  viewer.onViewChange = (view) => {
    for (const button of buttons) {
      button.ariaPressed = String(button.dataset.view === view)
    }
  }
  find("#fit").addEventListener("click", () => viewer.fit())
}

/** Normal mode shows the pose stored in the file; motion mode plays its clips. */
function setUpMotion(
  viewer: Viewer,
  timeline: {
    setPlaying: (next: boolean) => void
    selectClip: (index: number) => void
  },
) {
  const normal = find<HTMLInputElement>('input[name="mode"][value="normal"]')
  const motion = find<HTMLInputElement>('input[name="mode"][value="motion"]')

  const apply = () => {
    find("#timeline").hidden = !motion.checked
    if (motion.checked) {
      timeline.selectClip(Number(find<HTMLSelectElement>("#clip").value))
      const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches
      timeline.setPlaying(!isCalm)
    } else {
      timeline.setPlaying(false)
      viewer.stopClip()
    }
  }
  const reset = (hasClips: boolean, keepsMode: boolean) => {
    motion.disabled = !hasClips
    find("#mode").title = hasClips
      ? "通常 / モーションの切り替え (M)"
      : "このモデルにはアニメーションがありません"
    if (!hasClips || !keepsMode) normal.checked = true
    apply()
  }
  normal.addEventListener("change", apply)
  motion.addEventListener("change", apply)
  return { reset }
}

function setUpTimeline(viewer: Viewer) {
  const play = find("#play")
  const scrubber = find("#scrubber")
  const seek = find<HTMLInputElement>("#seek")
  const ticks = find("#ticks")
  const readout = find("#readout")
  const frameEl = find("#frame")
  const timeEl = find("#time")
  const clipSelect = find<HTMLSelectElement>("#clip")
  const speed = find<HTMLSelectElement>("#speed")
  let isPlaying = false
  let clips: AnimationClip[] = []
  let fps = 30
  let totalFrames = 0
  let currentFrame = 0

  const setPlaying = (next: boolean) => {
    isPlaying = next
    play.classList.toggle("playing", next)
    play.ariaLabel = next ? "一時停止" : "再生"
    viewer.setPlaying(next)
  }

  const setSeek = (ratio: number) => {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0))
    seek.value = String(clamped)
    seek.style.setProperty("--progress", `${clamped * 100}%`)
  }

  const renderTicks = () => {
    const width = ticks.clientWidth
    if (totalFrames <= 0 || width <= 0) {
      ticks.replaceChildren()
      return
    }
    ticks.replaceChildren(
      ...buildTimelineTicks(totalFrames, width).map((tick) => {
        const el = create(
          "span",
          { className: tick.major ? "tick major" : "tick" },
          ...(tick.label ? [create("span", { textContent: tick.label })] : []),
        )
        el.style.setProperty("--at", `${tick.ratio * 100}%`)
        if (tick.align !== "center") el.dataset.align = tick.align
        return el
      }),
    )
  }

  const selectClip = (index: number) => {
    const active = clips[index]
    fps = detectClipFps(active)
    totalFrames = active ? clipFrameCount(active.duration, fps) : 0
    currentFrame = 0
    readout.title = `${fps} fps`
    renderTicks()
    viewer.playClip(index)
  }

  const setClips = (next: AnimationClip[]) => {
    clips = next
  }

  new ResizeObserver(renderTicks).observe(scrubber)

  play.addEventListener("click", () => setPlaying(!isPlaying))
  seek.addEventListener("input", () => {
    setPlaying(false)
    setSeek(seek.valueAsNumber)
    viewer.seek(seek.valueAsNumber)
  })
  seek.addEventListener("keydown", (event) => {
    if (totalFrames <= 0) return
    const delta =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
    if (delta === 0) return
    event.preventDefault()
    setPlaying(false)
    const step = event.shiftKey ? 10 : 1
    const next = Math.min(totalFrames, Math.max(0, currentFrame + delta * step))
    currentFrame = next
    const ratio = next / totalFrames
    setSeek(ratio)
    viewer.seek(ratio)
  })
  clipSelect.addEventListener("change", () =>
    selectClip(Number(clipSelect.value)),
  )
  speed.addEventListener("change", () =>
    viewer.setPlaybackRate(Number(speed.value)),
  )
  viewer.onAnimationTick = (time, duration) => {
    setSeek(duration > 0 ? time / duration : 0)
    currentFrame = frameAt(time, duration, totalFrames)
    frameEl.textContent = `${currentFrame} / ${totalFrames} f`
    timeEl.textContent = `${time.toFixed(1)} / ${duration.toFixed(1)} 秒`
  }
  return { setPlaying, setClips, selectClip }
}

function setUpScreenshot(viewer: Viewer, modelName: () => string) {
  find("#screenshot").addEventListener("click", async () => {
    const blob = await viewer.screenshot()
    if (!blob) {
      showNotice("画像を保存できませんでした。")
      return
    }
    const url = URL.createObjectURL(blob)
    create("a", {
      href: url,
      download: `${modelName().replace(/\.[^.]+$/, "")}.png`,
    }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  })

  const fullscreen = find("#fullscreen")
  // iPhone Safari has no element fullscreen.
  fullscreen.hidden = !document.fullscreenEnabled
  fullscreen.addEventListener("click", () =>
    document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen(),
  )
}

function setUpShortcuts(viewer: Viewer) {
  const toggle = (name: string) =>
    find<HTMLInputElement>(`input[name="${name}"]`).click()
  const cycle = (name: string) => {
    const options = [
      ...document.querySelectorAll<HTMLInputElement>(
        `input[name="${name}"]:enabled`,
      ),
    ]
    const selected = options.findIndex(({ checked }) => checked)
    options[(selected + 1) % options.length]?.click()
  }
  const press = (selector: string) => () => find(selector).click()
  const shortcuts: Record<string, () => void> = {
    1: press('[data-view="oblique"]'),
    2: press('[data-view="front"]'),
    3: press('[data-view="side"]'),
    4: press('[data-view="top"]'),
    f: press("#fit"),
    s: press("#screenshot"),
    " ": () => {
      if (!find("#timeline").hidden) find("#play").click()
    },
    escape: () => viewer.select(null),
    m: () => cycle("mode"),
    t: () => cycle("shading"),
    p: () => cycle("projection"),
    w: () => cycle("wireframe"),
    r: () => toggle("autoRotate"),
    g: () => toggle("grid"),
    x: () => toggle("axes"),
    z: () => toggle("axesDepth"),
  }
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
    const isControl = (event.target as Element).closest(
      "button, input, select, a",
    )
    if (isControl && (event.key === " " || isControl.matches("select"))) return
    const action = shortcuts[event.key.toLowerCase()]
    if (!action) return
    event.preventDefault()
    action()
  })
}

function setUpTabs() {
  const panel = find("#panel")
  const tabs = [...panel.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  const collapsible = matchMedia(
    "(max-width: 799px) and (not ((orientation: landscape) and (max-height: 500px)))",
  )

  const select = (chosen: HTMLButtonElement | null) => {
    for (const tab of tabs) {
      const isSelected = tab === chosen
      tab.ariaSelected = String(isSelected)
      tab.tabIndex = isSelected || (!chosen && tab === tabs[0]) ? 0 : -1
      find(`#${tab.getAttribute("aria-controls")}`).hidden = !isSelected
    }
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => {
      const isOpen = tab.ariaSelected === "true"
      select(isOpen && collapsible.matches ? null : tab)
    })
    tab.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
      if (!step) return
      const next = tabs[(index + step + tabs.length) % tabs.length]
      if (!next) return
      select(next)
      next.focus()
    })
  })

  const reset = () => select(collapsible.matches ? null : (tabs[0] ?? null))
  collapsible.addEventListener("change", reset)
  reset()

  find("#notice-close").addEventListener("click", () => {
    notice.hidden = true
  })
}
