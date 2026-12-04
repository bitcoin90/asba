// إدخال رابط اختبار مؤقت في Turso ثم فحصه وحذفه
import { createClient } from "@libsql/client";
import fs from "node:fs";
const env = fs.readFileSync(".env.local", "utf8");
const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1]?.trim().replace(/^["']|["']$/g, "");
const db = createClient({ url: get("LIBSQL_URL"), authToken: get("LIBSQL_AUTH_TOKEN") });
const cmd = process.argv[2];
const now = new Date().toISOString();
if (cmd === "insert") {
  await db.execute({ sql: `INSERT INTO short_links (code, url, title, clicks, created_at, updated_at) VALUES ('live-test', 'https://www.asba.pw/posts', 'اختبار حي', 0, ?, ?)`, args: [now, now] });
  console.log("INSERTED");
} else if (cmd === "clicks") {
  const r = await db.execute(`SELECT clicks FROM short_links WHERE code = 'live-test'`);
  console.log("clicks =", r.rows[0]?.clicks);
} else if (cmd === "delete") {
  await db.execute(`DELETE FROM short_links WHERE code = 'live-test'`);
  const r = await db.execute(`SELECT COUNT(*) AS c FROM short_links`);
  console.log("DELETED, remaining =", r.rows[0].c);
}
