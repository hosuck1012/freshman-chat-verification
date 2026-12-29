import http from "node:http";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const token = process.env.OCR_TOKEN;
if (!token || token.length < 32) throw new Error("OCR_TOKEN must contain at least 32 characters");
const jobPath = fileURLToPath(new URL("./job.mjs", import.meta.url));
const maxBytes = 5 * 1024 * 1024;
let busy = false;
const server = http.createServer(async (req, res) => {
  function reply(status, body) {
    res.writeHead(status, {"Content-Type":"application/json","Cache-Control":"no-store"}).end(body);
  }
  if (req.method !== "POST" || req.url !== "/read") return reply(404, "{}");
  if (req.headers.authorization !== "Bearer "+token) return reply(401, "{}");
  const mime = req.headers["content-type"];
  if (!["image/jpeg","image/png","image/webp","application/pdf"].includes(mime)) return reply(415, "{}");
  if (busy) return reply(503, "{}");
  busy = true;
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBytes) return reply(413, "{}");
      chunks.push(chunk);
    }
    const json = await new Promise((resolve, reject) => {
      const proc = execFile(process.execPath, [jobPath, mime], {timeout:42000, killSignal:"SIGKILL", maxBuffer:65536},
        (error, output) => error ? reject(error) : resolve(output));
      proc.stdin.on("error", () => {});
      proc.stdin.end(Buffer.concat(chunks));
    });
    reply(200, json);
  } catch { reply(422, "{}"); }
  finally { busy = false; }
});
server.requestTimeout = 15000;
server.listen(Number(process.env.PORT || 8080));
