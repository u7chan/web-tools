const stem = (name: string) => name.replace(/\.[^.]+$/, "")

export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path

/** Companion files (textures, .bin) chosen by the user, looked up by file name only. */
export class SuppliedFiles {
  private readonly files: Map<string, File>
  private readonly urls = new Map<File, string>()

  constructor(files: File[]) {
    this.files = new Map(files.map((file) => [file.name.toLowerCase(), file]))
  }

  find(path: string): File | null {
    return this.files.get(baseName(path).toLowerCase()) ?? null
  }

  /** Also accepts another extension: exports often reference the .psd next to a .png. */
  findImage(path: string): File | null {
    const exact = this.find(path)
    if (exact) return exact
    const wanted = stem(baseName(path).toLowerCase())
    for (const [name, file] of this.files) {
      if (stem(name) === wanted && /\.(png|jpe?g|webp|tga|bmp)$/.test(name)) {
        return file
      }
    }
    return null
  }

  url(file: File): string {
    const known = this.urls.get(file)
    if (known) return known
    const url = URL.createObjectURL(file)
    this.urls.set(file, url)
    return url
  }

  dispose() {
    for (const url of this.urls.values()) URL.revokeObjectURL(url)
    this.urls.clear()
  }
}
