/** File name from a Content-Disposition header (RFC 6266: filename* in UTF-8 wins over filename), or `fallback`. */
export function filenameFromDisposition(header: string | null | undefined, fallback: string): string {
  if (header) {
    const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
    if (star) { try { return safeFilename(decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')), fallback); } catch { /* Malformed: try filename=. */ } }
    const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/.exec(header);
    if (plain) return safeFilename((plain[2] ?? plain[1]).trim(), fallback);
  }
  return fallback;
}

/** Keeps a server-suggested name usable as a download name (no folders, not empty). */
function safeFilename(name: string, fallback: string): string {
  const base = name.split(/[\/]/).pop()?.replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || '';
  return base || fallback;
}

/** Download name for a report label: `label.xlsx` with only safe characters. */
export function xlsxFilename(label: string): string {
  return `${label.replace(/[^a-z0-9а-яё_-]/gi, '-') || 'report'}.xlsx`;
}

type DownloadDocument = {
  createElement(tag: 'a'): { href: string; download: string; rel: string; style: { display: string }; click(): void; remove(): void };
  body: { appendChild(node: unknown): unknown };
};
type ObjectUrls = { createObjectURL(blob: Blob): string; revokeObjectURL(url: string): void };

/**
 * Saves a Blob as a file through the browser's download (an <a download> click): on a PC it lands in «Загрузки», on an
 * iPhone Safari asks where to save it (Files). The object URL is revoked a minute later, after the browser has read it.
 */
export function saveBlob(blob: Blob, filename: string, doc: DownloadDocument, urls: ObjectUrls, later: (run: () => void, ms: number) => unknown = setTimeout): void {
  const url = urls.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  doc.body.appendChild(link);
  link.click();
  link.remove();
  later(() => urls.revokeObjectURL(url), 60_000);
}

/** The base64 payload of a `data:...;base64,XXXX` URL (FileReader.readAsDataURL). */
export function base64FromDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}
