type Tool = { title: string; description: string; tags: string[] }

const tools = import.meta.glob<Tool>("../*/tool.json", {
  eager: true,
  import: "default",
})
const thumbnails = import.meta.glob<string>("../*/thumbnail.webp", {
  eager: true,
  query: "?url",
  import: "default",
})

const list = document.querySelector("#tools")

for (const [path, tool] of Object.entries(tools)) {
  const directory = path.replace(/^\.\.\/|\/tool\.json$/g, "")

  const link = document.createElement("a")
  link.href = `./${directory}/`

  const thumbnail = thumbnails[`../${directory}/thumbnail.webp`]
  if (thumbnail) {
    const image = document.createElement("img")
    image.src = thumbnail
    image.alt = ""
    image.width = 960
    image.height = 600
    link.append(image)
  }

  const title = document.createElement("h2")
  title.textContent = tool.title
  const description = document.createElement("p")
  description.textContent = tool.description
  const tags = document.createElement("p")
  tags.className = "tags"
  tags.textContent = tool.tags.join(" / ")

  const text = document.createElement("div")
  text.append(title, description, tags)
  link.append(text)

  const item = document.createElement("li")
  item.append(link)
  list?.append(item)
}
