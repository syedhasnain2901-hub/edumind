import type { Part } from '@google/genai';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { SERVER_CONFIG } from '../config.ts';
import { AiServiceError, callGeminiMultimodalJson, embedTexts } from '../gemini.ts';
import { MATERIAL_READ_PROMPT, MATERIAL_VISION_OCR_PROMPT } from '../prompts/materialPrompts.ts';

export type SupportedFileType = 'pdf' | 'docx' | 'pptx' | 'txt';

export interface InspectMaterialResult {
  fileType: SupportedFileType;
  totalPages: number;
  fileHash: string;
  fileSizeBytes: number;
}

export interface ExtractedPage {
  pageNumber: number;
  heading: string;
  text: string;
  unreadable: boolean;
}

export interface MaterialChunkOutput {
  page: number;
  heading: string;
  text: string;
  embedding: number[];
}

export interface ProcessRangeResult {
  startPage: number;
  endPage: number;
  pages: ExtractedPage[];
  pagesReadCount: number;
  unreadablePages: number[];
  chunks: MaterialChunkOutput[];
}

const CHARS_PER_VIRTUAL_PAGE = 2200;
const CHUNK_TARGET_BYTES = 3200; // ~800 tokens English, well under 8 KB Firestore limit with 512-dim embedding
const CHUNK_MAX_BYTES = 3500;
const CHUNK_OVERLAP_CHARS = 380; // ~100 tokens overlap inside same heading

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function getExtension(fileName: string): SupportedFileType | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.pptx')) return 'pptx';
  if (lower.endsWith('.txt')) return 'txt';
  return null;
}

function isOle2Encrypted(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  return (
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0 &&
    buf[4] === 0xa1 &&
    buf[5] === 0xb1 &&
    buf[6] === 0x1a &&
    buf[7] === 0xe1
  );
}

function isZipHeader(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05);
}

function isPdfHeader(buf: Buffer): boolean {
  return buf.subarray(0, 1024).toString('latin1').includes('%PDF-');
}

function guessImageMime(pathName: string): string | null {
  const lower = pathName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

function splitTextIntoVirtualPages(fullText: string, charsPerPage = CHARS_PER_VIRTUAL_PAGE): string[] {
  const normalized = fullText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const paragraphs = normalized.split(/\n{2,}/);
  const pages: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    const cleanPara = para.trim();
    if (!cleanPara) continue;
    if (current && current.length + cleanPara.length + 2 > charsPerPage) {
      pages.push(current.trim());
      current = cleanPara;
    } else {
      current = current ? `${current}\n\n${cleanPara}` : cleanPara;
    }
    while (current.length > charsPerPage * 1.4) {
      let splitAt = current.lastIndexOf('\n', charsPerPage);
      if (splitAt < charsPerPage * 0.5) splitAt = current.lastIndexOf(' ', charsPerPage);
      if (splitAt < charsPerPage * 0.4) splitAt = charsPerPage;
      pages.push(current.slice(0, splitAt).trim());
      current = current.slice(splitAt).trim();
    }
  }
  if (current.trim()) {
    pages.push(current.trim());
  }
  return pages;
}

function extractDocxXmlBlocks(xml: string): { pages: string[]; rawTextLength: number } {
  // Split at explicit page breaks first if present, otherwise aggregate paragraphs & tables
  const tableRegex = /<w:tbl\b[\s\S]*?<\/w:tbl>/g;
  let working = xml.replace(tableRegex, (tblXml) => {
    const rows: string[] = [];
    const trMatches = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
    for (const tr of trMatches) {
      const cells: string[] = [];
      const tcMatches = tr.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
      for (const tc of tcMatches) {
        const texts = Array.from(tc.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((m) =>
          decodeXmlEntities(m[1]),
        );
        cells.push(texts.join(' ').replace(/\s+/g, ' ').trim());
      }
      if (cells.some(Boolean)) {
        rows.push(cells.join(' | '));
      }
    }
    return `\n<w:p><w:r><w:t>${rows.join('\n')}</w:t></w:r></w:p>\n`;
  });

  // Mark explicit page breaks
  working = working
    .replace(/<w:br[^>]*w:type="page"[^>]*\/?>/g, '\n<<<PAGE_BREAK>>>\n')
    .replace(/<w:lastRenderedPageBreak\s*\/?>/g, '\n<<<PAGE_BREAK>>>\n');

  const blocks: string[] = [];
  const paraRegex = /<w:p\b[\s\S]*?<\/w:p>|<<<PAGE_BREAK>>>/g;
  for (const match of working.matchAll(paraRegex)) {
    const token = match[0];
    if (token === '<<<PAGE_BREAK>>>') {
      blocks.push('<<<PAGE_BREAK>>>');
      continue;
    }
    const textParts = Array.from(token.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((m) =>
      decodeXmlEntities(m[1]),
    );
    const line = textParts.join('').trim();
    if (line) {
      blocks.push(line);
    }
  }

  const fullJoined = blocks.filter((b) => b !== '<<<PAGE_BREAK>>>').join('\n\n');
  const explicitPages: string[] = [];
  let acc: string[] = [];
  for (const b of blocks) {
    if (b === '<<<PAGE_BREAK>>>') {
      if (acc.length > 0) {
        explicitPages.push(acc.join('\n\n'));
        acc = [];
      }
    } else {
      acc.push(b);
    }
  }
  if (acc.length > 0) explicitPages.push(acc.join('\n\n'));

  // If explicit breaks split nicely into reasonable pages, normalize oversized ones
  const finalPages: string[] = [];
  const sourceSegments = explicitPages.length > 1 ? explicitPages : [fullJoined];
  for (const seg of sourceSegments) {
    if (seg.length <= CHARS_PER_VIRTUAL_PAGE * 1.35) {
      if (seg.trim()) finalPages.push(seg.trim());
    } else {
      finalPages.push(...splitTextIntoVirtualPages(seg, CHARS_PER_VIRTUAL_PAGE));
    }
  }

  return { pages: finalPages, rawTextLength: fullJoined.length };
}

function extractPptxSlideText(slideXml: string, notesXml?: string): string {
  let working = slideXml;
  // Convert PPTX tables <a:tbl> into pipe-separated rows
  working = working.replace(/<a:tbl\b[\s\S]*?<\/a:tbl>/g, (tblXml) => {
    const rows: string[] = [];
    const trMatches = tblXml.match(/<a:tr\b[\s\S]*?<\/a:tr>/g) || [];
    for (const tr of trMatches) {
      const cells: string[] = [];
      const tcMatches = tr.match(/<a:tc\b[\s\S]*?<\/a:tc>/g) || [];
      for (const tc of tcMatches) {
        const texts = Array.from(tc.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
          decodeXmlEntities(m[1]),
        );
        cells.push(texts.join(' ').replace(/\s+/g, ' ').trim());
      }
      if (cells.some(Boolean)) {
        rows.push(cells.join(' | '));
      }
    }
    return `\n<a:p><a:r><a:t>${rows.join('\n')}</a:t></a:r></a:p>\n`;
  });

  const lines: string[] = [];
  for (const pMatch of working.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)) {
    const texts = Array.from(pMatch[0].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
      decodeXmlEntities(m[1]),
    );
    const line = texts.join('').trim();
    if (line) lines.push(line);
  }

  if (notesXml) {
    const noteLines: string[] = [];
    for (const pMatch of notesXml.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)) {
      const texts = Array.from(pMatch[0].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
        decodeXmlEntities(m[1]),
      );
      const line = texts.join('').trim();
      if (line && !/^\d+$/.test(line)) noteLines.push(line);
    }
    if (noteLines.length > 0) {
      lines.push(`Speaker Notes: ${noteLines.join(' ')}`);
    }
  }

  return lines.join('\n').trim();
}

async function getOrderedPptxSlides(zip: JSZip): Promise<Array<{ slidePath: string; slideNumber: number }>> {
  const presXml = await zip.file('ppt/presentation.xml')?.async('string');
  const presRelsXml = await zip.file('ppt/_rels/presentation.xml.rels')?.async('string');

  if (presXml && presRelsXml) {
    const relMap = new Map<string, string>();
    for (const m of presRelsXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
      relMap.set(m[1], m[2]);
    }
    const ordered: Array<{ slidePath: string; slideNumber: number }> = [];
    let idx = 1;
    for (const m of presXml.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)) {
      const target = relMap.get(m[1]);
      if (target) {
        const cleanTarget = target.replace(/^\/+/, '');
        const fullPath = cleanTarget.startsWith('ppt/') ? cleanTarget : `ppt/${cleanTarget}`;
        if (zip.file(fullPath)) {
          ordered.push({ slidePath: fullPath, slideNumber: idx++ });
        }
      }
    }
    if (ordered.length > 0) return ordered;
  }

  // Fallback: sort ppt/slides/slide{N}.xml numerically
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = parseInt(a.match(/(\d+)/)?.[1] || '0', 10);
      const nb = parseInt(b.match(/(\d+)/)?.[1] || '0', 10);
      return na - nb;
    });
  return slideFiles.map((slidePath, i) => ({ slidePath, slideNumber: i + 1 }));
}

export async function inspectDocumentBuffer(
  buffer: Buffer,
  fileName: string,
): Promise<InspectMaterialResult> {
  const fileType = getExtension(fileName);
  if (!fileType) {
    throw new AiServiceError(
      'E-UPLOAD-001',
      400,
      'Upload a PDF, DOCX, PPTX or TXT.',
      'Save or export your study material as PDF, DOCX, PPTX, or TXT.',
    );
  }

  if (buffer.length === 0) {
    throw new AiServiceError(
      'E-UPLOAD-004',
      400,
      'Upload a clearer scan or a text version.',
      'The selected file is empty (0 bytes).',
    );
  }

  if (buffer.length > SERVER_CONFIG.MAX_FILE_BYTES) {
    throw new AiServiceError(
      'E-UPLOAD-002',
      400,
      'Split the file into smaller parts and upload each.',
      'Maximum file size is 20 MB.',
    );
  }

  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

  if (fileType === 'pdf') {
    if (!isPdfHeader(buffer)) {
      throw new AiServiceError(
        'E-UPLOAD-001',
        400,
        'Upload a PDF, DOCX, PPTX or TXT.',
        'The file does not look like a valid PDF.',
      );
    }
    const rawHint = buffer.toString('latin1');
    let pdfDoc: PDFDocument;
    let totalPages: number;
    try {
      pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
      if (pdfDoc.isEncrypted) {
        throw new AiServiceError(
          'E-UPLOAD-003',
          400,
          'Remove the password, then upload again.',
          'Save a copy without password protection and upload again.',
        );
      }
      totalPages = pdfDoc.getPageCount();
    } catch (err) {
      if (err instanceof AiServiceError) throw err;
      if (rawHint.includes('/Encrypt')) {
        throw new AiServiceError(
          'E-UPLOAD-003',
          400,
          'Remove the password, then upload again.',
          'Unlock the PDF before uploading.',
        );
      }
      throw new AiServiceError(
        'E-UPLOAD-004',
        400,
        'Upload a clearer scan or a text version.',
        'Could not read the structure of this PDF.',
      );
    }

    if (totalPages < 1) {
      throw new AiServiceError(
        'E-UPLOAD-004',
        400,
        'Upload a clearer scan or a text version.',
        'This PDF has no pages.',
      );
    }
    if (totalPages > SERVER_CONFIG.MAX_PAGES) {
      throw new AiServiceError(
        'E-UPLOAD-002',
        400,
        'Split the file into smaller parts and upload each.',
        `This PDF has ${totalPages} pages. Keep each file at 100 pages or fewer.`,
      );
    }

    return { fileType, totalPages, fileHash, fileSizeBytes: buffer.length };
  }

  if (fileType === 'docx' || fileType === 'pptx') {
    if (isOle2Encrypted(buffer)) {
      throw new AiServiceError(
        'E-UPLOAD-003',
        400,
        'Remove the password, then upload again.',
        'This Office document is password-protected.',
      );
    }
    if (!isZipHeader(buffer)) {
      throw new AiServiceError(
        'E-UPLOAD-001',
        400,
        'Upload a PDF, DOCX, PPTX or TXT.',
        `The file does not look like a valid ${fileType.toUpperCase()} document.`,
      );
    }

    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new AiServiceError(
        'E-UPLOAD-004',
        400,
        'Upload a clearer scan or a text version.',
        `Could not open this ${fileType.toUpperCase()} archive.`,
      );
    }

    if (fileType === 'docx') {
      const docXml = await zip.file('word/document.xml')?.async('string');
      if (!docXml) {
        throw new AiServiceError(
          'E-UPLOAD-001',
          400,
          'Upload a PDF, DOCX, PPTX or TXT.',
          'Missing Word document body inside DOCX.',
        );
      }
      const { pages, rawTextLength } = extractDocxXmlBlocks(docXml);
      const appXml = await zip.file('docProps/app.xml')?.async('string');
      const appPages = Number(appXml?.match(/<Pages>(\d+)<\/Pages>/i)?.[1] || '0');
      const mediaCount = Object.keys(zip.files).filter((k) => k.startsWith('word/media/')).length;
      const totalPages = Math.max(1, pages.length, appPages > 0 && appPages <= 1000 ? appPages : 0);

      if (rawTextLength === 0 && mediaCount === 0) {
        throw new AiServiceError(
          'E-UPLOAD-004',
          400,
          'Upload a clearer scan or a text version.',
          'This DOCX file has no text or images.',
        );
      }
      if (totalPages > SERVER_CONFIG.MAX_PAGES) {
        throw new AiServiceError(
          'E-UPLOAD-002',
          400,
          'Split the file into smaller parts and upload each.',
          `This DOCX is estimated at ${totalPages} pages (limit is 100).`,
        );
      }
      return { fileType, totalPages, fileHash, fileSizeBytes: buffer.length };
    }

    // PPTX
    const slides = await getOrderedPptxSlides(zip);
    if (slides.length < 1) {
      throw new AiServiceError(
        'E-UPLOAD-004',
        400,
        'Upload a clearer scan or a text version.',
        'No slides found in this PPTX file.',
      );
    }
    if (slides.length > SERVER_CONFIG.MAX_PAGES) {
      throw new AiServiceError(
        'E-UPLOAD-002',
        400,
        'Split the file into smaller parts and upload each.',
        `This presentation has ${slides.length} slides (limit is 100).`,
      );
    }
    return { fileType, totalPages: slides.length, fileHash, fileSizeBytes: buffer.length };
  }

  // TXT
  if (buffer.includes(0)) {
    throw new AiServiceError(
      'E-UPLOAD-001',
      400,
      'Upload a PDF, DOCX, PPTX or TXT.',
      'Binary files are not supported as TXT.',
    );
  }
  const text = buffer.toString('utf-8').trim();
  if (!text) {
    throw new AiServiceError(
      'E-UPLOAD-004',
      400,
      'Upload a clearer scan or a text version.',
      'This text file is empty.',
    );
  }
  const virtualPages = splitTextIntoVirtualPages(text, CHARS_PER_VIRTUAL_PAGE);
  const totalPages = Math.max(1, virtualPages.length);
  if (totalPages > SERVER_CONFIG.MAX_PAGES) {
    throw new AiServiceError(
      'E-UPLOAD-002',
      400,
      'Split the file into smaller parts and upload each.',
      `This text file spans ${totalPages} pages (limit is 100).`,
    );
  }

  return { fileType: 'txt', totalPages, fileHash, fileSizeBytes: buffer.length };
}

interface RawGeminiPageBatch {
  pages?: Array<{
    pageNumber?: number;
    heading?: string;
    text?: string;
  }>;
}

interface RawGeminiOcrResult {
  readable?: boolean;
  heading?: string;
  text?: string;
}

async function readPdfBatchPages(
  pdfDoc: PDFDocument,
  startPage: number,
  endPage: number,
  alreadySliced: boolean,
): Promise<ExtractedPage[]> {
  const count = endPage - startPage + 1;
  const subDoc = await PDFDocument.create();
  const pageIndices = alreadySliced
    ? Array.from({ length: pdfDoc.getPageCount() }, (_, i) => i)
    : Array.from({ length: count }, (_, i) => startPage - 1 + i);

  const copied = await subDoc.copyPages(pdfDoc, pageIndices);
  for (const page of copied) {
    subDoc.addPage(page);
  }
  const subBytes = Buffer.from(await subDoc.save());

  const parts: Part[] = [
    {
      inlineData: {
        mimeType: 'application/pdf',
        data: subBytes.toString('base64'),
      },
    },
    {
      text: `Extract every page of this ${pageIndices.length}-page PDF cleanly. Number pages sequentially from 1 to ${pageIndices.length} in pageNumber. Preserve Urdu script and tables verbatim.`,
    },
  ];

  let batchResult: RawGeminiPageBatch = { pages: [] };
  try {
    batchResult = await callGeminiMultimodalJson<RawGeminiPageBatch>(
      parts,
      MATERIAL_READ_PROMPT.systemInstruction,
      MATERIAL_READ_PROMPT.responseSchema,
    );
  } catch (err) {
    if (err instanceof AiServiceError && err.code === 'AI_KEY_MISSING') {
      throw err;
    }
    console.warn('[MaterialProcessor] Batch PDF extraction fell back to single-page OCR:', err);
  }

  const byRelPage = new Map<number, { heading: string; text: string }>();
  for (const item of batchResult.pages || []) {
    const rel = Number(item.pageNumber || 0);
    if (rel >= 1 && rel <= pageIndices.length) {
      byRelPage.set(rel, {
        heading: String(item.heading || '').trim().slice(0, 160),
        text: String(item.text || '').trim(),
      });
    } else if (rel >= startPage && rel <= endPage) {
      byRelPage.set(rel - startPage + 1, {
        heading: String(item.heading || '').trim().slice(0, 160),
        text: String(item.text || '').trim(),
      });
    }
  }

  const out: ExtractedPage[] = [];
  for (let i = 0; i < pageIndices.length; i++) {
    const actualPage = startPage + i;
    const initial = byRelPage.get(i + 1) || { heading: '', text: '' };

    // Any page returning < 50 chars is treated as scanned: read that page with Gemini vision
    if (initial.text.length < 50) {
      const singleDoc = await PDFDocument.create();
      const [singlePage] = await singleDoc.copyPages(pdfDoc, [pageIndices[i]]);
      singleDoc.addPage(singlePage);
      const singleBytes = Buffer.from(await singleDoc.save());

      try {
        const ocr = await callGeminiMultimodalJson<RawGeminiOcrResult>(
          [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: singleBytes.toString('base64'),
              },
            },
            {
              text: `This is page ${actualPage}. Use vision OCR to transcribe all visible printed or handwritten text (Urdu or English) and tables. If blank or illegible, set readable to false.`,
            },
          ],
          MATERIAL_VISION_OCR_PROMPT.systemInstruction,
          MATERIAL_VISION_OCR_PROMPT.responseSchema,
        );

        const ocrHeading = String(ocr.heading || initial.heading || '').trim();
        const ocrRawText = String(ocr.text || '').trim();
        const isGenericPageLabel = /^page\s*\d+$/i.test(ocrHeading) || /^blank/i.test(ocrHeading);
        const ocrText =
          ocrRawText || (!isGenericPageLabel && ocrHeading.length >= 4 ? ocrHeading : '');

        if (ocr.readable !== false && ocrText.length >= 5) {
          out.push({
            pageNumber: actualPage,
            heading: (ocrHeading && !/^blank/i.test(ocrHeading) ? ocrHeading : `Page ${actualPage}`).slice(0, 160),
            text: ocrText,
            unreadable: false,
          });
          continue;
        }
      } catch {
        // Fall back gracefully on upstream AI errors without halting upload
      }

      if (initial.text.length >= 10) {
        out.push({
          pageNumber: actualPage,
          heading: initial.heading || `Page ${actualPage}`,
          text: initial.text,
          unreadable: false,
        });
      } else {
        out.push({
          pageNumber: actualPage,
          heading: initial.heading || `Page ${actualPage}`,
          text: '',
          unreadable: true,
        });
      }
    } else {
      out.push({
        pageNumber: actualPage,
        heading: initial.heading || `Page ${actualPage}`,
        text: initial.text,
        unreadable: false,
      });
    }
  }

  return out;
}

async function readDocxBatchPages(
  buffer: Buffer,
  startPage: number,
  endPage: number,
): Promise<ExtractedPage[]> {
  const zip = await JSZip.loadAsync(buffer);
  const docXml = (await zip.file('word/document.xml')?.async('string')) || '';
  const { pages: rawVirtualPages } = extractDocxXmlBlocks(docXml);
  const totalPages = Math.max(1, rawVirtualPages.length);

  // Collect embedded images in word/media/ in case pages are image-only scans
  const mediaFiles = Object.keys(zip.files)
    .filter((name) => name.startsWith('word/media/') && guessImageMime(name) !== null)
    .sort();

  // For compact DOCX <= 10 pages requested in a single range, use native inlineData first
  if (totalPages <= 10 && startPage === 1 && endPage === totalPages && buffer.length <= 4 * 1024 * 1024) {
    try {
      const nativeRes = await callGeminiMultimodalJson<RawGeminiPageBatch>(
        [
          {
            inlineData: {
              mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              data: buffer.toString('base64'),
            },
          },
          {
            text: `Extract the text of this DOCX document organized cleanly into pages 1 to ${totalPages}. Preserve Urdu script and tables verbatim.`,
          },
        ],
        MATERIAL_READ_PROMPT.systemInstruction,
        MATERIAL_READ_PROMPT.responseSchema,
      );
      if (nativeRes.pages && nativeRes.pages.length > 0) {
        const joined = nativeRes.pages.map((p) => String(p.text || '').trim()).join('\n');
        if (joined.length >= 20) {
          return nativeRes.pages.map((p, idx) => ({
            pageNumber: Number(p.pageNumber || idx + 1),
            heading: String(p.heading || `Section ${idx + 1}`).slice(0, 160),
            text: String(p.text || '').trim(),
            unreadable: String(p.text || '').trim().length < 10,
          }));
        }
      }
    } catch {
      // Fallback cleanly to OOXML + embedded media reading below
    }
  }

  const slicePages: Array<{ pageNumber: number; rawText: string }> = [];
  for (let p = startPage; p <= endPage; p++) {
    slicePages.push({
      pageNumber: p,
      rawText: rawVirtualPages[p - 1] || '',
    });
  }

  const parts: Part[] = [
    {
      text: `<DOCUMENT_PAGES>\n${slicePages
        .map((sp) => `--- PAGE ${sp.pageNumber} ---\n${sp.rawText}`)
        .join('\n\n')}\n</DOCUMENT_PAGES>\nReturn the cleaned pages ${startPage} to ${endPage} with exact pageNumber, inferred chapter/section heading, and verbatim text preserving Urdu and tables.`,
    },
  ];

  // Attach up to 4 embedded images for vision reading if text is sparse
  const totalRawChars = slicePages.reduce((sum, sp) => sum + sp.rawText.length, 0);
  if (totalRawChars < 100 * slicePages.length && mediaFiles.length > 0) {
    for (const imgPath of mediaFiles.slice(0, 4)) {
      const mimeType = guessImageMime(imgPath);
      const imgBuf = await zip.file(imgPath)?.async('nodebuffer');
      if (mimeType && imgBuf && imgBuf.length < 3 * 1024 * 1024) {
        parts.push({ inlineData: { mimeType, data: imgBuf.toString('base64') } });
      }
    }
  }

  let res: RawGeminiPageBatch = { pages: [] };
  try {
    res = await callGeminiMultimodalJson<RawGeminiPageBatch>(
      parts,
      MATERIAL_READ_PROMPT.systemInstruction,
      MATERIAL_READ_PROMPT.responseSchema,
    );
  } catch (err) {
    if (err instanceof AiServiceError && err.code === 'AI_KEY_MISSING') {
      throw err;
    }
    console.warn('[MaterialProcessor] DOCX AI formatting fell back to extracted OOXML text:', err);
  }

  const byPage = new Map<number, { heading: string; text: string }>();
  for (const item of res.pages || []) {
    const num = Number(item.pageNumber || 0);
    if (num >= startPage && num <= endPage) {
      byPage.set(num, {
        heading: String(item.heading || '').trim().slice(0, 160),
        text: String(item.text || '').trim(),
      });
    }
  }

  const results: ExtractedPage[] = [];
  for (const sp of slicePages) {
    const extracted = byPage.get(sp.pageNumber);
    const text = (extracted?.text || sp.rawText).trim();
    const firstLine = text.split('\n').map((l) => l.trim()).find((l) => l.length >= 3 && l.length <= 120);
    const heading = extracted?.heading || firstLine || `Section ${sp.pageNumber}`;
    results.push({
      pageNumber: sp.pageNumber,
      heading: heading.slice(0, 160),
      text,
      unreadable: text.length < 10,
    });
  }
  return results;
}

async function readPptxBatchSlides(
  buffer: Buffer,
  startPage: number,
  endPage: number,
): Promise<ExtractedPage[]> {
  const zip = await JSZip.loadAsync(buffer);
  const orderedSlides = await getOrderedPptxSlides(zip);
  const targetSlides = orderedSlides.filter(
    (s) => s.slideNumber >= startPage && s.slideNumber <= endPage,
  );

  const rawSlides: Array<{ pageNumber: number; rawText: string; imagePaths: string[] }> = [];

  for (const slide of targetSlides) {
    const slideXml = (await zip.file(slide.slidePath)?.async('string')) || '';
    const slideName = slide.slidePath.split('/').pop() || '';
    const relsPath = `ppt/slides/_rels/${slideName}.rels`;
    const relsXml = await zip.file(relsPath)?.async('string');

    let notesXml: string | undefined;
    const imagePaths: string[] = [];

    if (relsXml) {
      for (const m of relsXml.matchAll(/<Relationship\b[^>]*Type="([^"]+)"[^>]*Target="([^"]+)"/g)) {
        const type = m[1];
        const target = m[2];
        const normalized = target.replace(/^\.\.\//, 'ppt/').replace(/^\/+/, '');
        const fullTarget = normalized.startsWith('ppt/') ? normalized : `ppt/slides/${normalized}`;
        if (type.includes('notesSlide')) {
          notesXml = await zip.file(fullTarget)?.async('string');
        } else if (type.includes('/image') && guessImageMime(fullTarget)) {
          imagePaths.push(fullTarget);
        }
      }
    }

    rawSlides.push({
      pageNumber: slide.slideNumber,
      rawText: extractPptxSlideText(slideXml, notesXml),
      imagePaths,
    });
  }

  const parts: Part[] = [
    {
      text: `<PRESENTATION_SLIDES>\n${rawSlides
        .map((sl) => `--- SLIDE ${sl.pageNumber} ---\n${sl.rawText || '(no XML text — inspect attached slide image if present)'}`)
        .join('\n\n')}\n</PRESENTATION_SLIDES>\nExtract slides ${startPage} to ${endPage} with pageNumber equal to slide number, slide heading, and verbatim text including Urdu script, tables, and any text visible in attached slide images.`,
    },
  ];

  // Attach embedded slide images (up to 6 per batch) so Gemini Vision reads diagram/image text too
  let attachedImages = 0;
  for (const sl of rawSlides) {
    for (const imgPath of sl.imagePaths) {
      if (attachedImages >= 6) break;
      const mimeType = guessImageMime(imgPath);
      const imgBuf = await zip.file(imgPath)?.async('nodebuffer');
      if (mimeType && imgBuf && imgBuf.length < 3 * 1024 * 1024) {
        parts.push({ inlineData: { mimeType, data: imgBuf.toString('base64') } });
        attachedImages++;
      }
    }
  }

  let res: RawGeminiPageBatch = { pages: [] };
  try {
    res = await callGeminiMultimodalJson<RawGeminiPageBatch>(
      parts,
      MATERIAL_READ_PROMPT.systemInstruction,
      MATERIAL_READ_PROMPT.responseSchema,
    );
  } catch (err) {
    if (err instanceof AiServiceError && err.code === 'AI_KEY_MISSING') {
      throw err;
    }
    console.warn('[MaterialProcessor] PPTX AI extraction fell back to XML slide text:', err);
  }

  const byPage = new Map<number, { heading: string; text: string }>();
  for (const item of res.pages || []) {
    const num = Number(item.pageNumber || 0);
    if (num >= startPage && num <= endPage) {
      byPage.set(num, {
        heading: String(item.heading || '').trim().slice(0, 160),
        text: String(item.text || '').trim(),
      });
    }
  }

  const results: ExtractedPage[] = [];
  for (const sl of rawSlides) {
    const extracted = byPage.get(sl.pageNumber);
    let text = (extracted?.text || sl.rawText).trim();
    const firstLine = text.split('\n').map((l) => l.trim()).find((l) => l.length >= 3 && l.length <= 120);
    let heading = extracted?.heading || firstLine || `Slide ${sl.pageNumber}`;

    // If < 50 chars and slide has images, run dedicated single-slide vision OCR
    if (text.length < 50 && sl.imagePaths.length > 0) {
      const imgParts: Part[] = [];
      for (const imgPath of sl.imagePaths.slice(0, 3)) {
        const mimeType = guessImageMime(imgPath);
        const imgBuf = await zip.file(imgPath)?.async('nodebuffer');
        if (mimeType && imgBuf && imgBuf.length < 3 * 1024 * 1024) {
          imgParts.push({ inlineData: { mimeType, data: imgBuf.toString('base64') } });
        }
      }
      if (imgParts.length > 0) {
        imgParts.push({ text: `Transcribe all text in Slide ${sl.pageNumber} image(s) verbatim.` });
        try {
          const ocr = await callGeminiMultimodalJson<RawGeminiOcrResult>(
            imgParts,
            MATERIAL_VISION_OCR_PROMPT.systemInstruction,
            MATERIAL_VISION_OCR_PROMPT.responseSchema,
          );
          if (ocr.readable !== false && ocr.text && ocr.text.trim().length > text.length) {
            text = `${text ? `${text}\n` : ''}${ocr.text.trim()}`.trim();
            if (ocr.heading) heading = ocr.heading.slice(0, 160);
          }
        } catch {
          // Keep original text if OCR fails on single slide
        }
      }
    }

    results.push({
      pageNumber: sl.pageNumber,
      heading,
      text,
      unreadable: text.length < 10,
    });
  }

  return results;
}

async function readTxtBatchPages(
  buffer: Buffer,
  startPage: number,
  endPage: number,
): Promise<ExtractedPage[]> {
  const fullText = buffer.toString('utf-8');
  const virtualPages = splitTextIntoVirtualPages(fullText, CHARS_PER_VIRTUAL_PAGE);
  const slicePages: Array<{ pageNumber: number; rawText: string }> = [];
  for (let p = startPage; p <= endPage; p++) {
    slicePages.push({ pageNumber: p, rawText: virtualPages[p - 1] || '' });
  }

  let res: RawGeminiPageBatch = { pages: [] };
  try {
    res = await callGeminiMultimodalJson<RawGeminiPageBatch>(
      [
        {
          text: `<TEXT_PAGES>\n${slicePages
            .map((sp) => `--- PAGE ${sp.pageNumber} ---\n${sp.rawText}`)
            .join('\n\n')}\n</TEXT_PAGES>\nIdentify the heading for each page and preserve the text (including Urdu script and any tables) verbatim for pages ${startPage} to ${endPage}.`,
        },
      ],
      MATERIAL_READ_PROMPT.systemInstruction,
      MATERIAL_READ_PROMPT.responseSchema,
    );
  } catch (err) {
    if (err instanceof AiServiceError && err.code === 'AI_KEY_MISSING') {
      throw err;
    }
    console.warn('[MaterialProcessor] TXT AI heading call fell back to UTF-8 text:', err);
  }

  const byPage = new Map<number, { heading: string; text: string }>();
  for (const item of res.pages || []) {
    const num = Number(item.pageNumber || 0);
    if (num >= startPage && num <= endPage) {
      byPage.set(num, {
        heading: String(item.heading || '').trim().slice(0, 160),
        text: String(item.text || '').trim(),
      });
    }
  }

  return slicePages.map((sp) => {
    const extracted = byPage.get(sp.pageNumber);
    const text = (extracted?.text || sp.rawText).trim();
    const firstLine = text.split('\n').map((l) => l.trim()).find((l) => l.length >= 3 && l.length <= 120);
    return {
      pageNumber: sp.pageNumber,
      heading: (extracted?.heading || firstLine || `Section ${sp.pageNumber}`).slice(0, 160),
      text,
      unreadable: text.length < 10,
    };
  });
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

function getOverlapSuffix(text: string, maxChars = CHUNK_OVERLAP_CHARS): string {
  if (text.length <= maxChars) return text;
  const tail = text.slice(text.length - maxChars);
  const firstSpace = tail.indexOf(' ');
  return firstSpace > 0 && firstSpace < tail.length - 20 ? tail.slice(firstSpace + 1) : tail;
}

function splitOversizedParagraph(para: string, maxBytes: number): string[] {
  if (byteLength(para) <= maxBytes) return [para];
  const pieces: string[] = [];
  let remaining = para;
  while (byteLength(remaining) > maxBytes) {
    // Binary-safe char slice
    let cut = Math.min(remaining.length, Math.floor(maxBytes * 0.75));
    while (cut > 100 && byteLength(remaining.slice(0, cut)) > maxBytes) {
      cut = Math.floor(cut * 0.85);
    }
    const boundary = Math.max(
      remaining.lastIndexOf('۔', cut),
      remaining.lastIndexOf('.', cut),
      remaining.lastIndexOf('\n', cut),
      remaining.lastIndexOf(' ', cut),
    );
    const actualCut = boundary > cut * 0.4 ? boundary + 1 : cut;
    pieces.push(remaining.slice(0, actualCut).trim());
    remaining = remaining.slice(actualCut).trim();
  }
  if (remaining.trim()) pieces.push(remaining.trim());
  return pieces;
}

/**
 * Heading-aware chunker:
 * - Target ~800 tokens (~3200 bytes UTF-8) per chunk, hard cap < 3500 bytes so doc with 512-dim embedding stays < 8 KB.
 * - ~100 tokens (~380 chars) overlap within the SAME heading.
 * - NEVER crosses a heading boundary (flushes immediately with zero overlap when heading changes).
 */
export function chunkExtractedPages(pages: ExtractedPage[]): Array<{ page: number; heading: string; text: string }> {
  const chunks: Array<{ page: number; heading: string; text: string }> = [];
  let currentHeading = '';
  let currentText = '';
  let currentPage = 1;

  const flush = () => {
    const trimmed = currentText.trim();
    if (trimmed) {
      chunks.push({
        page: currentPage,
        heading: currentHeading.slice(0, 200),
        text: trimmed,
      });
    }
    currentText = '';
  };

  for (const page of pages) {
    if (page.unreadable || !page.text.trim()) {
      continue;
    }

    const pageHeading = (page.heading || currentHeading || `Page ${page.pageNumber}`).trim().slice(0, 200);
    const headingChanged =
      currentHeading !== '' &&
      pageHeading.toLowerCase() !== currentHeading.toLowerCase();

    if (headingChanged && currentText.trim()) {
      // Never cross a heading boundary: flush with NO overlap
      flush();
      currentPage = page.pageNumber;
    }

    if (!currentText) {
      currentPage = page.pageNumber;
    }
    currentHeading = pageHeading;

    const rawParagraphs = page.text
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const rawPara of rawParagraphs) {
      const subParts = splitOversizedParagraph(rawPara, CHUNK_TARGET_BYTES);
      for (const part of subParts) {
        const candidate = currentText ? `${currentText}\n\n${part}` : part;
        if (byteLength(candidate) <= CHUNK_TARGET_BYTES) {
          if (!currentText) currentPage = page.pageNumber;
          currentText = candidate;
        } else {
          // Flush current chunk and carry overlap ONLY within same heading
          const previousText = currentText;
          flush();
          const overlap = getOverlapSuffix(previousText);
          const withOverlap = overlap ? `${overlap}\n\n${part}` : part;
          currentPage = page.pageNumber;
          if (byteLength(withOverlap) <= CHUNK_MAX_BYTES) {
            currentText = withOverlap;
          } else {
            currentText = part;
          }
        }
      }
    }
  }

  flush();
  return chunks;
}

export async function processDocumentPageRange(
  buffer: Buffer,
  fileName: string,
  startPage: number,
  endPage: number,
  alreadySliced = false,
): Promise<ProcessRangeResult> {
  const fileType = getExtension(fileName);
  if (!fileType) {
    throw new AiServiceError(
      'E-UPLOAD-001',
      400,
      'Upload a PDF, DOCX, PPTX or TXT.',
      'Save your file as PDF, DOCX, PPTX, or TXT.',
    );
  }

  let pages: ExtractedPage[];

  if (fileType === 'pdf') {
    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    if (pdfDoc.isEncrypted) {
      throw new AiServiceError(
        'E-UPLOAD-003',
        400,
        'Remove the password, then upload again.',
        'Unlock the PDF before uploading.',
      );
    }
    pages = await readPdfBatchPages(pdfDoc, startPage, endPage, alreadySliced);
  } else if (fileType === 'docx') {
    pages = await readDocxBatchPages(buffer, startPage, endPage);
  } else if (fileType === 'pptx') {
    pages = await readPptxBatchSlides(buffer, startPage, endPage);
  } else {
    pages = await readTxtBatchPages(buffer, startPage, endPage);
  }

  const unreadablePages = pages.filter((p) => p.unreadable).map((p) => p.pageNumber);
  const pagesReadCount = pages.filter((p) => !p.unreadable).length;
  const rawChunks = chunkExtractedPages(pages);

  let embeddings: number[][] = [];
  if (rawChunks.length > 0) {
    try {
      embeddings = await embedTexts(
        rawChunks.map((c) => `${c.heading ? `${c.heading}: ` : ''}${c.text}`),
        'RETRIEVAL_DOCUMENT',
      );
    } catch (err) {
      console.warn('[MaterialProcessor] Embedding unavailable; saving chunks with lexical retrieval:', err);
      embeddings = [];
    }
  }

  const chunks: MaterialChunkOutput[] = rawChunks.map((c, idx) => ({
    page: c.page,
    heading: c.heading,
    text: c.text,
    embedding: embeddings[idx] || [],
  }));

  return {
    startPage,
    endPage,
    pages,
    pagesReadCount,
    unreadablePages,
    chunks,
  };
}
