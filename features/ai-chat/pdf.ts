import { extractText } from 'unpdf';

export interface ParsedDocumentPage {
  pageNumber: number;
  text: string;
}

export interface ParsedDocument {
  filename: string;
  mediaType: string;
  totalPages: number;
  totalChars: number;
  pages: ParsedDocumentPage[];
  fullText: string;
}

/**
 * Parse PDF (via `unpdf` serverless PDF.js build, MV3 CSP-safe) or plain text / Markdown / code files
 * into page-indexed text suitable for ChatPDF grounding with `[P<n>]` citations.
 */
export async function parseDocumentFile(file: File): Promise<ParsedDocument> {
  const isPdf =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    const buffer = await file.arrayBuffer();
    const { totalPages, text } = await extractText(new Uint8Array(buffer), {
      mergePages: false,
    });

    const pages: ParsedDocumentPage[] = text.map((pageText, idx) => ({
      pageNumber: idx + 1,
      text: pageText.trim(),
    }));

    const fullText = pages
      .filter((p) => p.text.length > 0)
      .map((p) => `[P${p.pageNumber}]\n${p.text}`)
      .join('\n\n');

    return {
      filename: file.name,
      mediaType: 'application/pdf',
      totalPages,
      totalChars: fullText.length,
      pages,
      fullText,
    };
  }

  const rawText = (await file.text()).trim();
  const chunkSize = 3000;
  const pages: ParsedDocumentPage[] = [];
  for (let i = 0; i < rawText.length; i += chunkSize) {
    pages.push({
      pageNumber: pages.length + 1,
      text: rawText.slice(i, i + chunkSize),
    });
  }
  if (pages.length === 0) {
    pages.push({ pageNumber: 1, text: '' });
  }

  return {
    filename: file.name,
    mediaType: file.type || 'text/plain',
    totalPages: pages.length,
    totalChars: rawText.length,
    pages,
    fullText: rawText,
  };
}
