const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)")
const DARK_SCHEME = window.matchMedia("(prefers-color-scheme: dark)")

const STATIC_TIME = 4.2
const PIXEL = 3
const CHRONO_BEATS_PER_SECOND = 8

type RGB = readonly [ number, number, number ]
type VignetteKind = "books" | "games" | "video" | "things"

interface Palette {
  ink: RGB
  muted: RGB
  faint: RGB
  accent: RGB
  red: RGB
  dark: boolean
}

const LIGHT_PALETTE: Palette = {
  ink: [ 28, 28, 34 ],
  muted: [ 96, 96, 108 ],
  faint: [ 170, 170, 182 ],
  accent: [ 79, 70, 229 ],
  red: [ 220, 38, 38 ],
  dark: false
}

const DARK_PALETTE: Palette = {
  ink: [ 232, 232, 236 ],
  muted: [ 142, 142, 152 ],
  faint: [ 68, 68, 78 ],
  accent: [ 234, 179, 8 ],
  red: [ 239, 68, 68 ],
  dark: true
}

const BAYER_4X4 = [
  [ 0, 8, 2, 10 ],
  [ 12, 4, 14, 6 ],
  [ 3, 11, 1, 9 ],
  [ 15, 7, 13, 5 ]
]

class VignetteCanvas {
  #root: HTMLElement
  #canvas: HTMLCanvasElement
  #context: CanvasRenderingContext2D | null
  #kind: VignetteKind

  #width = 0
  #height = 0
  #frameId = 0
  #visible = false
  #startTime = 0
  #pointerX = -1
  #pointerY = -1
  #pointerActive = false
  #pulse = 0

  #resizeObserver: ResizeObserver
  #intersectionObserver: IntersectionObserver
  #schemeObserver: MutationObserver

  constructor(root: HTMLElement) {
    this.#root = root
    this.#canvas = root.querySelector(".vignette__canvas")!
    this.#context = this.#canvas.getContext("2d")
    this.#kind = (root.dataset.vignette as VignetteKind) ?? "books"

    this.#root.addEventListener("pointermove", this.#trackPointer)
    this.#root.addEventListener("pointerleave", this.#clearPointer)
    this.#root.addEventListener("click", this.#triggerPulse)

    this.#resizeObserver = new ResizeObserver(() => this.#resize())
    this.#resizeObserver.observe(this.#root)

    this.#intersectionObserver = new IntersectionObserver(entries => {
      this.#visible = entries.some(entry => entry.isIntersecting)
      this.#updateLoop()
    })
    this.#intersectionObserver.observe(this.#root)

    this.#schemeObserver = new MutationObserver(this.#redrawStatic)
    this.#schemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: [ "class" ] })
    DARK_SCHEME.addEventListener("change", this.#redrawStatic)
    REDUCED_MOTION.addEventListener("change", () => this.#updateLoop())

    this.#resize()
  }

  get #running() {
    return this.#frameId !== 0
  }

  #resize() {
    const rect = this.#root.getBoundingClientRect()
    const width = Math.max(1, Math.round(rect.width))
    const height = Math.max(1, Math.round(rect.height))

    if (width === this.#width && height === this.#height) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.#width = width
    this.#height = height
    this.#canvas.width = Math.round(width * dpr)
    this.#canvas.height = Math.round(height * dpr)
    this.#context?.setTransform(dpr, 0, 0, dpr, 0, 0)

    this.#draw(REDUCED_MOTION.matches ? STATIC_TIME : this.#elapsed(performance.now()))
  }

  #trackPointer = (event: PointerEvent) => {
    const rect = this.#root.getBoundingClientRect()
    this.#pointerX = event.clientX - rect.left
    this.#pointerY = event.clientY - rect.top
    this.#pointerActive = true
  }

  #clearPointer = () => {
    this.#pointerActive = false
  }

  #triggerPulse = () => {
    this.#pulse = 1
  }

  #redrawStatic = () => {
    if (!this.#running) {
      this.#draw(REDUCED_MOTION.matches ? STATIC_TIME : this.#elapsed(performance.now()))
    }
  }

  #updateLoop() {
    if (this.#visible && !REDUCED_MOTION.matches) {
      if (!this.#running) {
        if (this.#startTime === 0) {
          this.#startTime = performance.now()
        }
        this.#frameId = requestAnimationFrame(this.#tick)
      }
    } else {
      if (this.#running) {
        cancelAnimationFrame(this.#frameId)
        this.#frameId = 0
      }

      if (this.#width > 0 && this.#height > 0) {
        this.#draw(STATIC_TIME)
      }
    }
  }

  #elapsed(now: number) {
    if (this.#startTime === 0) return STATIC_TIME
    return (now - this.#startTime) / 1000
  }

  #tick = (now: number) => {
    this.#frameId = 0

    if (!this.#visible || REDUCED_MOTION.matches) return

    if (this.#pulse > 0) {
      this.#pulse = Math.max(0, this.#pulse - 0.035)
    }

    this.#draw(this.#elapsed(now))
    this.#frameId = requestAnimationFrame(this.#tick)
  }

  #draw(time: number) {
    const context = this.#context
    if (!context || this.#width === 0 || this.#height === 0) return

    const palette = currentPalette()
    context.clearRect(0, 0, this.#width, this.#height)

    if (this.#kind === "books") {
      this.#drawBooks(context, palette, time)
    } else if (this.#kind === "games") {
      this.#drawGames(context, palette, time)
    } else if (this.#kind === "video") {
      this.#drawVideo(context, palette, time)
    } else if (this.#kind === "things") {
      this.#drawThings(context, palette, time)
    }

    this.#drawEdgeFade(context)
  }

  #drawBooks(context: CanvasRenderingContext2D, palette: Palette, time: number) {
    const cols = Math.ceil(this.#width / PIXEL)
    const rows = Math.ceil(this.#height / PIXEL)
    const cx = cols * 0.5
    const bookHalfW = Math.min(cols * 0.28, 54)
    const archHalfW = Math.min(cols * 0.34, 66)

    // Monumental open book filling the lower 65% of the frame, flanked by tall library bookshelves
    const spineTop = rows * 0.46
    const spineBottom = rows * 0.92

    // Steady warm overhead library reading lamp (softly shifts on hover, no floating orb)
    const lampCol = this.#pointerActive
      ? clamp(this.#pointerX / PIXEL, cx - archHalfW * 0.65, cx + archHalfW * 0.65)
      : cx

    // Smooth, continuous full-height page turn (exact match to resting pages at 0° and 180° — no pop!)
    const turnCycle = (time % 4.8) / 4.8
    const turnRaw = clamp((turnCycle - 0.14) / 0.72, 0, 1)
    const turnAngle = Math.PI * easeInOutCubic(turnRaw)
    const turnCos = Math.cos(turnAngle)
    const turnSin = Math.sin(turnAngle)
    const turnVis = Math.pow(turnSin, 0.65)
    const leafSpan = bookHalfW
    const tipCol = cx + turnCos * leafSpan

    const restingCurve = (u: number) => {
      // Classic open-book double arch: dips into center spine, rises to crest, tapers to outer edge
      const swell = Math.sin(Math.pow(u, 0.75) * Math.PI) * (rows * 0.13)
      const spineDrop = Math.exp(-Math.pow(u * 6.5, 2)) * (rows * 0.06)
      return {
        top: spineTop - swell + spineDrop,
        bottom: spineBottom - swell * 0.72 + spineDrop * 0.5
      }
    }

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const bayer = BAYER_4X4[row & 3][col & 3] / 16
        const dxCenter = col - cx
        const absDx = Math.abs(dxCenter)

        // Warm overhead reading-lamp cone focused on the open book
        const coneWidth = 14 + (row + 6) * 0.92
        const radialLight = clamp(1 - Math.abs(col - lampCol) / coneWidth, 0, 1)
        const verticalLight = clamp(1.05 - row / (rows * 1.3), 0.35, 1)
        const lampGlow = radialLight * radialLight * verticalLight

        // 1. Turning page sheet (smoothly lifts from right resting page & settles seamlessly onto left)
        if (turnSin > 0.002) {
          const minC = Math.min(cx, tipCol)
          const maxC = Math.max(cx, tipCol)
          if (col >= minC - 0.5 && col <= maxC + 0.5) {
            const span = Math.abs(tipCol - cx)
            const frac = span > 0.8 ? clamp(Math.abs(col - cx) / span, 0, 1) : 0
            const rest = restingCurve(frac)

            // Smooth 3D perspective lift: spine stays pinned, fore-edge peels up smoothly from 0
            const curl = Math.sin(frac * Math.PI * 0.78) * 0.65 + frac * 0.45
            const lift = turnSin * (rows * 0.32) * curl
            const leafTop = rest.top - lift
            const leafBottom = Math.min(rows - 1, rest.bottom - lift * 0.78)

            if (row >= leafTop && row <= leafBottom) {
              const relRow = row - leafTop
              const isForeEdge = Math.abs(col - tipCol) < 1.15
              const isTopEdge = relRow < 1.2
              const isSpineShadow = Math.exp(-Math.pow(frac * 8, 2)) * 0.38

              // Match resting page text pattern (101 = right page, 211 = left page) so text lifts seamlessly
              const pageSeed = turnCos >= 0 ? 101 : 211
              const lineIdx = Math.floor(relRow / 2.6)
              const lineHash = hashInt(lineIdx * 73 + pageSeed)
              const isParagraphGap = lineIdx === 3
              const lineMaxU = 0.68 + lineHash * 0.18
              const onTextLine = !isParagraphGap
                && frac > 0.12 && frac < lineMaxU
                && relRow > 2.6 && row < leafBottom - 2.2
                && (relRow % 2.6) < 0.95

              // Smoothly blend between resting page light (at turnVis=0) and lifted sheet shading (at turnVis=1)
              const restLight = 0.64 + Math.sin(frac * Math.PI) * 0.16 - isSpineShadow
              const liftedLight = turnCos > 0
                ? 0.72 + Math.sin(frac * Math.PI) * 0.14 - isSpineShadow * 0.6
                : 0.48 + frac * 0.18 - isSpineShadow * 0.6
              const faceLight = restLight + (liftedLight - restLight) * turnVis

              const rimStrength = (isForeEdge ? turnVis : 0) + (isTopEdge ? 0.55 + turnVis * 0.45 : 0)
              const density = rimStrength > 0.35
                ? 0.76 + clamp(rimStrength, 0, 1) * 0.2
                : onTextLine
                  ? clamp(faceLight - 0.36, 0.08, 0.52)
                  : clamp(faceLight, 0.14, 0.84)

              if (density + lampGlow * 0.12 > bayer) {
                const rimLit = (isForeEdge && turnVis > 0.18 && turnVis > bayer * 0.65)
                  || (isTopEdge && (lampGlow > 0.22 || turnVis > 0.25))
                const bodyLit = !onTextLine && lampGlow > 0.22 && lampGlow > bayer * 0.9
                  && (turnCos > -0.15 || turnVis < 0.35)
                const useAccent = rimLit || bodyLit
                const alpha = rimLit
                  ? 0.56 + clamp(Math.max(turnVis, lampGlow), 0, 1) * 0.4
                  : bodyLit
                    ? 0.44 + lampGlow * 0.48
                    : 0.56 + turnVis * 0.1
                context.fillStyle = rgba(useAccent ? palette.accent : palette.ink, alpha)
                context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
              }
              continue
            }
          }
        }

        // 2. Monumental open hardcover book resting in the center foreground
        if (absDx <= bookHalfW + 3) {
          const u = clamp(absDx / bookHalfW, 0, 1)
          const rest = restingCurve(u)
          const inCover = absDx > bookHalfW || row >= rest.bottom + 2.8
          const inPageEdges = !inCover && row > rest.bottom
          const inOpenPage = !inCover && row >= rest.top && row <= rest.bottom

          if (inOpenPage) {
            const relRow = row - rest.top
            const isTopRim = relRow < 1.2
            const isSpineShadow = Math.exp(-Math.pow(u * 8, 2)) * 0.38

            // Curved printed text lines across both open pages
            const pageSeed = dxCenter >= 0 ? 101 : 211
            const lineIdx = Math.floor(relRow / 2.6)
            const lineHash = hashInt(lineIdx * 73 + pageSeed)
            const isParagraphGap = lineIdx === 3
            const lineMaxU = 0.68 + lineHash * 0.18
            const onTextLine = !isParagraphGap
              && u > 0.12 && u < lineMaxU
              && relRow > 2.6 && row < rest.bottom - 2.2
              && (relRow % 2.6) < 0.95

            // Dynamic shadow cast by the turning page onto the resting half beneath it
            const sameHalf = (turnCos >= 0 && dxCenter >= 0) || (turnCos < 0 && dxCenter < 0)
            const underSpan = Math.abs(tipCol - cx) + 3
            const leafShadow = turnRaw > 0.03 && turnRaw < 0.97 && sameHalf && absDx <= underSpan
              ? 0.28 * turnSin * (1 - absDx / Math.max(1, underSpan))
              : 0

            const pageCurveLight = 0.64 + Math.sin(u * Math.PI) * 0.16 - isSpineShadow - leafShadow
            const density = isTopRim
              ? 0.88
              : onTextLine
                ? clamp(pageCurveLight - 0.36, 0.08, 0.5)
                : clamp(pageCurveLight, 0.14, 0.84)

            if (density + lampGlow * 0.12 > bayer) {
              const lit = !onTextLine && lampGlow > 0.22 && (isTopRim || lampGlow > bayer * 0.92) && leafShadow < 0.12
              context.fillStyle = rgba(lit ? palette.accent : palette.ink, lit ? 0.44 + lampGlow * 0.48 : 0.56)
              context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
            }
            continue
          }

          if (inPageEdges) {
            // Layered fan of stacked paper sheets underneath the open pages
            const stripe = Math.floor(row) % 2 === 0 ? 0.62 : 0.28
            if (stripe > bayer) {
              context.fillStyle = rgba(palette.ink, 0.54)
              context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
            }
            continue
          }

          if (inCover && row >= rest.top + 1.5) {
            // Dark hardcover boards framing the bottom and outer corners
            if (0.84 > bayer) {
              context.fillStyle = rgba(palette.ink, 0.68)
              context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
            }
            continue
          }
        }

        // 3. Floor-to-ceiling library bookshelves flanking the arched alcove behind the book
        const archCurve = Math.sqrt(Math.max(0, 1 - Math.pow(absDx / archHalfW, 2))) * (rows * 0.74)
        const insideArch = absDx < archHalfW && row > rows * 0.78 - archCurve

        if (!insideArch) {
          const shelfRow = row % 11
          const shelfIndex = Math.floor(row / 11)
          const bookSlot = Math.floor(col / 3)
          const bookHash = hashInt(bookSlot * 911 + shelfIndex * 3571)
          const bookTop = 2 + Math.floor(bookHash * 4)

          let density = 0
          if (shelfRow === 10) {
            density = 0.52
          } else if (col % 19 === 0) {
            density = 0.44
          } else if (shelfRow >= bookTop && col % 3 !== 2) {
            density = 0.14 + bookHash * 0.2
          }

          if (density + lampGlow * 0.08 > bayer) {
            const lit = lampGlow > 0.3 && lampGlow > bayer * 1.1
            context.fillStyle = rgba(lit ? palette.accent : palette.muted, lit ? 0.3 + lampGlow * 0.36 : 0.28)
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
          }
          continue
        }

        // 4. Warm overhead lamplight pool & gentle drifting dust motes inside the arch
        const moteScroll = Math.floor(row + time * 1.1)
        const moteHash = hashInt(col * 17389 + moteScroll * 29989)
        if (moteHash > 0.993 && lampGlow > 0.18) {
          context.fillStyle = rgba(palette.accent, 0.32 + lampGlow * 0.55)
          context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 1, PIXEL - 1)
          continue
        }

        if (lampGlow * 0.24 > bayer) {
          context.fillStyle = rgba(palette.accent, 0.08 + lampGlow * 0.24)
          context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
        }
      }
    }
  }

  #drawGames(context: CanvasRenderingContext2D, palette: Palette, time: number) {
    const cols = Math.ceil(this.#width / PIXEL)
    const rows = Math.ceil(this.#height / PIXEL)

    // Wandering lantern / adventurer spark along midground ridge
    const autoCol = cols * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(time * 0.38)))
    const lanternCol = this.#pointerActive ? this.#pointerX / PIXEL : autoCol
    const lanternWaveY = rows * 0.62 + Math.sin(lanternCol * 0.08 + time * 1.1) * 2.2 - 3
    const lanternRow = clamp(lanternWaveY, rows * 0.24, rows * 0.72)

    const moonCol = Math.round(cols * 0.8)
    const moonRow = Math.round(rows * 0.22)

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const bayer = BAYER_4X4[row & 3][col & 3] / 16
        const worldBack = col + time * 2.4
        const worldMid = col + time * 6.5
        const worldFore = col + time * 12

        // Stepped tower / mountain skyline (nod to Obra Dinn & Chants of Sennaar)
        const towerCell = Math.floor(worldBack / 18)
        const towerHash = hashInt(towerCell)
        const towerBase = rows * 0.46 + Math.sin(worldBack * 0.045) * 3.5
        const isTower = towerHash > 0.68 && (Math.floor(worldBack) % 18) >= 5 && (Math.floor(worldBack) % 18) <= 12
        const skylineY = isTower ? towerBase - 5 - Math.floor((towerHash - 0.68) * 18) : towerBase

        // Midground rolling wave
        const midY = rows * 0.63 + Math.sin(worldMid * 0.09) * 2.6 + Math.cos(worldMid * 0.035) * 1.8

        // Foreground ridge
        const foreY = rows * 0.79 + Math.sin(worldFore * 0.075 + 1.4) * 2.2

        let density = 0
        let layer = 0

        if (row >= foreY) {
          density = 0.72 + ((row - foreY) / Math.max(1, rows - foreY)) * 0.22
          layer = 3
        } else if (row >= midY) {
          density = 0.38 + ((row - midY) / Math.max(1, foreY - midY)) * 0.24
          layer = 2
        } else if (row >= skylineY) {
          density = isTower ? 0.26 : 0.16
          layer = 1
        } else {
          // Sparse twinkling sky stars + tiny moon
          const moonDist = Math.hypot(col - moonCol, row - moonRow)
          const moonCut = Math.hypot(col - (moonCol + 1.8), row - (moonRow - 0.8))

          if (moonDist <= 3.6 && moonCut > 2.8) {
            context.fillStyle = rgba(palette.ink, 0.55)
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
            continue
          }

          const star = hashInt(col * 374761 + row * 668265)
          if (star > 0.992) {
            const twinkle = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(time * 2.2 + star * 90))
            context.fillStyle = rgba(palette.muted, twinkle)
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 1, PIXEL - 1)
          }
          continue
        }

        const distToLantern = Math.hypot(col - lanternCol, row - lanternRow)
        const lanternGlow = clamp(1 - distToLantern / 13, 0, 1)

        if (density + lanternGlow * 0.18 > bayer) {
          const isAccentLit = lanternGlow > 0.22 && (lanternGlow > bayer * 0.95)
          const color = isAccentLit ? palette.accent : (layer === 3 ? palette.ink : palette.muted)
          const alpha = isAccentLit ? 0.45 + lanternGlow * 0.5 : (layer === 3 ? 0.52 : layer === 2 ? 0.42 : 0.28)

          context.fillStyle = rgba(color, alpha)
          context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
        }
      }
    }

    // Crisp 2x2 pixel lantern core
    const lx = Math.round(lanternCol) * PIXEL
    const ly = Math.round(lanternRow) * PIXEL
    context.fillStyle = rgba(palette.accent, 0.95)
    context.fillRect(lx - PIXEL * 0.5, ly - PIXEL * 0.5, PIXEL * 1.6, PIXEL * 1.6)
  }

  #drawVideo(context: CanvasRenderingContext2D, palette: Palette, time: number) {
    // Classic dark cinema auditorium: high rear projection booth window on the left,
    // diagonal volumetric projector beam full of drifting motes, glowing movie screen on
    // the right, and raked rows of silhouetted cinema seats below
    const cols = Math.ceil(this.#width / PIXEL)
    const rows = Math.ceil(this.#height / PIXEL)

    const boothWall = Math.round(Math.max(8, cols * 0.06))
    const apertureRow = Math.round(rows * 0.22)
    const screenCol = Math.round(cols * 0.91)
    const screenTop = Math.round(rows * 0.1)
    const screenBottom = Math.round(rows * 0.84)
    const screenMid = (screenTop + screenBottom) * 0.5

    // Organic cinema 24fps projector luminance variation (subtle, never harsh)
    const scenePulse = 0.86 + 0.14 * Math.sin(time * 1.35) * Math.cos(time * 0.55)
    const flicker = scenePulse * (0.95 + 0.05 * Math.sin(time * 17.3) * Math.cos(time * 9.7))
    const targetShift = this.#pointerActive
      ? clamp((this.#pointerY / PIXEL - screenMid) * 0.28, -4, 4)
      : 0

    // Three raked rows of cinema seats sloping gently down from rear-left toward the screen
    const seatRows = [
      { baseOffset: 0.72, slope: 0.12, spacing: 10, seatW: 5.8, seatH: 6.5, shade: 0.32, phase: 3 },
      { baseOffset: 0.8, slope: 0.09, spacing: 12, seatW: 6.8, seatH: 7.5, shade: 0.5, phase: 7 },
      { baseOffset: 0.9, slope: 0.05, spacing: 14, seatW: 8.2, seatH: 8.5, shade: 0.76, phase: 1 }
    ]

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const bayer = BAYER_4X4[row & 3][col & 3] / 16

        // Left rear projection booth wall + glowing projection window slit
        if (col <= boothWall) {
          const inWindow = col >= boothWall - 2 && Math.abs(row - apertureRow) <= 1.8
          if (inWindow) {
            context.fillStyle = rgba(palette.accent, 0.96 * flicker)
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
          } else if (0.55 > bayer) {
            context.fillStyle = rgba(palette.ink, 0.45)
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
          }
          continue
        }

        // Right-side glowing theater screen with softly shifting film frames + curtain edges
        if (col >= screenCol) {
          const onScreen = col <= screenCol + 2 && row >= screenTop && row <= screenBottom
          const onCurtain = col > screenCol + 2
          if (onScreen) {
            const frameBand = 0.55 + 0.4 * Math.sin(row * 0.24 - time * 1.4) * Math.cos(row * 0.11 + time * 0.7)
            const intensity = clamp(frameBand * flicker, 0.25, 1)
            if (intensity > bayer * 0.75) {
              context.fillStyle = rgba(palette.accent, 0.45 + intensity * 0.52)
              context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
            }
          } else if (onCurtain) {
            // Subtle vertical cinema curtain pleats behind the screen
            const pleat = 0.3 + 0.24 * Math.sin(col * 1.4)
            if (pleat > bayer) {
              context.fillStyle = rgba(palette.muted, 0.36)
              context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
            }
          }
          continue
        }

        // Compute diagonal volumetric projector beam from booth window to theater screen
        const progress = clamp((col - boothWall) / Math.max(1, screenCol - boothWall), 0, 1)
        const beamTop = apertureRow - 1.6 + progress * (screenTop + targetShift - (apertureRow - 1.6))
        const beamBottom = apertureRow + 1.8 + progress * (screenBottom + targetShift - (apertureRow + 1.8))
        const beamSpan = Math.max(1, beamBottom - beamTop)

        let beam = 0
        if (row >= beamTop && row <= beamBottom) {
          const vNorm = (row - beamTop) / beamSpan
          const edgeSoft = Math.sin(vNorm * Math.PI)
          const falloff = 1 - progress * 0.46
          // Subtle internal projector light rays (like real film frames streaking through theater air!)
          const ray = 0.76 + 0.24 * Math.sin(vNorm * 14 + time * 1.6) * Math.cos(vNorm * 7 - time * 0.9)
          beam = Math.pow(edgeSoft, 0.75) * falloff * ray * flicker
        }

        // Screen glow bouncing back across the front half of the auditorium
        const screenBounce = clamp(1 - (screenCol - col) / (cols * 0.42), 0, 1) * 0.32 * flicker

        // Check foreground-to-background raked cinema seat silhouettes
        let drewSeat = false
        for (let r = seatRows.length - 1; r >= 0; r--) {
          const sr = seatRows[r]
          const floorY = rows * (sr.baseOffset + progress * sr.slope)
          const seatTop = floorY - sr.seatH

          if (row >= seatTop) {
            const seatIdx = Math.floor((col + sr.phase) / sr.spacing)
            const localX = ((col + sr.phase) % sr.spacing) - sr.spacing * 0.5
            const halfW = sr.seatW * 0.5

            // Rounded cinema seat backrest profile + occasional viewer head silhouette
            const inBackrest = Math.abs(localX) <= halfW
            const shoulderArch = inBackrest
              ? Math.sqrt(Math.max(0, 1 - Math.pow(localX / (halfW + 0.4), 2))) * 2.2
              : 0
            const seatSurface = seatTop + 2.2 - shoulderArch

            const viewerHash = hashInt(seatIdx * 313 + r * 997)
            const hasViewer = viewerHash > 0.58 && col > boothWall + 6 && col < screenCol - 8
            const headDist = hasViewer
              ? Math.hypot(localX * 1.15, row - (seatTop - 0.6))
              : 99
            const inViewerHead = headDist <= 2.2

            const inFloor = row >= floorY - 1.5
            const inSeat = (inBackrest && row >= seatSurface) || inViewerHead || inFloor

            if (inSeat) {
              const onRim = (inBackrest && row < seatSurface + 1.3) || (inViewerHead && row < seatTop - 1.1)
              const rimGlow = onRim ? clamp(beam * 0.9 + screenBounce * 1.35, 0, 1) : 0

              if (rimGlow > 0.2 && rimGlow > bayer * 0.85) {
                context.fillStyle = rgba(palette.accent, 0.42 + rimGlow * 0.54)
                context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
              } else if (sr.shade > bayer) {
                context.fillStyle = rgba(r === 2 ? palette.ink : palette.muted, r === 2 ? 0.55 : r === 1 ? 0.4 : 0.28)
                context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
              }
              drewSeat = true
              break
            }
          }
        }
        if (drewSeat) continue

        // Volumetric cinema projector beam + floating illuminated dust motes
        if (beam > 0.03) {
          const moteX = Math.floor(col - time * 1.8)
          const moteY = Math.floor(row + Math.sin(col * 0.09 + time * 0.7) * 1.1)
          const mote = hashInt(moteX * 19381 + moteY * 41893)

          if (mote > 0.988 && beam > 0.16) {
            context.fillStyle = rgba(palette.accent, clamp(0.5 + beam * 0.6, 0, 0.96))
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
            continue
          }

          if (beam * 0.62 > bayer) {
            const useAccent = beam * 1.25 > bayer * 0.82
            context.fillStyle = rgba(useAccent ? palette.accent : palette.muted, clamp(0.16 + beam * 0.58, 0, 0.84))
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
          }
          continue
        }

        // Faint cinema ceiling ribs / ambient theater darkness
        if (row <= 2 && col % 14 === 0 && 0.35 > bayer) {
          context.fillStyle = rgba(palette.faint, 0.32)
          context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
        }
      }
    }
  }

  #drawThings(context: CanvasRenderingContext2D, palette: Palette, time: number) {
    // Abstract macro study of precision craft: cropped concentric optical/horological rings
    // rising from below, subtle vernier ticks, and a sweeping mechanical golden caustic glint
    const cols = Math.ceil(this.#width / PIXEL)
    const rows = Math.ceil(this.#height / PIXEL)
    const cx = cols * 0.5

    // Two large cropped precision rings rising gently from below the frame (macro abstraction, never clipart!)
    const ringLeft = { col: cx - Math.min(cols * 0.2, 34), row: rows * 1.18, r: rows * 0.98 }
    const ringRight = { col: cx + Math.min(cols * 0.16, 28), row: rows * 1.06, r: rows * 0.82 }

    // High-beat mechanical 8-tick/second sweep angle + slow rotating optical ring phase
    const steppedSec = Math.floor(time * CHRONO_BEATS_PER_SECOND) / CHRONO_BEATS_PER_SECOND
    const sweepProgress = this.#pointerActive
      ? clamp(this.#pointerX / this.#width, 0.08, 0.92)
      : 0.18 + 0.64 * (0.5 + 0.5 * Math.sin(steppedSec * 0.42))
    const glintCol = cols * sweepProgress
    const glintRow = this.#pointerActive
      ? clamp(this.#pointerY / PIXEL, rows * 0.16, rows * 0.82)
      : rows * 0.52 + Math.sin(steppedSec * 0.84) * 4

    const ringRotL = time * 0.09
    const ringRotR = -steppedSec * 0.14

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const bayer = BAYER_4X4[row & 3][col & 3] / 16
        const distGlint = Math.hypot((col - glintCol) * 0.78, row - glintRow)
        const glintGlow = clamp(1 - distGlint / 19, 0, 1) + this.#pulse * 0.22

        // Evaluate both large cropped machined rings
        const dL = Math.hypot(col - ringLeft.col, row - ringLeft.row)
        const aL = Math.atan2(row - ringLeft.row, col - ringLeft.col) + ringRotL
        const dR = Math.hypot(col - ringRight.col, row - ringRight.row)
        const aR = Math.atan2(row - ringRight.row, col - ringRight.col) + ringRotR

        let density = 0
        let layer = 0
        let onMachinedTick = false

        // Right foreground ring (finer horological chapter-ring ticks + concentric metallic bevels)
        if (dR <= ringRight.r) {
          layer = 2
          const outerBand = Math.abs(dR - ringRight.r * 0.94) < 1.3
          const tickBand = dR > ringRight.r * 0.78 && dR < ringRight.r * 0.9
          const innerBevel = Math.abs(dR - ringRight.r * 0.66) < 1.1 || Math.abs(dR - ringRight.r * 0.44) < 1.0
          const tick = tickBand && Math.abs(Math.sin(aR * 30)) < 0.18
          const majorTick = dR > ringRight.r * 0.72 && dR < ringRight.r * 0.9 && Math.abs(Math.sin(aR * 6)) < 0.1

          if (outerBand || tick || majorTick) {
            density = majorTick ? 0.86 : 0.74
            onMachinedTick = true
          } else if (innerBevel) {
            density = 0.56
          } else {
            // Subtle brushed radial metallic sheen
            const sheen = 0.5 + 0.5 * Math.cos(aR * 2 - 0.8)
            density = 0.34 + sheen * 0.24
          }
        } else if (dL <= ringLeft.r) {
          // Left background optical ring (knurled focus ring + concentric glass refraction bands)
          layer = 1
          const knurlBand = dL > ringLeft.r * 0.9 && dL <= ringLeft.r
          const knurl = knurlBand && Math.sin(aL * 42) > 0.15
          const lensRing = Math.abs(dL - ringLeft.r * 0.78) < 1.2 || Math.abs(dL - ringLeft.r * 0.56) < 1.2

          if (knurl || lensRing) {
            density = 0.62
            onMachinedTick = knurl
          } else {
            const glassWave = 0.5 + 0.5 * Math.sin(dL * 0.42 - time * 0.6)
            density = 0.16 + glassWave * 0.18
          }
        }

        if (layer > 0) {
          if (density + glintGlow * 0.22 > bayer) {
            const isAccentLit = glintGlow > 0.2 && ((onMachinedTick && glintGlow > 0.28) || glintGlow > bayer * 0.92)
            const color = isAccentLit ? palette.accent : (layer === 2 ? palette.ink : palette.muted)
            const alpha = isAccentLit
              ? 0.45 + clamp(glintGlow, 0, 1) * 0.52
              : (layer === 2 ? 0.52 : 0.36)

            context.fillStyle = rgba(color, alpha)
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
          }
          continue
        }

        // Subtle horizontal vernier tick horizon along the very bottom outside the rings
        if (row >= rows - 3) {
          const major = col % 10 === 0
          const minor = col % 2 === 0 && row === rows - 2
          if (major || minor) {
            const lit = glintGlow > 0.22
            context.fillStyle = rgba(lit ? palette.accent : palette.muted, major ? 0.48 : 0.26)
            context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
            continue
          }
        }

        // Quiet dark studio sky above with sparse optical dust motes & soft caustic halo
        if (glintGlow * 0.24 > bayer) {
          context.fillStyle = rgba(palette.accent, 0.14 + clamp(glintGlow, 0, 1) * 0.3)
          context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 0.5, PIXEL - 0.5)
          continue
        }

        const mote = hashInt(col * 52433 + row * 18313)
        if (mote > 0.993) {
          const twinkle = 0.2 + 0.5 * (0.5 + 0.5 * Math.sin(time * 1.9 + mote * 75))
          context.fillStyle = rgba(palette.muted, twinkle)
          context.fillRect(col * PIXEL, row * PIXEL, PIXEL - 1, PIXEL - 1)
        }
      }
    }

    // Crisp specular caustic glint core
    const gx = Math.round(glintCol) * PIXEL
    const gy = Math.round(glintRow) * PIXEL
    context.fillStyle = rgba(palette.accent, 0.95)
    context.fillRect(gx - PIXEL * 0.5, gy - PIXEL * 0.5, PIXEL * 1.5, PIXEL * 1.5)
  }

  #drawEdgeFade(context: CanvasRenderingContext2D) {
    const fadeW = Math.min(44, this.#width * 0.12)
    context.save()
    context.globalCompositeOperation = "destination-out"

    const left = context.createLinearGradient(0, 0, fadeW, 0)
    left.addColorStop(0, "rgba(0, 0, 0, 1)")
    left.addColorStop(1, "rgba(0, 0, 0, 0)")
    context.fillStyle = left
    context.fillRect(0, 0, fadeW, this.#height)

    const right = context.createLinearGradient(this.#width - fadeW, 0, this.#width, 0)
    right.addColorStop(0, "rgba(0, 0, 0, 0)")
    right.addColorStop(1, "rgba(0, 0, 0, 1)")
    context.fillStyle = right
    context.fillRect(this.#width - fadeW, 0, fadeW, this.#height)

    context.restore()
  }
}

function currentPalette(): Palette {
  const root = document.documentElement
  const dark = root.classList.contains("color-scheme--dark")
    || (!root.classList.contains("color-scheme--light") && DARK_SCHEME.matches)

  return dark ? DARK_PALETTE : LIGHT_PALETTE
}

function rgba(rgb: RGB, alpha: number) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp(alpha, 0, 1).toFixed(3)})`
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function easeInOutCubic(t: number) {
  if (t < 0.5) {
    return 4 * t * t * t
  } else {
    return 1 - Math.pow(-2 * t + 2, 3) / 2
  }
}

function hashInt(n: number) {
  let x = (n ^ 61) ^ (n >>> 16)
  x = Math.imul(x, 9)
  x = x ^ (x >>> 4)
  x = Math.imul(x, 0x27d4eb2d)
  x = x ^ (x >>> 15)
  return (x >>> 0) / 4294967296
}

for (const element of document.querySelectorAll<HTMLElement>("[data-vignette]")) {
  new VignetteCanvas(element)
}

export {}
