import { createClient } from "npm:@supabase/supabase-js@2";
import { decide } from "./decision.mjs";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false }
});
const year = Deno.env.get("TARGET_YEAR") ?? "2027";
const school = Deno.env.get("TARGET_UNIVERSITY") ?? "세종대학교";
const universities = [school === "세종대" ? "세종대학교" : school];
const departments = (Deno.env.get("TARGET_DEPARTMENTS") ?? "콘텐츠소프트웨어학과").split(",").map(s => s.trim()).filter(Boolean);
const types: Record<string,string> = { jpg:"image/jpeg", png:"image/png", webp:"image/webp", pdf:"application/pdf" };
const cors = {
  "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods":"POST, OPTIONS"
};
function json(body: unknown, status = 200) {
  return Response.json(body, {status, headers:cors});
}

async function readCertificate(file: Blob, mime: string) {
  const url = new URL(Deno.env.get("OCR_URL") ?? "");
  const token = Deno.env.get("OCR_TOKEN");
  if (!token || !mime || url.protocol !== "https:") throw new Error("OCR configuration missing");
  const response = await fetch(url, {method:"POST", redirect:"error", headers:{
    Authorization:"Bearer "+token, "Content-Type":mime
  }, body:file, signal:AbortSignal.timeout(48000)});
  if (!response.ok) throw new Error("OCR unavailable");
  return await response.json();
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", {headers:cors});
  if (req.method !== "POST") return json({error:"method"},405);
  const body = await req.json().catch(() => null);
  // The OCR page uses a versioned envelope so a still-deployed legacy function
  // cannot accidentally send its document to the previous provider during rollout.
  const credentials = body?.ocr_application ?? body;
  const phone = String(credentials?.phone ?? "").replace(/\D/g,"");
  const code = String(credentials?.code ?? "").trim().toUpperCase();
  if (!/^01[0-9]{8,9}$/.test(phone) || !/^[A-Z0-9]{6}$/.test(code)) return json({error:"bad_request"},400);

  const {data:app,error} = await db.from("applications").select("id,name,status,file_path,ai_checked_at,ai_attempts")
    .eq("phone",phone).eq("lookup_code",code).maybeSingle();
  if (error) return json({error:"database"},503);
  if (!app) return json({error:"not_found"},404);
  if (app.status !== "pending" || app.ai_checked_at) return json({status:app.status,already:true});

  const {data:claim,error:claimError} = await db.from("applications").update({
    ai_checked_at:new Date().toISOString(), ai_attempts:(app.ai_attempts ?? 0)+1
  }).eq("id",app.id).eq("lookup_code",code).eq("status","pending").is("ai_checked_at",null).select("id");
  if (claimError) return json({error:"database"},503);
  if (!claim?.length) return json({already:true});

  let fields;
  let decision = {status:"pending",passed:false,reasons:["OCR 판독을 완료하지 못했어요. 원본을 직접 확인해 주세요."]};
  try {
    const path = app.file_path;
    if (!path) throw new Error("missing file");
    const {data:file,error:downloadError} = await db.storage.from("certificates").download(path);
    if (downloadError || !file || file.size > 5*1024*1024) throw new Error("unavailable file");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer()));
    const fileHash = Array.from(digest,b => b.toString(16).padStart(2,"0")).join("");
    const hash = await db.from("applications").update({file_hash:fileHash}).eq("id",app.id).eq("lookup_code",code)
      .eq("status","pending").select("id");
    if (hash.error?.code === "23505") {
      decision.reasons = ["다른 신청과 동일한 파일이에요. 학생회가 확인해 주세요."];
    } else {
      if (hash.error) throw hash.error;
      if (!hash.data?.length) return json({already:true});
      fields = await readCertificate(file,types[path.split(".").pop() ?? ""]);
      const {data:settings} = await db.from("settings").select("auto_approve").eq("id",1).maybeSingle();
      decision = decide(fields,{name:app.name, universities, departments, year, autoApprove:settings?.auto_approve});
      if (decision.status === "approved") {
        // Preserve the existing same-name manual review before granting access.
        const {data:others,error:lookupError} = await db.from("applications").select("name").neq("id",app.id).neq("status","rejected");
        const normalize = (s:string) => s.normalize("NFKC").replace(/\s/g,"").toLowerCase();
        if (lookupError || !others || others.length >= 1000 || others.some(row => normalize(row.name) === normalize(app.name))) {
          decision = {status:"pending",passed:false,reasons:["동명이인 또는 중복 신청 여부를 확인해 주세요."]};
        }
      }
    }
  } catch {
    decision = {status:"pending",passed:false,reasons:["OCR 판독을 완료하지 못했어요. 원본을 직접 확인해 주세요."]};
  }
  const approved = decision.status === "approved";
  const saved = await db.from("applications").update({
    status:decision.status, ai_passed:decision.passed, ai_reasons:decision.reasons,
    ai_extracted:{engine:"ocr", university:fields?.issuer?.value ?? null, department:fields?.department?.value ?? null,
      applicant_name:fields?.name?.value ?? null, year:fields?.year?.value ?? null},
    reviewed_at:approved ? new Date().toISOString() : null
  }).eq("id",app.id).eq("lookup_code",code).eq("status","pending").select("id");
  if (saved.error) return json({error:"database"},503);
  if (!saved.data?.length) return json({already:true});
  if (approved && app.file_path) {
    const removal = await db.storage.from("certificates").remove([app.file_path]);
    if (!removal.error) await db.from("applications").update({file_path:null}).eq("id",app.id)
      .eq("lookup_code",code).eq("file_path",app.file_path);
  }
  return json({status:decision.status});
});
