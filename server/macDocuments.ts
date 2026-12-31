import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Runs JavaScript for Automation, which gives access to macOS PDF and text recognition without installing anything. */
async function runJxa(script: string, args: string[], timeout: number): Promise<string> {
  const { stdout } = await execFileAsync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, ...args], {
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.trim();
}

const PDF_SCRIPT = `
ObjC.import('PDFKit'); ObjC.import('AppKit');
function run(argv) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (doc.isNil()) return JSON.stringify({ error: 'No es un PDF válido.' });
  if (doc.isLocked) return JSON.stringify({ error: 'El PDF está protegido con contraseña.' });
  const total = Number(doc.pageCount), first = Number(argv[1]), last = Math.min(total, Number(argv[2]));
  const outDir = argv[3], images = Number(argv[4]), pages = [], files = [];
  for (let n = first; n <= last; n++) {
    const page = doc.pageAtIndex(n - 1);
    const text = page.string;
    pages.push({ page: n, text: text.isNil() ? '' : text.js });
    if (files.length < images) {
      const box = page.boundsForBox(1), scale = 1500 / Math.max(box.size.width, box.size.height);
      const image = page.thumbnailOfSizeForBox($.NSMakeSize(box.size.width * scale, box.size.height * scale), 1);
      const rep = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation);
      const file = outDir + '/page-' + n + '.png';
      rep.representationUsingTypeProperties(4, $({})).writeToFileAtomically(file, true);
      files.push(file);
    }
  }
  return JSON.stringify({ total: total, pages: pages, files: files });
}`;

export interface PdfContent {
  total: number;
  pages: { page: number; text: string }[];
  files: string[];
}

export async function readPdfPages(file: string, first: number, last: number, imageDir: string, images: number): Promise<PdfContent> {
  const out = JSON.parse(await runJxa(PDF_SCRIPT, [file, String(first), String(last), imageDir, String(images)], 60_000)) as
    | PdfContent
    | { error: string };
  if ('error' in out) throw new Error(out.error);
  return out;
}

const OCR_SCRIPT = `
ObjC.import('Vision');
function run(argv) {
  return JSON.stringify(argv.map(function (file) {
    const request = $.VNRecognizeTextRequest.alloc.init;
    request.recognitionLevel = 0;
    request.automaticallyDetectsLanguage = true;
    const handler = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(file), $({}));
    handler.performRequestsError($([request]), null);
    const lines = [], results = request.results;
    if (!results.isNil()) for (let i = 0; i < results.count; i++) {
      lines.push(results.objectAtIndex(i).topCandidates(1).objectAtIndex(0).string.js);
    }
    return lines.join('\\n');
  }));
}`;

/** Text in images. The first run after a restart can take up to a minute while macOS loads its model. */
export async function recognizeText(files: string[]): Promise<string[]> {
  if (files.length === 0) return [];
  return JSON.parse(await runJxa(OCR_SCRIPT, files, 150_000)) as string[];
}

/** Plain text of .doc, .rtf, .odt and other formats that TextEdit can open. */
export async function convertToText(file: string): Promise<string> {
  const { stdout } = await execFileAsync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file], {
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

export function looksBinary(file: string): boolean {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(8000);
    return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).includes(0);
  } finally {
    fs.closeSync(fd);
  }
}

const EMBED_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/** Embeds local images as data so a document renders without giving the page access to files. */
export function inlineLocalImages(html: string, baseDir: string, isAllowed: (file: string) => boolean): string {
  return html.replace(/(<img\b[^>]*?\ssrc=)(["'])(?!https?:|data:)([^"']+)\2/gi, (whole, start: string, quote: string, src: string) => {
    let file: string;
    try {
      file = path.resolve(baseDir, decodeURIComponent(src.replace(/^file:\/\//i, '')));
    } catch {
      return whole;
    }
    const type = EMBED_TYPES[path.extname(file).toLowerCase()];
    if (!type || !fs.existsSync(file) || !isAllowed(file)) return whole;
    return `${start}${quote}data:${type};base64,${fs.readFileSync(file).toString('base64')}${quote}`;
  });
}
