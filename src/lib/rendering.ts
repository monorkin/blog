import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { loadRenderers } from "astro:container"
import { getContainerRenderer } from "@astrojs/mdx/container-renderer"
import { render, type CollectionEntry } from "astro:content"
import Figure from "~/components/content/Figure.astro"
import Gallery from "~/components/content/Gallery.astro"
import Japanese from "~/components/content/Japanese.astro"
import Spoiler from "~/components/content/Spoiler.astro"
import Video from "~/components/content/Video.astro"

type RenderableEntry = CollectionEntry<"articles"> | CollectionEntry<"talks">

// Every entry can use these without importing them
export const CONTENT_COMPONENTS = { Figure, Gallery, Japanese, Spoiler, Video }

let container: Promise<AstroContainer> | undefined
const renderedHtml = new Map<string, Promise<string>>()

export function renderToHtml(entry: RenderableEntry) {
  const key = `${entry.collection}/${entry.id}`

  if (!renderedHtml.has(key)) {
    renderedHtml.set(key, renderEntry(entry))
  }

  return renderedHtml.get(key)!
}

// The entry's folder goes along as `mediaFolder`, so its media keys can be just file names.
// Container-rendered HTML is used for feeds and plain text, so strip component scripts and styles.
const INJECTED_ASSETS = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi

async function renderEntry(entry: RenderableEntry) {
  const { Content } = await render(entry)
  const html = await (await sharedContainer()).renderToString(Content, {
    props: { components: CONTENT_COMPONENTS },
    locals: { mediaFolder: `${entry.collection}/${entry.id}` } as App.Locals
  })

  return html.replace(INJECTED_ASSETS, "")
}

function sharedContainer() {
  if (!container) {
    container = loadRenderers([ getContainerRenderer() ]).then(renderers => AstroContainer.create({ renderers }))
  }

  return container
}
