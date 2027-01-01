export const formatCount = (value: number) => value.toLocaleString("ja-JP")

const trim = (value: number) =>
  value.toLocaleString("ja-JP", { maximumSignificantDigits: 3 })

export function formatLength(centimetres: number): string {
  const size = Math.abs(centimetres)
  if (size >= 100_000) return `${trim(centimetres / 100_000)} km`
  if (size >= 100) return `${trim(centimetres / 100)} m`
  if (size >= 1 || size === 0) return `${trim(centimetres)} cm`
  return `${trim(centimetres * 10)} mm`
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 2) return `${trim(bytes / 1024 ** 2)} MB`
  if (bytes >= 1024) return `${trim(bytes / 1024)} KB`
  return `${bytes} B`
}
