/**
 * The Office container guard (2026-12-02, founder decision).
 *
 * A .docx/.xlsx/.pptx is a ZIP or OLE container, not text. Attached as text it
 * was decoded as UTF-8 and the model read replacement characters; `read_file`
 * did the same. Anthropic's document block accepts only PDF and plain text, so
 * the fix is a REFUSAL with the one-click conversion, not extraction. Extraction
 * stays out (founder decision 2026-12-02; R&D later).
 *
 * One home: the hosts' attach paths and `read_file` all call this.
 */

const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const WORD = 'this is a Word document, which Plato cannot read; save it as PDF and attach that';
const EXCEL = 'this is an Excel workbook, which Plato cannot read; save it as CSV and attach that';
const POWERPOINT =
  'this is a PowerPoint presentation, which Plato cannot read; save it as PDF and attach that';
// Writer and Impress convert to PDF; Calc converts to CSV. The OpenDocument
// sentence does not name the app, because the container does not tell them apart
// beyond the extension and the person only needs the conversion.
const ODF_PDF =
  'this is an OpenDocument file, which Plato cannot read; save it as PDF and attach that';
const ODF_CSV =
  'this is an OpenDocument file, which Plato cannot read; save it as CSV and attach that';
const WORD_ENC =
  'this Word document is encrypted or in an old format, which Plato cannot read; save it as PDF and attach that';
const EXCEL_ENC =
  'this Excel workbook is encrypted or in an old format, which Plato cannot read; save it as CSV and attach that';
const POWERPOINT_ENC =
  'this PowerPoint presentation is encrypted or in an old format, which Plato cannot read; save it as PDF and attach that';
const GENERIC_ZIP =
  'this is a compressed file, which Plato cannot read; unpack it and attach the document, or save it as PDF';
// An OLE compound file is not "compressed", and its extension may say nothing
// (OLE also covers MSI and other binaries), so the generic is format-neutral
// rather than claiming "Office" (2026-12-02).
const GENERIC_OLE =
  'this file is in a binary format Plato cannot read; save it as PDF, CSV or plain text and attach that';

/** ZIP-based Office and OpenDocument types, by extension. */
const ZIP_BY_EXTENSION: Record<string, string> = {
  docx: WORD,
  docm: WORD,
  xlsx: EXCEL,
  xlsm: EXCEL,
  pptx: POWERPOINT,
  pptm: POWERPOINT,
  odt: ODF_PDF,
  ott: ODF_PDF,
  ods: ODF_CSV,
  ots: ODF_CSV,
  odp: ODF_PDF,
  otp: ODF_PDF,
};

/** OLE compound files with an Office extension are encrypted or pre-2007. */
const OLE_BY_EXTENSION: Record<string, string> = {
  docx: WORD_ENC,
  doc: WORD_ENC,
  xlsx: EXCEL_ENC,
  xls: EXCEL_ENC,
  pptx: POWERPOINT_ENC,
  ppt: POWERPOINT_ENC,
};

/** The lower-case extension of the last path segment, without its dot. */
function extensionOf(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1).slice(name.lastIndexOf('\\') + 1);
  const dot = base.lastIndexOf('.');
  return dot < 0 ? '' : base.slice(dot + 1).toLowerCase();
}

function startsWith(bytes: Buffer, signature: Buffer): boolean {
  return bytes.length >= signature.length && bytes.subarray(0, signature.length).equals(signature);
}

/**
 * The sentence a non-readable Office container gets, or null when the bytes are
 * not one. The signature decides the container; the extension names the type.
 * Never decodes: the decision is made on the first bytes alone.
 */
export function officeRefusalReason(bytes: Buffer, name: string): string | null {
  if (startsWith(bytes, ZIP_SIGNATURE)) return ZIP_BY_EXTENSION[extensionOf(name)] ?? GENERIC_ZIP;
  if (startsWith(bytes, OLE_SIGNATURE)) return OLE_BY_EXTENSION[extensionOf(name)] ?? GENERIC_OLE;
  return null;
}
