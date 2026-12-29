import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { readCertificate, fieldsFromLines } from "./read.mjs";
import { decide } from "../supabase/functions/verify-certificate/decision.mjs";

const ctx = {name:"김가람", universities:["세종대학교"], departments:["콘텐츠소프트웨어학과"], year:"2027", autoApprove:true};
const sentence = "위 사람은 2027학년도 본교 정시모집에 합격하였음을 알립니다.";
const text = ["합격통지서","성 명 : 김가람","모집단위 : 콘텐츠소프트웨어학과",sentence,"세종대학교 총장"];
const extract = values => fieldsFromLines(values.map(text => ({text,clear:true})));
test("explicit fields, target year, exact department and manual switch", () => {
  const fields = extract(text);
  assert.equal(decide(fields,ctx).status,"approved");
  assert.equal(decide(fields,{...ctx,autoApprove:false}).status,"pending");
  for (const [i,value] of [[1,"성 명 : 김누리"],[2,"모집단위 : IT 계열"],[2,"모집단위 : 콘텐츠소프트웨어학과(예정)"],
      [3,sentence.replace("2027","2026")],[3,sentence.replace("합격","예비합격")],[4,"다른대학교 총장"]]) {
    assert.equal(decide(extract(text.with(i,value)),ctx).status,"pending");
  }
  assert.equal(decide(extract([...text,text[1]]),ctx).status,"pending");
  fields.name.clear = false;
  assert.equal(decide(fields,ctx).status,"pending");
});

async function documentImage(dept) {
  const lines = ["합격통지서","성 명 : 김가람","모집단위 : "+dept,sentence,"세종대학교 총장"];
  const layers = await Promise.all(lines.map(async (str,i) => {
    const fontfile = process.env.TEST_FONT || (process.platform === "win32" ? process.env.SystemRoot + "/Fonts/malgun.ttf" : undefined);
    const font = fontfile ? {fontfile} : {};
    const input = await sharp({text:{text:str, font:process.env.TEST_FONT_FAMILY || (process.platform === "win32" ? "Malgun Gothic 28" : "sans 28"), dpi:72, rgba:true, ...font}}).png().toBuffer();
    return {input, left:45, top:[50,180,245,470,680][i]};
  }));
  return sharp({create:{width:1100,height:800,channels:3,background:"white"}}).composite(layers).png().toBuffer();
}

test("real Korean OCR at two sizes, padded margins, broad admission unit and blur", async () => {
  const image = await documentImage("콘텐츠소프트웨어학과");
  for (const width of [900,1600]) {
    const resized = await sharp(image).resize({width}).extend({top:30,left:70,bottom:60,right:40,background:"white"}).png().toBuffer();
    const result = await readCertificate(resized,"image/png");
    if (width === 900) assert.equal(decide(result,ctx).status,"approved");
    assert.equal(result.name.value,ctx.name);
    assert.equal(result.department.value,ctx.departments[0]);
    assert.equal(result.year.value,ctx.year);
  }
  const broad = await readCertificate(await documentImage("IT계열"),"image/png");
  assert.equal(decide(broad,ctx).status,"pending");
  assert.ok(decide(broad,ctx).reasons.some(reason => reason.includes("계열")));
  const blurred = await sharp(image).blur(5).png().toBuffer();
  assert.equal(decide(await readCertificate(blurred,"image/png"),ctx).status,"pending");
});
