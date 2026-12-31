// اختبار حي لخادم MCP على الإنتاج — ينتظر نشر النسخة 1.1.0 ثم يجرب الأدوات الجديدة وينظف بعده
// لا يطبع المفتاح أبدًا
import { createClient } from "@libsql/client";
import fs from "node:fs";

const BASE = "https://www.asba.pw";
const env = fs.readFileSync(".env.local", "utf8");
const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1]?.trim().replace(/^["']|["']$/g, "");
const db = createClient({ url: get("LIBSQL_URL"), authToken: get("LIBSQL_AUTH_TOKEN") });

const keyRow = await db.execute("SELECT value FROM settings WHERE key = 'mcp_api_key'");
const KEY = keyRow.rows[0]?.value;
if (!KEY) throw new Error("لا يوجد مفتاح MCP في قاعدة البيانات");

async function rpc(method, params, id = 1) {
  const res = await fetch(`${BASE}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status} عند ${method}`);
  return (await res.json()).result;
}

async function call(name, args) {
  const r = await rpc("tools/call", { name, arguments: args });
  const text = r.content?.[0]?.text || "";
  if (r.isError) throw new Error(`أداة ${name} فشلت: ${text}`);
  return text;
}

const ok = (cond, label) => console.log(cond ? "PASS" : "FAIL", "|", label);

// 1) انتظار نشر النسخة الجديدة (serverInfo.version = 1.1.0)
console.log("— في انتظار نشر النسخة الجديدة على Vercel…");
let version = "";
for (let i = 0; i < 40; i++) {
  try {
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "live-test" } });
    version = init.serverInfo?.version || "";
    if (version === "1.1.0") break;
  } catch (e) {
    console.log("  محاولة", i + 1, "—", e.message);
  }
  await new Promise((r) => setTimeout(r, 15000));
}
console.log("النسخة المنشورة:", version);
ok(version === "1.1.0", "نشر 1.1.0 حي");
if (version !== "1.1.0") process.exit(1);

// 2) tools/list = 18
const list = await rpc("tools/list", {});
const names = list.tools.map((t) => t.name);
console.log("الأدوات (" + names.length + "):", names.join(", "));
ok(names.length === 18, "عدد الأدوات 18");

// 3) بدون مفتاح → 401
{
  const res = await fetch(`${BASE}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  ok(res.status === 401, "بدون مفتاح → 401");
}

// 4) رفع صورة PNG حقيقية
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
ok(png.length > 60, "صورة الاختبار جاهزة");
const upText = await call("upload_image", { image_base64: png.toString("base64"), filename: "mcp-live-test.png" });
const mediaId = Number((upText.match(/المعرف: (\d+)/) || [])[1]);
console.log("media id:", mediaId);
ok(mediaId > 0, "رفع الصورة");
{
  const res = await fetch(`${BASE}/api/media/${mediaId}`);
  ok(res.status === 200 && (res.headers.get("content-type") || "").includes("image/png"), "عرض الصورة عبر /api/media");
}

// 5) إنشاء مقال HTML بغلاف + نشره
const createText = await call("create_post", {
  title: "اختبار حي — الأدوات الكاملة عبر MCP",
  content_html:
    "<h2>قسم تجريبي</h2><p>مقال كتبه إيجنت عبر بروتوكول <strong>MCP</strong> بصيغة HTML مباشرة.</p><ul><li>عنصر أول</li></ul>",
  cover_media_id: mediaId,
  status: "draft",
  tags: ["mcp"],
});
const postId = Number((createText.match(/المعرف: (\d+)/) || [])[1]);
console.log("post id:", postId);
ok(postId > 0, "إنشاء مقال HTML");

const pubText = await call("publish_post", { id: postId });
ok(pubText.includes("تم نشر"), "نشر المقال");

// التحقق من الرابط العام
{
  const slug = (createText.match(/الرابط: \S+\/post\/(\S+)/) || [])[1];
  const res = await fetch(`${BASE}/post/${encodeURIComponent(slug)}`);
  ok(res.status === 200, "صفحة المقال المنشور عامة (200)");
  const html = await res.text();
  ok(html.includes("قسم تجريبي"), "محتوى HTML ظاهر في الصفحة");
  ok(html.includes(`/api/media/${mediaId}`), "غلاف المقال من الوسائط ظاهر");
}

// 6) رابط مختصر + إعادة توجيه + حذفه
const slText = await call("create_short_link", { url: `${BASE}/posts`, code: "mcplive1", title: "اختبار حي" });
ok(slText.includes("/s/mcplive1"), "إنشاء رابط مختصر");
{
  const res = await fetch(`${BASE}/s/mcplive1`, { redirect: "manual" });
  ok(res.status === 302, "إعادة توجيه الرابط المختصر");
  await call("delete_short_link", { code: "mcplive1", confirm: true });
  const after = await fetch(`${BASE}/s/mcplive1`, { redirect: "manual" });
  ok(after.status === 404, "حذف الرابط المختصر");
}

// 7) معلومات + إحصائيات
const info = await call("get_site_info", {});
ok(info.includes("معلومات المدونة") && info.includes("https://www.asba.pw"), "get_site_info برابط مطلق");
const stats = await call("blog_stats", {});
ok(stats.includes("الروابط المختصرة"), "blog_stats يذكر الروابط المختصرة");

// 8) تنظيف: حذف المقال والصورة
const delText = await call("delete_post", { id: postId, confirm: true });
ok(delText.includes("تم حذف"), "حذف مقال الاختبار");
await call("delete_media", { id: mediaId, confirm: true });
{
  const res = await fetch(`${BASE}/api/media/${mediaId}`);
  ok(res.status === 404, "حذف صورة الاختبار");
}
{
  const r = await db.execute("SELECT COUNT(*) AS c FROM posts WHERE title = 'اختبار حي — الأدوات الكاملة عبر MCP'");
  ok(Number(r.rows[0].c) === 0, "قاعدة البيانات نظيفة من مقال الاختبار");
}

console.log("LIVE-TEST-DONE");
