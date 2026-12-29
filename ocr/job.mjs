import { readCertificate } from "./read.mjs";
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
try {
  const fields = await readCertificate(Buffer.concat(chunks), process.argv[2]);
  process.stdout.write(JSON.stringify(fields));
} catch {
  process.exitCode = 1;
}
