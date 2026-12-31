import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { convertToText, looksBinary, readPdfPages, recognizeText } from './macDocuments.ts';

const execFileAsync = promisify(execFile);

export interface MultimodalReadResult {
  text: string;
  imageDataUrls?: string[];
}

const IMAGE_EXTS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.bmp': 'image/bmp',
};
/** Formats that models accept directly; the rest are converted to JPEG. */
const MODEL_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function fileToDataUrl(filePath: string, mime: string): string {
  const buf = fs.readFileSync(filePath);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export async function readImageForVision(filePath: string, ocr = false): Promise<MultimodalReadResult> {
  const ext = path.extname(filePath).toLowerCase();
  const mime = IMAGE_EXTS[ext] || 'image/png';
  const stat = fs.statSync(filePath);

  let targetPath = filePath;
  let cleanupPath: string | null = null;
  let targetMime = mime;

  // Resize very large images with macOS sips so VLMs (local oMLX & cloud) stay fast
  if ((stat.size > 1_800_000 || !MODEL_IMAGE_TYPES.has(mime)) && process.platform === 'darwin') {
    const tmpOut = path.join(os.tmpdir(), `thyratron-img-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
    try {
      await execFileAsync('sips', ['-Z', '1600', '-s', 'format', 'jpeg', '-s', 'formatOptions', '82', filePath, '--out', tmpOut]);
      if (fs.existsSync(tmpOut)) {
        targetPath = tmpOut;
        cleanupPath = tmpOut;
        targetMime = 'image/jpeg';
      }
    } catch {}
  }

  let dims = '';
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath]);
      const w = stdout.match(/pixelWidth:\s*(\d+)/)?.[1];
      const h = stdout.match(/pixelHeight:\s*(\d+)/)?.[1];
      if (w && h) dims = `${w}x${h}px`;
    } catch {}
  }

  const dataUrl = fileToDataUrl(targetPath, targetMime);
  if (cleanupPath) {
    try {
      fs.unlinkSync(cleanupPath);
    } catch {}
  }

  const found = ocr ? (await recognizeText([filePath]))[0] : '';
  return {
    text: `Imagen cargada: ${filePath} (${dims || mime}, ${(stat.size / 1024).toFixed(1)} KB). La imagen se ha adjuntado directamente a tu visión multimodal para que la inspecciones.${
      ocr ? `\n\nTexto reconocido:\n${found || '(ninguno)'}` : ''
    }`,
    imageDataUrls: [dataUrl],
  };
}

export async function readSpreadsheetFile(
  filePath: string,
  opts?: { sheetIndex?: number; maxRows?: number },
): Promise<MultimodalReadResult> {
  const sheetIndex = opts?.sheetIndex || 1;
  const maxRows = opts?.maxRows || 120;
  const py = `
import sys, zipfile, xml.etree.ElementTree as ET, re

path = sys.argv[1]
sheet_idx = int(sys.argv[2])
max_rows = int(sys.argv[3])

with zipfile.ZipFile(path, 'r') as z:
    names = z.namelist()
    ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    sheets = []
    if 'xl/workbook.xml' in names:
        wb = ET.fromstring(z.read('xl/workbook.xml'))
        for s in wb.findall('.//m:sheets/m:sheet', ns):
            sheets.append(s.attrib.get('name', 'Sheet'))
    shared = []
    if 'xl/sharedStrings.xml' in names:
        ss = ET.fromstring(z.read('xl/sharedStrings.xml'))
        for si in ss.findall('.//m:si', ns):
            texts = [t.text or '' for t in si.findall('.//m:t', ns)]
            shared.append(''.join(texts))
    sheet_files = sorted(
        [n for n in names if re.match(r'^xl/worksheets/sheet\\d+\\.xml$', n)],
        key=lambda x: int(re.search(r'(\\d+)', x).group(1))
    )
    if not sheet_files:
        print("No se encontraron hojas en el libro XLSX.")
        sys.exit(0)
    idx = max(0, min(len(sheet_files) - 1, sheet_idx - 1))
    target = sheet_files[idx]
    sheet_name = sheets[idx] if idx < len(sheets) else target
    print(f"Libro: {path}")
    print(f"Hojas ({len(sheet_files)}): " + ", ".join(f"{i+1}:{sheets[i] if i < len(sheets) else f'Sheet{i+1}'}" for i in range(len(sheet_files))))
    print(f"Mostrando hoja {idx+1}: {sheet_name}\\n")
    root = ET.fromstring(z.read(target))
    rows_out = []
    for r_i, row in enumerate(root.findall('.//m:sheetData/m:row', ns)):
        if r_i >= max_rows:
            rows_out.append(f"... (truncado a {max_rows} filas)")
            break
        vals = []
        for c in row.findall('m:c', ns):
            col = 0
            for ch in re.match(r'[A-Z]*', c.attrib.get('r', '')).group(0):
                col = col * 26 + ord(ch) - 64
            while col and len(vals) < col - 1:
                vals.append('')
            t = c.attrib.get('t')
            v_el = c.find('m:v', ns)
            is_el = c.find('m:is/m:t', ns)
            if t == 's' and v_el is not None and v_el.text is not None:
                si = int(v_el.text)
                vals.append(shared[si] if si < len(shared) else v_el.text)
            elif is_el is not None and is_el.text is not None:
                vals.append(is_el.text)
            elif v_el is not None and v_el.text is not None:
                vals.append(v_el.text)
            else:
                vals.append('')
        rows_out.append(" | ".join(v.replace('\\n', ' ').strip() for v in vals))
    print("\\n".join(rows_out))
`;
  const { stdout } = await execFileAsync('python3', ['-c', py, filePath, String(sheetIndex), String(maxRows)], {
    maxBuffer: 6 * 1024 * 1024,
  });
  return { text: stdout.slice(0, 20_000) };
}

export async function readOfficeDocument(filePath: string): Promise<MultimodalReadResult> {
  const ext = path.extname(filePath).toLowerCase();
  const py =
    ext === '.pptx'
      ? `
import sys, zipfile, xml.etree.ElementTree as ET, re
path = sys.argv[1]
with zipfile.ZipFile(path, 'r') as z:
    slides = sorted(
        [n for n in z.namelist() if re.match(r'^ppt/slides/slide\\d+\\.xml$', n)],
        key=lambda x: int(re.search(r'(\\d+)', x).group(1))
    )
    print(f"Presentación PPTX: {path} ({len(slides)} diapositivas)\\n")
    for i, sl in enumerate(slides[:40]):
        root = ET.fromstring(z.read(sl))
        texts = [el.text.strip() for el in root.iter() if el.tag.endswith('}t') and el.text and el.text.strip()]
        print(f"--- Diapositiva {i+1} ---")
        print("\\n".join(texts))
        print()
`
      : `
import sys, zipfile, xml.etree.ElementTree as ET
path = sys.argv[1]
with zipfile.ZipFile(path, 'r') as z:
    doc = 'word/document.xml' if 'word/document.xml' in z.namelist() else 'content.xml'
    root = ET.fromstring(z.read(doc))
    paras = []
    for p in root.iter():
        if p.tag.endswith('}p'):
            texts = [el.text for el in p.iter() if el.tag.endswith('}t') and el.text]
            line = ''.join(texts).strip()
            if line:
                paras.append(line)
    print(f"Documento: {path} ({len(paras)} párrafos)\\n")
    print("\\n\\n".join(paras))
`;
  const { stdout } = await execFileAsync('python3', ['-c', py, filePath], { maxBuffer: 6 * 1024 * 1024 });
  return { text: stdout.slice(0, 20_000) };
}

export async function readPdfFile(
  filePath: string,
  opts?: { startPage?: number; endPage?: number; includeImages?: boolean; ocr?: boolean },
): Promise<MultimodalReadResult> {
  const startPage = Math.max(1, opts?.startPage || 1);
  const endPage = Math.max(startPage, opts?.endPage || startPage + 9);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thyratron-pdf-'));
  try {
    let pdf = await readPdfPages(filePath, startPage, endPage, tmpDir, opts?.includeImages || opts?.ocr ? 4 : 0);
    const isScan = pdf.pages.length > 0 && pdf.pages.every((p) => p.text.trim().length < 20);
    if (isScan && pdf.files.length === 0) pdf = await readPdfPages(filePath, startPage, endPage, tmpDir, 4);
    if (opts?.ocr) {
      const texts = await recognizeText(pdf.files);
      texts.forEach((text, i) => {
        pdf.pages[i].text = text;
      });
    }
    const body = pdf.pages.map((p) => `=== Página ${p.page}/${pdf.total} ===\n${p.text.trim() || '(sin texto)'}`).join('\n\n');
    const notes = [
      isScan && !opts?.ocr
        ? 'Es un PDF escaneado: se adjuntan las primeras páginas como imagen. Si no puedes verlas, repite con Ocr: true.'
        : '',
      opts?.ocr && pdf.pages.length > pdf.files.length
        ? `El reconocimiento de texto cubre ${pdf.files.length} páginas por llamada; continúa con StartPage: ${startPage + pdf.files.length}.`
        : '',
      body.length > 18_000 ? 'Texto recortado: pide menos páginas por llamada.' : '',
      pdf.total > endPage ? `Quedan páginas: continúa con StartPage: ${endPage + 1}.` : '',
    ].filter(Boolean);
    return {
      text: `PDF ${filePath} (${pdf.total} páginas):\n\n${body.slice(0, 18_000)}${notes.length ? `\n\n${notes.join('\n')}` : ''}`,
      imageDataUrls: pdf.files.length > 0 ? pdf.files.map((file) => fileToDataUrl(file, 'image/png')) : undefined,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function readMediaFile(filePath: string): Promise<MultimodalReadResult> {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const isVideo = ['.mp4', '.mov', '.webm', '.mkv'].includes(ext);

  let metaText = `Archivo multimedia: ${filePath} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)\n`;
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('mdls', [
        '-name',
        'kMDItemDurationSeconds',
        '-name',
        'kMDItemPixelWidth',
        '-name',
        'kMDItemPixelHeight',
        '-name',
        'kMDItemCodecs',
        filePath,
      ]);
      metaText += stdout.trim() + '\n';
    } catch {}
  }

  const imageDataUrls: string[] = [];
  if (isVideo) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thyratron-vid-'));
    try {
      // Sample up to 3 frames if ffmpeg is available
      await execFileAsync(
        'ffmpeg',
        ['-y', '-i', filePath, '-vf', 'fps=1/5,scale=1024:-1', '-vframes', '3', path.join(tmpDir, 'frame_%02d.jpg')],
        { timeout: 15_000 },
      );
      const frames = fs
        .readdirSync(tmpDir)
        .filter((f) => f.endsWith('.jpg'))
        .sort()
        .slice(0, 3);
      for (const f of frames) {
        imageDataUrls.push(fileToDataUrl(path.join(tmpDir, f), 'image/jpeg'));
      }
      if (frames.length > 0) {
        metaText += `Se extrajeron ${frames.length} fotograma(s) clave para inspección visual multimodal.`;
      }
    } catch {
      // Fallback: macOS QuickLook thumbnail of video
      if (process.platform === 'darwin') {
        try {
          await execFileAsync('qlmanage', ['-t', '-s', '1200', '-o', tmpDir, filePath], { timeout: 10_000 });
          const png = fs.readdirSync(tmpDir).find((f) => f.endsWith('.png'));
          if (png) {
            imageDataUrls.push(fileToDataUrl(path.join(tmpDir, png), 'image/png'));
            metaText += 'Se extrajo miniatura visual del vídeo para inspección multimodal.';
          }
        } catch {}
      }
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  return {
    text: metaText,
    imageDataUrls: imageDataUrls.length > 0 ? imageDataUrls : undefined,
  };
}

export async function readAnyFileMultimodal(
  resolvedPath: string,
  opts?: { startLine?: number; endLine?: number; startPage?: number; endPage?: number; sheetIndex?: number; includeImages?: boolean; ocr?: boolean },
): Promise<MultimodalReadResult> {
  const ext = path.extname(resolvedPath).toLowerCase();
  if (IMAGE_EXTS[ext]) {
    return readImageForVision(resolvedPath, opts?.ocr);
  }
  if (ext === '.pdf') {
    return readPdfFile(resolvedPath, {
      startPage: opts?.startPage,
      endPage: opts?.endPage,
      includeImages: opts?.includeImages,
      ocr: opts?.ocr,
    });
  }
  if (ext === '.xlsx' || ext === '.xlsm') {
    return readSpreadsheetFile(resolvedPath, { sheetIndex: opts?.sheetIndex });
  }
  if (['.doc', '.rtf', '.odt', '.webarchive'].includes(ext)) {
    return { text: `Documento: ${resolvedPath}\n\n${(await convertToText(resolvedPath)).slice(0, 20_000)}` };
  }
  if (ext === '.docx' || ext === '.pptx') {
    return readOfficeDocument(resolvedPath);
  }
  if (['.mp4', '.mov', '.webm', '.mkv', '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(ext)) {
    return readMediaFile(resolvedPath);
  }

  const stat = fs.statSync(resolvedPath);
  if (stat.size > 5 * 1024 * 1024) throw new Error('El archivo supera el límite de 5 MB.');
  if (looksBinary(resolvedPath)) {
    throw new Error(`No se puede leer ${path.basename(resolvedPath)} como texto. Conviértelo antes a un formato compatible con run_command.`);
  }
  const lines = fs.readFileSync(resolvedPath, 'utf-8').split('\n');
  const start = Math.max(1, opts?.startLine || 1);
  const end = Math.min(lines.length, opts?.endLine || Math.min(lines.length, start + 400));
  const slice = lines
    .slice(start - 1, end)
    .map((l, idx) => `${start + idx}: ${l}`)
    .join('\n');
  return {
    text: `Archivo: ${resolvedPath} (líneas ${start}-${end} de ${lines.length})\n\n${slice}`,
  };
}
