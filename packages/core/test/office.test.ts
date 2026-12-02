import { describe, expect, it } from 'vitest';
import { officeRefusalReason } from '../src/runtime/office.js';

/**
 * The Office guard (2026-12-02). A .docx/.xlsx/.pptx is a ZIP (or OLE)
 * container; read as text it became replacement characters. The sentences are
 * pinned exactly, because they are what a person reads.
 */
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0xff, 0xfe]);
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);

const WORD = 'this is a Word document, which Plato cannot read; save it as PDF and attach that';
const EXCEL = 'this is an Excel workbook, which Plato cannot read; save it as CSV and attach that';
const POWERPOINT =
  'this is a PowerPoint presentation, which Plato cannot read; save it as PDF and attach that';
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
const GENERIC_OLE =
  'this file is in a binary format Plato cannot read; save it as PDF, CSV or plain text and attach that';

describe('the Office container guard (2026-12-02)', () => {
  it('names the Word family of ZIP containers', () => {
    expect(officeRefusalReason(ZIP, 'report.docx')).toBe(WORD);
    expect(officeRefusalReason(ZIP, 'report.docm')).toBe(WORD);
  });

  it('names Excel', () => {
    expect(officeRefusalReason(ZIP, 'book.xlsx')).toBe(EXCEL);
    expect(officeRefusalReason(ZIP, 'book.xlsm')).toBe(EXCEL);
  });

  it('names PowerPoint', () => {
    expect(officeRefusalReason(ZIP, 'deck.pptx')).toBe(POWERPOINT);
    expect(officeRefusalReason(ZIP, 'deck.pptm')).toBe(POWERPOINT);
  });

  it('names OpenDocument Writer and Impress as PDF conversions', () => {
    expect(officeRefusalReason(ZIP, 'notes.odt')).toBe(ODF_PDF);
    expect(officeRefusalReason(ZIP, 'notes.ott')).toBe(ODF_PDF);
    expect(officeRefusalReason(ZIP, 'slides.odp')).toBe(ODF_PDF);
    expect(officeRefusalReason(ZIP, 'slides.otp')).toBe(ODF_PDF);
  });

  it('names OpenDocument Calc as a CSV conversion', () => {
    expect(officeRefusalReason(ZIP, 'sheet.ods')).toBe(ODF_CSV);
    expect(officeRefusalReason(ZIP, 'sheet.ots')).toBe(ODF_CSV);
  });

  it('falls back to the generic sentence for any other ZIP', () => {
    expect(officeRefusalReason(ZIP, 'archive.zip')).toBe(GENERIC_ZIP);
    expect(officeRefusalReason(ZIP, 'mystery.bin')).toBe(GENERIC_ZIP);
    expect(officeRefusalReason(ZIP, 'no-extension')).toBe(GENERIC_ZIP);
  });

  it('names encrypted or legacy Word from an OLE container', () => {
    expect(officeRefusalReason(OLE, 'old.docx')).toBe(WORD_ENC);
    expect(officeRefusalReason(OLE, 'old.doc')).toBe(WORD_ENC);
  });

  it('names encrypted or legacy Excel and PowerPoint from an OLE container', () => {
    expect(officeRefusalReason(OLE, 'old.xlsx')).toBe(EXCEL_ENC);
    expect(officeRefusalReason(OLE, 'old.xls')).toBe(EXCEL_ENC);
    expect(officeRefusalReason(OLE, 'old.pptx')).toBe(POWERPOINT_ENC);
    expect(officeRefusalReason(OLE, 'old.ppt')).toBe(POWERPOINT_ENC);
  });

  it('falls back to the binary-format sentence for an unknown OLE extension', () => {
    // Not the ZIP sentence: an OLE compound file has nothing to unpack, and the
    // extension may not name Office at all (MSI and other binaries are OLE too).
    expect(officeRefusalReason(OLE, 'mystery.bin')).toBe(GENERIC_OLE);
    expect(officeRefusalReason(OLE, 'thing')).toBe(GENERIC_OLE);
  });

  it('leaves text, CSV, PDF and images alone', () => {
    expect(officeRefusalReason(Buffer.from('plain text\n', 'utf8'), 'notes.txt')).toBeNull();
    expect(officeRefusalReason(Buffer.from('a,b\n1,2\n', 'utf8'), 'data.csv')).toBeNull();
    expect(officeRefusalReason(Buffer.from('%PDF-1.7\n', 'latin1'), 'doc.pdf')).toBeNull();
    expect(
      officeRefusalReason(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'pic.png'),
    ).toBeNull();
  });

  it('is case-insensitive and reads the extension from a path', () => {
    expect(officeRefusalReason(ZIP, 'DIR/Report.DOCX')).toBe(WORD);
    expect(officeRefusalReason(ZIP, 'a.b.xlsx')).toBe(EXCEL);
  });

  it('refuses on the signature before any UTF-8 decode', () => {
    // Invalid UTF-8 inside the container must not matter: the signature decides.
    const raw = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x80, 0x81]);
    expect(officeRefusalReason(raw, 'broken.docx')).toBe(WORD);
  });
});
