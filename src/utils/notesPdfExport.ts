import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { GeneratedNotes } from '../services/notesService';

const A4_WIDTH = PageSizes.A4[0]; // 595.28 pt
const A4_HEIGHT = PageSizes.A4[1]; // 841.89 pt
const MARGIN_X = 48;
const MARGIN_TOP = 54;
const MARGIN_BOTTOM = 54;
const CONTENT_WIDTH = A4_WIDTH - MARGIN_X * 2;

const COLOR_PRIMARY = rgb(42 / 255, 34 / 255, 89 / 255); // #2A2259
const COLOR_SECONDARY = rgb(105 / 255, 84 / 255, 198 / 255);
const COLOR_MUTED = rgb(93 / 255, 94 / 255, 100 / 255); // #5D5E64
const COLOR_BORDER = rgb(226 / 255, 226 / 255, 233 / 255); // #E2E2E9
const COLOR_DARK = rgb(32 / 255, 33 / 255, 42 / 255);

function containsNonWinAnsi(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 255) return true;
  }
  return false;
}

function toSafeWinAnsi(text: string): string {
  return text
    .replace(/×/g, 'x')
    .replace(/÷/g, '/')
    .replace(/–|—/g, '-')
    .replace(/‘|’/g, "'")
    .replace(/“|”/g, '"')
    .replace(/•/g, '*')
    .replace(/[^\x20-\xFF]/g, '');
}

function wrapTextToLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const safe = toSafeWinAnsi(text);
  if (!safe.trim()) return [];
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
        current = word;
      } else {
        // Hard-break unusually long tokens
        let chunk = '';
        for (const ch of word) {
          const next = chunk + ch;
          if (font.widthOfTextAtSize(next, fontSize) <= maxWidth) {
            chunk = next;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Renders RTL Urdu script onto an offscreen canvas so WinAnsi StandardFonts never crash
 * and Urdu text appears crisp inside the downloaded A4 PDF.
 */
async function renderUrduTextToPng(
  text: string,
  options: { fontSizePx?: number; bold?: boolean; color?: string; maxWidthPt?: number },
): Promise<{ pngBytes: Uint8Array; widthPt: number; heightPt: number } | null> {
  if (typeof document === 'undefined' || !text.trim()) return null;

  const scale = 2;
  const maxWidthPt = options.maxWidthPt ?? CONTENT_WIDTH;
  const maxWidthPx = Math.floor(maxWidthPt * scale);
  const fontSizePx = (options.fontSizePx ?? 12) * scale;
  const lineHeightPx = Math.round(fontSizePx * 1.9);
  const fontWeight = options.bold ? '700' : '400';
  const fontSpec = `${fontWeight} ${fontSizePx}px "Noto Nastaliq Urdu", "Poppins", sans-serif`;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return null;
  mctx.font = fontSpec;

  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const testLine = current ? `${current} ${w}` : w;
    if (mctx.measureText(testLine).width <= maxWidthPx - 16) {
      current = testLine;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  if (lines.length === 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = maxWidthPx;
  canvas.height = lines.length * lineHeightPx + 12;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = fontSpec;
  ctx.fillStyle = options.color || '#2A2259';
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  lines.forEach((line, idx) => {
    const y = Math.round((idx + 0.5) * lineHeightPx) + 4;
    ctx.fillText(line, canvas.width - 6, y);
  });

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const arrayBuf = await blob.arrayBuffer();
  return {
    pngBytes: new Uint8Array(arrayBuf),
    widthPt: maxWidthPt,
    heightPt: canvas.height / scale,
  };
}

function formatPagesChip(pages: number[]): string {
  if (!pages || pages.length === 0) return '';
  return pages.length === 1 ? `[p. ${pages[0]}]` : `[pp. ${pages.join(', ')}]`;
}

export function makeNotesPdfFilename(materialTitle: string): string {
  const safeBase = (materialTitle || 'Study-Material')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${safeBase || 'Study-Material'}-Notes.pdf`;
}

export async function buildNotesA4PdfBytes(
  notes: GeneratedNotes,
  materialTitle: string,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`${notes.title} - EduMind AI`);
  pdfDoc.setSubject(materialTitle);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = pdfDoc.addPage(PageSizes.A4);
  let cursorY = A4_HEIGHT - MARGIN_TOP;

  const ensureSpace = (neededPt: number) => {
    if (cursorY - neededPt < MARGIN_BOTTOM) {
      page = pdfDoc.addPage(PageSizes.A4);
      cursorY = A4_HEIGHT - MARGIN_TOP;
    }
  };

  const drawTextBlock = (
    text: string,
    opts: {
      font?: PDFFont;
      size?: number;
      color?: ReturnType<typeof rgb>;
      indent?: number;
      lineGap?: number;
      afterGap?: number;
    } = {},
  ) => {
    const font = opts.font ?? fontRegular;
    const size = opts.size ?? 10.5;
    const color = opts.color ?? COLOR_DARK;
    const indent = opts.indent ?? 0;
    const lineHeight = size + (opts.lineGap ?? 4.5);
    const lines = wrapTextToLines(text, font, size, CONTENT_WIDTH - indent);
    if (lines.length === 0) return;

    for (const line of lines) {
      ensureSpace(lineHeight);
      page.drawText(line, {
        x: MARGIN_X + indent,
        y: cursorY - size,
        size,
        font,
        color,
      });
      cursorY -= lineHeight;
    }
    cursorY -= opts.afterGap ?? 4;
  };

  const drawUrduBlock = async (
    text: string,
    opts: { fontSizePx?: number; bold?: boolean; color?: string; afterGap?: number } = {},
  ) => {
    if (!text.trim()) return;
    if (!containsNonWinAnsi(text)) {
      drawTextBlock(text, {
        font: opts.bold ? fontBold : fontRegular,
        size: 10.5,
        color: COLOR_DARK,
        afterGap: opts.afterGap ?? 4,
      });
      return;
    }

    const rendered = await renderUrduTextToPng(text, opts);
    if (!rendered) {
      // Headless Node fallback when DOM canvas is unavailable
      return;
    }

    const pngImage = await pdfDoc.embedPng(rendered.pngBytes);
    ensureSpace(rendered.heightPt + 6);
    page.drawImage(pngImage, {
      x: MARGIN_X,
      y: cursorY - rendered.heightPt,
      width: rendered.widthPt,
      height: rendered.heightPt,
    });
    cursorY -= rendered.heightPt + (opts.afterGap ?? 4);
  };

  const showEn = notes.language === 'en' || notes.language === 'both';
  const showUr = notes.language === 'ur' || notes.language === 'both';

  // Header
  drawTextBlock('EDUMIND AI - STUDY NOTES', {
    font: fontBold,
    size: 9,
    color: COLOR_SECONDARY,
    afterGap: 4,
  });

  if (showEn) {
    drawTextBlock(notes.title, {
      font: fontBold,
      size: 18,
      color: COLOR_PRIMARY,
      lineGap: 5,
      afterGap: 4,
    });
  }
  if (showUr && notes.urduTitle) {
    await drawUrduBlock(notes.urduTitle, { fontSizePx: 14, bold: true, afterGap: 6 });
  }

  drawTextBlock(
    `Source: ${materialTitle}  |  Detail: ${notes.detail === 'detailed' ? 'Detailed' : 'Short'}  |  Language: ${
      notes.language === 'both' ? 'English & Urdu' : notes.language === 'ur' ? 'Urdu' : 'English'
    }`,
    {
      font: fontRegular,
      size: 9.5,
      color: COLOR_MUTED,
      afterGap: 10,
    },
  );

  // Divider line
  ensureSpace(12);
  page.drawLine({
    start: { x: MARGIN_X, y: cursorY },
    end: { x: A4_WIDTH - MARGIN_X, y: cursorY },
    thickness: 1,
    color: COLOR_BORDER,
  });
  cursorY -= 14;

  // Summary
  if ((showEn && notes.summary) || (showUr && notes.urduSummary)) {
    drawTextBlock('SUMMARY', {
      font: fontBold,
      size: 11,
      color: COLOR_PRIMARY,
      afterGap: 4,
    });
    if (showEn && notes.summary) {
      drawTextBlock(notes.summary, { size: 10.5, afterGap: 6 });
    }
    if (showUr && notes.urduSummary) {
      await drawUrduBlock(notes.urduSummary, { fontSizePx: 11.5, afterGap: 8 });
    }
    cursorY -= 6;
  }

  // Every section
  for (let i = 0; i < notes.sections.length; i++) {
    const sec = notes.sections[i];
    ensureSpace(36);

    if (showEn || !sec.urduHeading) {
      drawTextBlock(`${i + 1}. ${sec.heading}`, {
        font: fontBold,
        size: 13,
        color: COLOR_PRIMARY,
        afterGap: 4,
      });
    }
    if (showUr && sec.urduHeading) {
      await drawUrduBlock(sec.urduHeading, { fontSizePx: 12.5, bold: true, afterGap: 4 });
    }

    if (sec.key_points.length > 0) {
      for (const kp of sec.key_points) {
        const pageTag = formatPagesChip(kp.pages);
        if (showEn || !kp.urduText) {
          drawTextBlock(`* ${kp.text} ${pageTag}`, {
            size: 10.5,
            indent: 10,
            afterGap: 3,
          });
        }
        if (showUr && kp.urduText) {
          await drawUrduBlock(`${kp.urduText} ${pageTag}`, { fontSizePx: 11, afterGap: 4 });
        }
      }
    }

    if (sec.definitions.length > 0) {
      ensureSpace(22);
      drawTextBlock('Key Definitions:', {
        font: fontBold,
        size: 10,
        color: COLOR_SECONDARY,
        indent: 10,
        afterGap: 3,
      });
      for (const def of sec.definitions) {
        const pageTag = formatPagesChip(def.pages);
        if (showEn || !def.urduMeaning) {
          drawTextBlock(`${def.term}: ${def.meaning} ${pageTag}`, {
            size: 10,
            indent: 16,
            afterGap: 3,
          });
        }
        if (showUr && (def.urduTerm || def.urduMeaning)) {
          await drawUrduBlock(`${def.urduTerm || def.term}: ${def.urduMeaning || def.meaning} ${pageTag}`, {
            fontSizePx: 11,
            afterGap: 4,
          });
        }
      }
    }

    if (sec.formulas.length > 0) {
      ensureSpace(22);
      drawTextBlock('Formulas:', {
        font: fontBold,
        size: 10,
        color: COLOR_SECONDARY,
        indent: 10,
        afterGap: 3,
      });
      for (const form of sec.formulas) {
        const pageTag = formatPagesChip(form.pages);
        drawTextBlock(`${form.text} ${pageTag}`, {
          font: fontBold,
          size: 10,
          indent: 16,
          afterGap: 3,
        });
        if (showUr && form.urduText && form.urduText !== form.text) {
          await drawUrduBlock(form.urduText, { fontSizePx: 11, afterGap: 4 });
        }
      }
    }

    cursorY -= 8;
  }

  // Important terms
  if (notes.important_terms.length > 0) {
    ensureSpace(32);
    drawTextBlock('IMPORTANT TERMS', {
      font: fontBold,
      size: 11,
      color: COLOR_PRIMARY,
      afterGap: 4,
    });
    if (showEn || !notes.urduImportantTerms?.length) {
      drawTextBlock(notes.important_terms.join('  |  '), {
        size: 10,
        afterGap: 6,
      });
    }
    if (showUr && notes.urduImportantTerms && notes.urduImportantTerms.length > 0) {
      await drawUrduBlock(notes.urduImportantTerms.join(' ، '), {
        fontSizePx: 11,
        afterGap: 6,
      });
    }
  }

  // Disclaimer footer on all pages
  const totalPages = pdfDoc.getPageCount();
  for (let pIdx = 0; pIdx < totalPages; pIdx++) {
    const p = pdfDoc.getPage(pIdx);
    p.drawText('AI can make mistakes. Verify with your textbook.', {
      x: MARGIN_X,
      y: 24,
      size: 8.5,
      font: fontRegular,
      color: COLOR_MUTED,
    });
    p.drawText(`Page ${pIdx + 1} of ${totalPages}`, {
      x: A4_WIDTH - MARGIN_X - 60,
      y: 24,
      size: 8.5,
      font: fontRegular,
      color: COLOR_MUTED,
    });
  }

  return pdfDoc.save();
}

export async function downloadNotesA4Pdf(
  notes: GeneratedNotes,
  materialTitle: string,
): Promise<string> {
  const bytes = await buildNotesA4PdfBytes(notes, materialTitle);
  const filename = makeNotesPdfFilename(materialTitle);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
