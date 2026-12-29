import sharp from "sharp";
import Tesseract from "tesseract.js";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";

const langPath = fileURLToPath(new URL("./node_modules/.ocr-models",import.meta.url));
const MAX_PIXELS = 40_000_000;
const MAX_SIDE = 1800;
const normalize = text => text.normalize("NFKC").replace(/\s/g, "");

function poppler(command, args, input) {
  return new Promise((resolve, reject) => {
    const proc = execFile(command, args, {encoding: "buffer", timeout: 10000, maxBuffer: 20_000_000},
      (error, stdout) => error ? reject(new Error("PDF 읽기 실패")) : resolve(stdout));
    proc.stdin.on("error", () => {});
    proc.stdin.end(input);
  });
}

// Evaluate stroke definition inside the actual OCR word boxes, independent of page margins.
function sharpWord(word, pixels, width, height) {
  let edges = 0, strong = 0;
  for (let y = Math.max(0, word.top); y < Math.min(height-1, word.top+word.height); y++) {
    for (let x = Math.max(0, word.left); x < Math.min(width-1, word.left+word.width); x++) {
      const i = y*width+x;
      const gradient = Math.max(Math.abs(pixels[i]-pixels[i+1]), Math.abs(pixels[i]-pixels[i+width]));
      if (gradient >= 12) edges++;
      if (gradient >= 55) strong++;
    }
  }
  return edges > 0 && strong / edges >= 0.10;
}

export function fieldsFromLines(lines) {
  const find = regex => {
    const matches = lines.map(line => ({line, match: regex.exec(normalize(line.text))})).filter(x => x.match);
    if (matches.length !== 1) return {value: null, clear: false};
    const {line, match} = matches[0];
    return {value: match[1] ?? match[0], clear: line.clear};
  };
  return {
    title: find(/^(합격통지서|합격증|합격확인서)$/u),
    name: find(/^성명[:：]?([가-힣A-Za-z·-]{2,40})$/u),
    department: find(/^모집단위[:：]?(.{2,60})$/u),
    issuer: find(/^([가-힣]+대학교)총장$/u),
    // Only the explicit affirmative sentence in the certificate template qualifies.
    year: find(/^위사람은(20\d{2})학년도본교(?:수시|정시|추가)?모집에합격하였음을알립니다[.]?$/u)
  };
}

export async function readCertificate(input, mime) {
  if (mime === "application/pdf") {
    const info = (await poppler("pdfinfo", ["-"], input)).toString();
    if (!/^Pages:\s+1\s*$/m.test(info)) throw new Error("PDF 페이지 확인 필요");
    input = await poppler("pdftoppm", ["-f","1","-l","1","-scale-to",String(MAX_SIDE),"-singlefile","-png","-"], input);
  }
  const source = sharp(input, {limitInputPixels: MAX_PIXELS, failOn: "error"});
  const meta = await source.metadata();
  if (!["jpeg","png","webp"].includes(meta.format) || (meta.pages ?? 1) > 1) throw new Error("지원하지 않는 이미지");
  const {data, info} = await source.rotate().flatten({background:"#fff"}).greyscale()
    .resize(MAX_SIDE, MAX_SIDE, {fit:"inside"}).raw().toBuffer({resolveWithObject:true});
  const image = await sharp(data, {raw: info}).png().toBuffer();
  const worker = await Tesseract.createWorker("kor+eng", Tesseract.OEM.LSTM_ONLY, {langPath, cacheMethod:"none"});
  try {
    await worker.setParameters({tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK, user_defined_dpi:"300"});
    const {data: result} = await worker.recognize(image, {}, {tsv:true});
    const lines = new Map();
    for (const row of result.tsv.split(/\r?\n/)) {
      const cols = row.split("\t");
      if (cols[0] !== "5" || !cols[11]?.trim()) continue;
      const key = cols.slice(1,5).join(":");
      const line = lines.get(key) ?? {text:"", clear:true};
      line.text += cols[11];
      const [left,top,width,height,confidence] = cols.slice(6,11).map(Number);
      if (/[\p{L}\p{N}]/u.test(cols[11])) {
        line.clear &&= confidence >= 75 && sharpWord({left,top,width,height}, data, info.width, info.height);
      }
      lines.set(key,line);
    }
    return fieldsFromLines([...lines.values()]);
  } finally { await worker.terminate(); }
}
