import {copyFile, mkdir} from "node:fs/promises";
import {createRequire} from "node:module";
const require = createRequire(import.meta.url);
const dir = new URL("./node_modules/.ocr-models/",import.meta.url);
await mkdir(dir,{recursive:true});
for (const lang of ["kor","eng"]) {
  const filename = lang+".traineddata.gz";
  await copyFile(require.resolve("@tesseract.js-data/"+lang+"/4.0.0_best_int/"+filename),new URL(filename,dir));
}
