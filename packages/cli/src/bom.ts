/**
 * One leading UTF-8 BOM is dropped before a JSON file is parsed (2026-12-10).
 *
 * A person on Windows can save a file with a BOM without meaning to:
 * PowerShell 5.1 writes one with `Set-Content -Encoding utf8`. The CLI accepts
 * that one character at the start, and nothing else: a second BOM, or a BOM
 * anywhere after the start, is still invalid JSON, and the error names the
 * position. Files the CLI writes never carry one.
 */
export function stripLeadingBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
