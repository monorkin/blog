const EXPAND_DURATION = 340
const REVEAL_DURATION = 540
const CLOSE_DURATION = 280
const EXPAND_EASING = "cubic-bezier(0.22, 1, 0.36, 1)"
const CLOSE_EASING = "cubic-bezier(0.4, 0, 0.2, 1)"

const PIXELS_PER_PARTICLE = 40
const MIN_PARTICLES = 180
const MAX_IDLE_PARTICLES = 900
const MAX_REVEAL_PARTICLES = 2400
const MAX_REVEAL_HEIGHT = 960
const CURSOR_RADIUS = 46
const LABEL_FEATHER = 18

const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)")
const DARK_SCHEME = window.matchMedia("(prefers-color-scheme: dark)")

type Mode = "idle" | "forming" | "dispersing" | "open"
type Tone = "base" | "bright" | "accent"

interface Point {
  x: number
  y: number
}

interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

interface Particle {
  x: number
  y: number
  sx: number
  sy: number
  tx: number
  ty: number
  arcX: number
  arcY: number
  delay: number
  vx: number
  vy: number
  angle: number
  speed: number
  size: number
  phase: number
  twinkle: number
  tone: Tone
}

class SpoilerInk {
  #root: HTMLElement
  #details: HTMLDetailsElement
  #summary: HTMLElement
  #header: HTMLElement
  #canvas: HTMLCanvasElement
  #context: CanvasRenderingContext2D | null
  #body: HTMLElement
  #content: HTMLElement

  #particles: Particle[] = []
  #width = 0
  #height = 0
  #closedHeight = 60
  #labelRect: Rect = { left: 0, top: 0, right: 0, bottom: 0 }
  #mode: Mode = "idle"
  #transitionStart = 0
  #frameId = 0
  #visible = true
  #pointerX = -999
  #pointerY = -999
  #bodyAnimation?: Animation
  #contentAnimation?: Animation
  #resizeObserver: ResizeObserver
  #intersectionObserver: IntersectionObserver
  #schemeObserver: MutationObserver

  constructor(root: HTMLElement) {
    this.#root = root
    this.#details = root.querySelector(".spoiler__details")!
    this.#summary = root.querySelector(".spoiler__summary")!
    this.#header = root.querySelector(".spoiler__header")!
    this.#canvas = root.querySelector(".spoiler__ink")!
    this.#context = this.#canvas.getContext("2d")
    this.#body = root.querySelector(".spoiler__body")!
    this.#content = root.querySelector(".spoiler__content")!

    this.#mode = this.#details.open ? "open" : "idle"
    this.#root.dataset.state = this.#details.open ? "open" : "closed"

    this.#summary.addEventListener("click", this.#toggle)
    this.#summary.addEventListener("pointermove", this.#trackPointer)
    this.#summary.addEventListener("pointerleave", this.#clearPointer)
    this.#details.addEventListener("toggle", this.#syncNativeToggle)

    this.#resizeObserver = new ResizeObserver(() => this.#handleResize())
    this.#resizeObserver.observe(this.#root)

    this.#intersectionObserver = new IntersectionObserver(entries => {
      this.#visible = entries.some(entry => entry.isIntersecting)
      this.#updateLoop()
    })
    this.#intersectionObserver.observe(this.#root)

    this.#schemeObserver = new MutationObserver(this.#redrawIfIdle)
    this.#schemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: [ "class" ] })
    DARK_SCHEME.addEventListener("change", this.#redrawIfIdle)
    REDUCED_MOTION.addEventListener("change", () => this.#updateLoop())

    this.#syncClosedGeometry()
  }

  get #isOpen() {
    return this.#root.dataset.state === "open"
  }

  get #running() {
    return this.#frameId !== 0
  }

  #toggle = (event: MouseEvent) => {
    event.preventDefault()

    if (this.#isOpen) {
      this.#close()
    } else {
      this.#open()
    }
  }

  #open() {
    const startHeight = this.#cancelAnimations()

    this.#body.inert = false
    this.#details.open = true
    this.#root.dataset.state = "open"

    if (REDUCED_MOTION.matches) {
      this.#mode = "open"
      delete this.#root.dataset.animating
      this.#stop()
      return
    }

    const summaryHeight = this.#summary.getBoundingClientRect().height
    const targetHeight = this.#body.scrollHeight
    const canvasHeight = Math.min(Math.round(summaryHeight + targetHeight), MAX_REVEAL_HEIGHT)
    const targets = this.#sampleTextPoints(canvasHeight)

    this.#root.dataset.animating = ""
    this.#resizeCanvas(this.#width, canvasHeight)
    this.#prepareFormingParticles(targets, summaryHeight)

    this.#mode = "forming"
    this.#transitionStart = performance.now()
    this.#start()

    this.#bodyAnimation = this.#body.animate(
      [ { blockSize: `${startHeight}px` }, { blockSize: `${targetHeight}px` } ],
      { duration: EXPAND_DURATION, easing: EXPAND_EASING }
    )
    this.#contentAnimation = this.#content.animate(
      [
        { opacity: 0, filter: "blur(4px)", offset: 0 },
        { opacity: 0, filter: "blur(3px)", offset: 0.36 },
        { opacity: 1, filter: "blur(0px)", offset: 1 }
      ],
      { duration: REVEAL_DURATION - 40, easing: "ease-out" }
    )

    this.#bodyAnimation.onfinish = () => {
      this.#bodyAnimation = undefined
    }

    this.#contentAnimation.onfinish = () => {
      this.#contentAnimation = undefined
    }
  }

  #close() {
    const startHeight = this.#cancelAnimations()

    this.#root.dataset.state = "closed"
    this.#body.inert = true

    if (REDUCED_MOTION.matches) {
      this.#details.open = false
      this.#body.inert = false
      this.#mode = "idle"
      delete this.#root.dataset.animating
      this.#syncClosedGeometry()
      return
    }

    const wasForming = this.#mode === "forming"
    const summaryHeight = this.#closedHeight
    const canvasHeight = Math.min(Math.round(summaryHeight + startHeight), MAX_REVEAL_HEIGHT)

    this.#root.dataset.animating = ""
    this.#resizeCanvas(this.#width, canvasHeight)

    if (wasForming) {
      this.#redirectParticlesToBar(summaryHeight)
    } else {
      const sources = this.#sampleTextPoints(canvasHeight)
      this.#prepareDispersingParticles(sources, summaryHeight)
    }

    this.#mode = "dispersing"
    this.#transitionStart = performance.now()
    this.#start()

    this.#bodyAnimation = this.#body.animate(
      [ { blockSize: `${startHeight}px` }, { blockSize: "0px" } ],
      { duration: CLOSE_DURATION, easing: CLOSE_EASING }
    )
    this.#contentAnimation = this.#content.animate(
      [
        { opacity: 1, filter: "blur(0px)", offset: 0 },
        { opacity: 0, filter: "blur(3px)", offset: 0.55 },
        { opacity: 0, filter: "blur(3px)", offset: 1 }
      ],
      { duration: CLOSE_DURATION, easing: CLOSE_EASING }
    )

    this.#bodyAnimation.onfinish = () => {
      this.#details.open = false
      this.#body.inert = false
      this.#bodyAnimation = undefined
      this.#contentAnimation = undefined
      this.#finishClosing()
    }
  }

  #finishOpening() {
    this.#mode = "open"
    delete this.#root.dataset.animating
    this.#stop()
    this.#context?.clearRect(0, 0, this.#width, this.#height)
  }

  #finishClosing() {
    delete this.#root.dataset.animating
    this.#mode = "idle"
    this.#syncClosedGeometry(true)
    this.#updateLoop()
  }

  #cancelAnimations() {
    const currentHeight = this.#details.open ? this.#body.getBoundingClientRect().height : 0

    this.#bodyAnimation?.cancel()
    this.#contentAnimation?.cancel()
    this.#bodyAnimation = undefined
    this.#contentAnimation = undefined

    return currentHeight
  }

  // Handles browser-initiated toggles such as Ctrl+F finding text inside a closed spoiler
  #syncNativeToggle = () => {
    if (this.#bodyAnimation || this.#mode === "forming" || this.#mode === "dispersing") {
      return
    }

    this.#body.inert = false
    this.#root.dataset.state = this.#details.open ? "open" : "closed"
    this.#mode = this.#details.open ? "open" : "idle"
    delete this.#root.dataset.animating

    if (!this.#details.open) {
      this.#syncClosedGeometry()
    }

    this.#updateLoop()
  }

  #trackPointer = (event: PointerEvent) => {
    if (this.#mode !== "idle") {
      return
    }

    const rect = this.#root.getBoundingClientRect()
    this.#pointerX = event.clientX - rect.left
    this.#pointerY = event.clientY - rect.top
  }

  #clearPointer = () => {
    this.#pointerX = -999
    this.#pointerY = -999
  }

  #handleResize() {
    if (this.#mode === "idle") {
      this.#syncClosedGeometry()
    }
  }

  #syncClosedGeometry(keepExistingParticles = false) {
    const rootRect = this.#root.getBoundingClientRect()
    const summaryRect = this.#summary.getBoundingClientRect()
    const headerRect = this.#header.getBoundingClientRect()
    const width = Math.round(rootRect.width)
    const height = Math.round(summaryRect.height)

    if (width === 0 || height === 0) {
      return
    }

    this.#closedHeight = height
    this.#labelRect = {
      left: headerRect.left - rootRect.left,
      top: headerRect.top - rootRect.top,
      right: headerRect.right - rootRect.left,
      bottom: headerRect.bottom - rootRect.top
    }

    const sizeChanged = width !== this.#width || height !== this.#height
    this.#resizeCanvas(width, height)

    if (!keepExistingParticles && (sizeChanged || this.#particles.length === 0)) {
      this.#seedIdleParticles()
    } else if (keepExistingParticles) {
      this.#trimToIdleParticles()
    }

    if (this.#mode === "idle") {
      this.#drawIdle(performance.now())
      this.#updateLoop()
    }
  }

  #resizeCanvas(width: number, height: number) {
    this.#width = width
    this.#height = height

    const scale = Math.min(window.devicePixelRatio || 1, 2)
    this.#canvas.style.blockSize = `${height}px`
    this.#canvas.width = Math.round(width * scale)
    this.#canvas.height = Math.round(height * scale)
    this.#context?.setTransform(scale, 0, 0, scale, 0, 0)
  }

  #seedIdleParticles() {
    const count = Math.min(MAX_IDLE_PARTICLES, Math.max(MIN_PARTICLES, Math.floor((this.#width * this.#closedHeight) / PIXELS_PER_PARTICLE)))

    this.#particles = Array.from({ length: count }, () => this.#makeParticle(
      Math.random() * this.#width,
      Math.random() * this.#closedHeight
    ))
  }

  #trimToIdleParticles() {
    const targetCount = Math.min(MAX_IDLE_PARTICLES, Math.max(MIN_PARTICLES, Math.floor((this.#width * this.#closedHeight) / PIXELS_PER_PARTICLE)))

    if (this.#particles.length > targetCount) {
      this.#particles.length = targetCount
    }

    for (const particle of this.#particles) {
      particle.x = Math.min(Math.max(particle.x, 0), this.#width)
      particle.y = Math.min(Math.max(particle.y, 0), this.#closedHeight)
      particle.vx = 0
      particle.vy = 0
    }
  }

  #makeParticle(x: number, y: number): Particle {
    const roll = Math.random()
    let tone: Tone = "base"

    if (roll < 0.08) {
      tone = "accent"
    } else if (roll < 0.28) {
      tone = "bright"
    }

    return {
      x,
      y,
      sx: x,
      sy: y,
      tx: x,
      ty: y,
      arcX: 0,
      arcY: 0,
      delay: 0,
      vx: 0,
      vy: 0,
      angle: Math.random() * Math.PI * 2,
      speed: 0.16 + Math.random() * 0.26,
      size: 0.9 + Math.random() * 1.15,
      phase: Math.random() * Math.PI * 2,
      twinkle: 0.002 + Math.random() * 0.0035,
      tone
    }
  }

  // Samples real letter-stroke coordinates from the rendered spoiler text on an offscreen canvas,
  // falling back to word bounding boxes if pixel sampling produces no hits
  #sampleTextPoints(maxHeight: number): Point[] {
    const rootRect = this.#root.getBoundingClientRect()
    const words = this.#collectWordRects(rootRect, maxHeight)

    if (words.length === 0) {
      return []
    }

    const glyphPoints = this.#sampleGlyphPixels(words, maxHeight)

    if (glyphPoints.length >= MIN_PARTICLES) {
      return this.#pickDistributed(glyphPoints, MAX_REVEAL_PARTICLES)
    }

    const fallback: Point[] = []

    for (const word of words) {
      const dots = Math.max(2, Math.round(word.width / 7))

      for (let index = 0; index < dots; index++) {
        fallback.push({
          x: word.left + Math.random() * word.width,
          y: word.top + word.height * (0.28 + Math.random() * 0.5)
        })
      }
    }

    return this.#pickDistributed(fallback, MAX_REVEAL_PARTICLES)
  }

  #collectWordRects(rootRect: DOMRect, maxHeight: number) {
    const words: Array<{ text: string; font: string; left: number; top: number; width: number; height: number }> = []
    const walker = document.createTreeWalker(this.#content, NodeFilter.SHOW_TEXT)
    const range = document.createRange()

    let node = walker.nextNode() as Text | null

    while (node) {
      const value = node.nodeValue ?? ""
      const parent = node.parentElement

      if (parent && value.trim().length > 0) {
        const style = getComputedStyle(parent)
        const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
        const matcher = /\S+/g
        let match = matcher.exec(value)

        while (match) {
          range.setStart(node, match.index)
          range.setEnd(node, match.index + match[0].length)

          const rect = range.getBoundingClientRect()
          const top = rect.top - rootRect.top

          if (rect.width > 0 && rect.height > 0 && top < maxHeight) {
            words.push({
              text: match[0],
              font,
              left: rect.left - rootRect.left,
              top,
              width: rect.width,
              height: rect.height
            })
          }

          match = matcher.exec(value)
        }
      }

      node = walker.nextNode() as Text | null
    }

    return words
  }

  #sampleGlyphPixels(words: Array<{ text: string; font: string; left: number; top: number; width: number; height: number }>, maxHeight: number): Point[] {
    const offscreen = document.createElement("canvas")
    const canvasWidth = Math.max(1, Math.ceil(this.#width))
    const canvasHeight = Math.max(1, Math.ceil(maxHeight))

    offscreen.width = canvasWidth
    offscreen.height = canvasHeight

    const ctx = offscreen.getContext("2d")
    if (!ctx) {
      return []
    }

    ctx.fillStyle = "#fff"
    ctx.textBaseline = "middle"

    let activeFont = ""
    for (const word of words) {
      if (word.font !== activeFont) {
        ctx.font = word.font
        activeFont = word.font
      }

      ctx.fillText(word.text, word.left, word.top + word.height * 0.52)
    }

    const { data } = ctx.getImageData(0, 0, canvasWidth, canvasHeight)
    const points: Point[] = []
    const stride = 2

    for (let y = 0; y < canvasHeight; y += stride) {
      const rowOffset = y * canvasWidth * 4

      for (let x = 0; x < canvasWidth; x += stride) {
        if (data[rowOffset + x * 4 + 3] > 72) {
          points.push({
            x: x + (Math.random() - 0.5) * 1.2,
            y: y + (Math.random() - 0.5) * 1.2
          })
        }
      }
    }

    return points
  }

  #pickDistributed(points: Point[], limit: number): Point[] {
    if (points.length <= limit) {
      return points
    }

    const step = points.length / limit
    const picked: Point[] = []

    for (let index = 0; index < limit; index++) {
      const offset = Math.floor(index * step + Math.random() * step)
      picked.push(points[Math.min(offset, points.length - 1)])
    }

    return picked
  }

  #prepareFormingParticles(targets: Point[], summaryHeight: number) {
    const desired = Math.max(targets.length, this.#particles.length)

    while (this.#particles.length < desired) {
      this.#particles.push(this.#makeParticle(
        Math.random() * this.#width,
        Math.random() * this.#closedHeight
      ))
    }

    if (this.#particles.length > desired) {
      this.#particles.length = desired
    }

    // Sort both sources and targets roughly left-to-right so particles stream down cleanly
    // into nearby columns instead of criss-crossing the full width
    const sortedTargets = [ ...targets ].sort((a, b) => a.x - b.x)
    const sortedParticles = [ ...this.#particles ].sort((a, b) => a.x - b.x)
    const spanY = Math.max(1, this.#height - summaryHeight)

    for (let index = 0; index < sortedParticles.length; index++) {
      const particle = sortedParticles[index]
      const target = sortedTargets[index % Math.max(1, sortedTargets.length)]

      particle.sx = particle.x
      particle.sy = particle.y
      particle.tx = target ? target.x : particle.x
      particle.ty = target ? target.y : summaryHeight + Math.random() * spanY
      particle.arcX = (Math.random() - 0.5) * 34
      particle.arcY = (Math.random() - 0.5) * 18
      // Slight top-to-bottom stagger so upper lines form just ahead of lower ones
      const verticalProgress = Math.min(1, Math.max(0, (particle.ty - summaryHeight) / spanY))
      particle.delay = verticalProgress * 0.16 + Math.random() * 0.08
    }
  }

  #prepareDispersingParticles(sources: Point[], summaryHeight: number) {
    const count = Math.min(MAX_IDLE_PARTICLES, Math.max(MIN_PARTICLES, sources.length))
    const picked = this.#pickDistributed(sources, count)

    this.#particles = Array.from({ length: count }, (_, index) => {
      const source = picked[index % Math.max(1, picked.length)]
      const sx = source ? source.x : Math.random() * this.#width
      const sy = source ? source.y : summaryHeight + Math.random() * Math.max(1, this.#height - summaryHeight)
      const particle = this.#makeParticle(sx, sy)

      particle.sx = sx
      particle.sy = sy
      particle.tx = Math.min(Math.max(sx + (Math.random() - 0.5) * 90, 2), this.#width - 2)
      particle.ty = Math.random() * summaryHeight
      particle.arcX = (Math.random() - 0.5) * 28
      particle.arcY = -(10 + Math.random() * 18)
      particle.delay = Math.random() * 0.12

      return particle
    })
  }

  #redirectParticlesToBar(summaryHeight: number) {
    if (this.#particles.length > MAX_IDLE_PARTICLES) {
      this.#particles.length = MAX_IDLE_PARTICLES
    }

    for (const particle of this.#particles) {
      particle.sx = particle.x
      particle.sy = particle.y
      particle.tx = Math.min(Math.max(particle.x + (Math.random() - 0.5) * 60, 2), this.#width - 2)
      particle.ty = Math.random() * summaryHeight
      particle.arcX = (Math.random() - 0.5) * 20
      particle.arcY = -(6 + Math.random() * 14)
      particle.delay = Math.random() * 0.08
    }
  }

  #updateLoop() {
    const shouldRun = this.#visible && !REDUCED_MOTION.matches && this.#mode !== "open"

    if (shouldRun) {
      this.#start()
    } else {
      this.#stop()
      if (this.#mode === "idle") {
        this.#drawIdle(performance.now())
      }
    }
  }

  #start() {
    if (this.#running || REDUCED_MOTION.matches) {
      return
    }

    const step = (now: number) => {
      if (this.#mode === "idle") {
        this.#advanceIdle()
        this.#drawIdle(now)
      } else if (this.#mode === "forming") {
        const done = this.#drawForming(now)

        if (done) {
          this.#finishOpening()
          return
        }
      } else if (this.#mode === "dispersing") {
        this.#drawDispersing(now)
      } else {
        this.#frameId = 0
        return
      }

      this.#frameId = requestAnimationFrame(step)
    }

    this.#frameId = requestAnimationFrame(step)
  }

  #stop() {
    if (this.#frameId) {
      cancelAnimationFrame(this.#frameId)
      this.#frameId = 0
    }
  }

  #advanceIdle() {
    for (const particle of this.#particles) {
      particle.angle += (Math.random() - 0.5) * 0.28

      const dx = particle.x - this.#pointerX
      const dy = particle.y - this.#pointerY
      const distSq = dx * dx + dy * dy

      if (distSq < CURSOR_RADIUS * CURSOR_RADIUS && distSq > 0.01) {
        const dist = Math.sqrt(distSq)
        const force = (1 - dist / CURSOR_RADIUS) * 0.78
        particle.vx += (dx / dist) * force
        particle.vy += (dy / dist) * force
      }

      particle.vx *= 0.92
      particle.vy *= 0.92

      particle.x += Math.cos(particle.angle) * particle.speed + particle.vx
      particle.y += Math.sin(particle.angle) * particle.speed + particle.vy

      if (particle.x < 0) particle.x += this.#width
      if (particle.x > this.#width) particle.x -= this.#width
      if (particle.y < 0) particle.y += this.#closedHeight
      if (particle.y > this.#closedHeight) particle.y -= this.#closedHeight
    }
  }

  #drawIdle(now: number) {
    const context = this.#context
    if (!context || this.#width === 0 || this.#height === 0) {
      return
    }

    context.clearRect(0, 0, this.#width, this.#height)

    const palette = this.#palette()

    for (const particle of this.#particles) {
      const shimmer = 0.5 + 0.5 * Math.sin(now * particle.twinkle + particle.phase)
      const labelFade = this.#labelClearance(particle.x, particle.y)
      const baseAlpha = particle.tone === "base"
        ? palette.baseMin + shimmer * palette.baseRange
        : palette.brightMin + shimmer * palette.brightRange
      const alpha = baseAlpha * labelFade

      if (alpha <= 0.02) {
        continue
      }

      context.fillStyle = `rgba(${palette[particle.tone]}, ${alpha.toFixed(3)})`
      context.fillRect(particle.x, particle.y, particle.size, particle.size)
    }
  }

  #drawForming(now: number) {
    const context = this.#context
    if (!context) {
      return true
    }

    const elapsed = now - this.#transitionStart
    const globalProgress = Math.min(1, elapsed / REVEAL_DURATION)
    const palette = this.#palette()

    context.clearRect(0, 0, this.#width, this.#height)

    // Dots arrive at their letter strokes around 0.70, hold briefly as recognizable dotted
    // text while the real letters fade in underneath, then dissolve smoothly into the ink
    const dissolve = globalProgress <= 0.68 ? 1 : 1 - (globalProgress - 0.68) / 0.32

    for (const particle of this.#particles) {
      const travelWindow = 0.72 - particle.delay
      const rawT = Math.min(1, Math.max(0, (globalProgress - particle.delay) / Math.max(0.2, travelWindow)))
      const eased = 1 - Math.pow(1 - rawT, 3)
      const arc = Math.sin(rawT * Math.PI)

      particle.x = particle.sx + (particle.tx - particle.sx) * eased + particle.arcX * arc
      particle.y = particle.sy + (particle.ty - particle.sy) * eased + particle.arcY * arc

      // Blend from shimmering static size down toward crisp ink-dot size as it lands on a letter
      const size = particle.size * (1 - 0.15 * eased)
      const inkWeight = eased > 0.65 ? (eased - 0.65) / 0.35 : 0
      const rgb = inkWeight > 0.5 ? palette.ink : palette[particle.tone]
      const alpha = (0.35 + 0.5 * eased) * dissolve

      if (alpha <= 0.02) {
        continue
      }

      context.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`
      context.fillRect(particle.x, particle.y, size, size)
    }

    return globalProgress >= 1
  }

  #drawDispersing(now: number) {
    const context = this.#context
    if (!context) {
      return
    }

    const elapsed = now - this.#transitionStart
    const globalProgress = Math.min(1, elapsed / CLOSE_DURATION)
    const palette = this.#palette()

    context.clearRect(0, 0, this.#width, this.#height)

    for (const particle of this.#particles) {
      const rawT = Math.min(1, Math.max(0, (globalProgress - particle.delay) / Math.max(0.2, 1 - particle.delay)))
      const eased = 1 - Math.pow(1 - rawT, 2.5)
      const arc = Math.sin(rawT * Math.PI)

      particle.x = particle.sx + (particle.tx - particle.sx) * eased + particle.arcX * arc
      particle.y = particle.sy + (particle.ty - particle.sy) * eased + particle.arcY * arc

      const labelFade = rawT > 0.5 ? 1 - (1 - this.#labelClearance(particle.x, particle.y)) * ((rawT - 0.5) / 0.5) : 1
      const alpha = (0.25 + 0.45 * Math.sin(Math.min(1, rawT * 1.15) * Math.PI * 0.5)) * labelFade

      if (alpha <= 0.02) {
        continue
      }

      context.fillStyle = `rgba(${palette[particle.tone]}, ${alpha.toFixed(3)})`
      context.fillRect(particle.x, particle.y, particle.size, particle.size)
    }
  }

  // Softly parts particles around the label pill so the description stays razor-sharp
  #labelClearance(x: number, y: number) {
    const rect = this.#labelRect
    const dx = Math.max(rect.left - x, 0, x - rect.right)
    const dy = Math.max(rect.top - y, 0, y - rect.bottom)
    const dist = Math.hypot(dx, dy)

    if (dist >= LABEL_FEATHER) {
      return 1
    } else {
      return 0.1 + 0.9 * (dist / LABEL_FEATHER)
    }
  }

  #palette() {
    if (this.#isDarkMode()) {
      return {
        base: "212, 214, 226",
        bright: "248, 246, 236",
        accent: "238, 198, 90",
        ink: "236, 236, 240",
        baseMin: 0.14,
        baseRange: 0.34,
        brightMin: 0.34,
        brightRange: 0.54
      }
    } else {
      return {
        base: "76, 78, 94",
        bright: "30, 32, 46",
        accent: "88, 76, 206",
        ink: "28, 28, 34",
        baseMin: 0.14,
        baseRange: 0.3,
        brightMin: 0.3,
        brightRange: 0.48
      }
    }
  }

  #isDarkMode() {
    const classes = document.documentElement.classList

    if (classes.contains("color-scheme--dark")) {
      return true
    } else if (classes.contains("color-scheme--light")) {
      return false
    } else {
      return DARK_SCHEME.matches
    }
  }

  #redrawIfIdle = () => {
    if (!this.#running && this.#mode === "idle") {
      this.#drawIdle(performance.now())
    }
  }
}

for (const spoiler of document.querySelectorAll<HTMLElement>("[data-spoiler]")) {
  new SpoilerInk(spoiler)
}
