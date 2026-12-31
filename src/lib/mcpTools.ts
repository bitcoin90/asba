// أدوات MCP لمدونة ASBA AI — العدة الكاملة لأي إيجنت ذكي:
// كتابة المقالات (HTML/Markdown)، رفع الصور للوسائط، إدارة التصنيفات،
// إنشاء الروابط المختصرة، ومعلومات وإحصائيات المدونة.
// تُستخدم من /api/mcp عبر بروتوكول MCP (Streamable HTTP بوضع عديم الحالة)
import { query, one, insert, update, nowISO } from "./db";
import { sanitizePostPayload, type PostPayload } from "./post-payload";
import { getSettings } from "./settings";
import { slugify } from "./utils";
import { isValidCode, isValidUrl, generateCode, codeExists } from "./shortLinks";

export class ToolError extends Error {}

/* ─────────────── محول Markdown إلى HTML (يغطي حالات المقالات الشائعة) ─────────────── */

function mdToHtml(md: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const inline = (s: string) =>
    esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');

  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  let quote = false;
  let para: string[] = [];
  let inCode = false;
  let codeBuf: string[] = [];

  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const closeQuote = () => { if (quote) { out.push("</blockquote>"); quote = false; } };
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; } };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.trim().startsWith("```")) {
      if (inCode) { out.push(`<pre><code>${esc(codeBuf.join("\n"))}</code></pre>`); codeBuf = []; inCode = false; }
      else { flushPara(); closeList(); closeQuote(); inCode = true; }
      continue;
    }
    if (inCode) { codeBuf.push(raw); continue; }

    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const ul = /^[-*•]\s+(.*)$/.exec(line);
    const ol = /^\d+[.)]\s+(.*)$/.exec(line);
    const bq = /^>\s?(.*)$/.exec(line);

    if (!line.trim()) { flushPara(); closeList(); closeQuote(); continue; }
    if (h) {
      // عنوان المقال نفسه هو h1، لذا # و ## تعنيان h2 (قسم رئيسي) و ### تصبح h3
      const lvl = Math.max(2, Math.min(h[1].length, 4));
      flushPara(); closeList(); closeQuote();
      out.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
      continue;
    }
    if (ul) {
      flushPara(); closeQuote();
      if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; }
      out.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }
    if (ol) {
      flushPara(); closeQuote();
      if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; }
      out.push(`<li>${inline(ol[1])}</li>`);
      continue;
    }
    if (bq) {
      flushPara(); closeList();
      if (!quote) { out.push("<blockquote>"); quote = true; }
      out.push(`<p>${inline(bq[1])}</p>`);
      continue;
    }
    closeList(); closeQuote();
    para.push(line.trim());
  }
  if (inCode) out.push(`<pre><code>${esc(codeBuf.join("\n"))}</code></pre>`);
  flushPara(); closeList(); closeQuote();
  return out.join("\n");
}

/* ─────────────── أدوات مساعدة عامة ─────────────── */

function baseUrl(origin = ""): string {
  return process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || origin.replace(/\/$/, "");
}

function clampInt(v: any, dflt: number, min: number, max: number): number {
  const n = parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(Math.max(n, min), max);
}

function normalizeTags(args: any): string[] | undefined {
  if (args.tags === undefined) return undefined;
  if (Array.isArray(args.tags)) return args.tags.map(String).map((t: string) => t.trim()).filter(Boolean).slice(0, 20);
  return String(args.tags).split(",").map((t: string) => t.trim()).filter(Boolean).slice(0, 20);
}

async function resolveCategoryId(cat: string): Promise<number | null> {
  const row = await one<{ id: number }>(
    "SELECT id FROM categories WHERE LOWER(slug) = LOWER(?) OR name = ? LIMIT 1",
    [cat.trim(), cat.trim()]
  );
  if (row) return row.id;
  const cats = await query<{ name: string; slug: string }>("SELECT name, slug FROM categories ORDER BY name");
  throw new ToolError(
    `التصنيف «${cat}» غير موجود. التصنيفات المتاحة: ${
      cats.map((c) => `${c.name} (${c.slug})`).join("، ") || "لا توجد تصنيفات بعد — أنشئ التصنيف أولًا بأداة create_category"
    }`
  );
}

async function findPost(idOrSlug: { id?: any; slug?: any }) {
  if (idOrSlug.id !== undefined && idOrSlug.id !== null && String(idOrSlug.id).trim() !== "") {
    const id = Number(idOrSlug.id);
    if (!Number.isInteger(id) || id <= 0) throw new ToolError("المعرف (id) يجب أن يكون رقمًا صحيحًا");
    const row = await one<Record<string, any>>("SELECT * FROM posts WHERE id = ?", [id]);
    if (!row) throw new ToolError(`لا يوجد مقال بالمعرف ${id} — استخدم أداة list_posts لمعرفة المعرفات`);
    return row;
  }
  if (idOrSlug.slug && String(idOrSlug.slug).trim()) {
    const row = await one<Record<string, any>>("SELECT * FROM posts WHERE slug = ?", [String(idOrSlug.slug).trim()]);
    if (!row) throw new ToolError(`لا يوجد مقال بالرابط «${idOrSlug.slug}» — استخدم أداة list_posts لمعرفة الروابط`);
    return row;
  }
  throw new ToolError("حدد المقال بمعرفه (id) أو برابطه (slug)");
}

async function findCategory(args: Record<string, any>) {
  if (args.id !== undefined && args.id !== null && String(args.id).trim() !== "") {
    const id = Number(args.id);
    if (!Number.isInteger(id) || id <= 0) throw new ToolError("معرف التصنيف (id) يجب أن يكون رقمًا صحيحًا");
    const row = await one<Record<string, any>>("SELECT * FROM categories WHERE id = ?", [id]);
    if (!row) throw new ToolError(`لا يوجد تصنيف بالمعرف ${id} — استخدم أداة list_categories`);
    return row;
  }
  if (args.slug && String(args.slug).trim()) {
    const slug = String(args.slug).trim();
    const row = await one<Record<string, any>>("SELECT * FROM categories WHERE slug = ?", [slug]);
    if (!row) throw new ToolError(`لا يوجد تصنيف بالرابط «${slug}» — استخدم أداة list_categories`);
    return row;
  }
  throw new ToolError("حدد التصنيف بمعرفه (id) أو برابطه (slug)");
}

async function findShortLink(args: Record<string, any>) {
  if (args.id !== undefined && args.id !== null && String(args.id).trim() !== "") {
    const id = Number(args.id);
    if (!Number.isInteger(id) || id <= 0) throw new ToolError("معرف الرابط (id) يجب أن يكون رقمًا صحيحًا");
    const row = await one<Record<string, any>>("SELECT * FROM short_links WHERE id = ?", [id]);
    if (!row) throw new ToolError(`لا يوجد رابط مختصر بالمعرف ${id} — استخدم أداة list_short_links`);
    return row;
  }
  if (args.code && String(args.code).trim()) {
    const code = String(args.code).trim();
    const row = await one<Record<string, any>>("SELECT * FROM short_links WHERE code = ?", [code]);
    if (!row) throw new ToolError(`لا يوجد رابط مختصر بالكود «${code}» — استخدم أداة list_short_links`);
    return row;
  }
  throw new ToolError("حدد الرابط المختصر بمعرفه (id) أو بكوده (code)");
}

async function requireMediaId(v: any, field: string): Promise<number> {
  const mid = Number(v);
  if (!Number.isInteger(mid) || mid <= 0) throw new ToolError(`${field} يجب أن يكون رقم معرف صورة صحيحًا (من أداة upload_image أو list_media)`);
  const row = await one("SELECT id FROM media WHERE id = ?", [mid]);
  if (!row) throw new ToolError(`لا توجد صورة بالمعرف ${mid} — ارفع الصورة أولًا بأداة upload_image`);
  return mid;
}

/** تاريخ ISO اختياري مع تحقق عربي واضح */
function optionalISO(v: any): string | null | undefined {
  if (v === undefined) return undefined;
  const s = String(v ?? "").trim();
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    throw new ToolError("التاريخ غير صالح — استخدم صيغة ISO 8601 مثل 2026-01-15T10:00:00Z أو 2026-01-15 10:00");
  }
  return s;
}

function postLine(p: Record<string, any>): string {
  const cat = p.category_name ? ` | التصنيف: ${p.category_name}` : "";
  const date = p.published_at ? ` | نشر: ${String(p.published_at).slice(0, 10)}` : "";
  return `- [${p.id}] «${p.title}» — الحالة: ${p.status}${cat}${date} | /post/${p.slug}`;
}

/* ─────────────── الوسائط: استنتاج النوع وحفظ الصور ─────────────── */

const MAX_IMAGE = 6 * 1024 * 1024; // 6MB — نفس حد لوحة التحكم

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
  "image/svg+xml": "svg",
  "image/tiff": "tiff",
};

/** استنتاج نوع الصورة من توقيع الملف (magic bytes) — لا نثق بـ MIME المُرسل */
function sniffMime(b: Buffer): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (b.length >= 12 && b.toString("ascii", 4, 8) === "ftyp" && b.toString("ascii", 8, 11) === "avi") return "image/avif";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (b.length >= 4 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return "image/x-icon";
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a))) return "image/tiff";
  const head = b.subarray(0, 512).toString("utf8").trim().toLowerCase();
  if (head.startsWith("<svg") || ((head.startsWith("<?xml") || head.startsWith("<!doctype")) && head.includes("<svg"))) return "image/svg+xml";
  return null;
}

/** قراءة الصورة من مدخلات الأداة: base64 أو رابط مباشر */
async function processImageInput(args: Record<string, any>): Promise<{ buf: Buffer; mime: string; filename: string }> {
  let buf: Buffer | null = null;
  let filename = String(args.filename || "").trim().slice(0, 200);

  if (args.image_base64 !== undefined && String(args.image_base64).trim() !== "") {
    let b64 = String(args.image_base64).trim();
    const dataUrl = /^data:[^;,]*(;base64)?,(.+)$/s.exec(b64);
    if (dataUrl) b64 = dataUrl[2];
    b64 = b64.replace(/\s+/g, "");
    buf = Buffer.from(b64, "base64");
    if (!buf.length) throw new ToolError("بيانات الصورة base64 فارغة أو غير صالحة");
  } else if (args.image_url !== undefined && String(args.image_url).trim() !== "") {
    const src = String(args.image_url).trim();
    if (!isValidUrl(src)) throw new ToolError("رابط الصورة غير صالح — يجب أن يبدأ بـ http:// أو https://");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(src, { signal: ctrl.signal, redirect: "follow" });
      if (!res.ok) throw new ToolError(`تعذر جلب الصورة من الرابط (HTTP ${res.status})`);
      buf = Buffer.from(await res.arrayBuffer());
      if (!filename) {
        try {
          const u = new URL(src);
          filename = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "").slice(0, 200);
        } catch {
          filename = "";
        }
      }
    } catch (e) {
      if (e instanceof ToolError) throw e;
      throw new ToolError("تعذر تحميل الصورة من الرابط — تأكد أنه رابط مباشر للصورة ويمكن الوصول إليه علنًا");
    } finally {
      clearTimeout(timer);
    }
  } else {
    throw new ToolError(
      "أرسل الصورة بإحدى طريقتين: image_base64 (بيانات الصورة كاملة بترميز base64 — الأسلوب المفضل للإيجنت) أو image_url (رابط مباشر للصورة تُجلب تلقائيًا)"
    );
  }

  if (buf.length > MAX_IMAGE) throw new ToolError(`حجم الصورة ${Math.round(buf.length / 1024)}KB يتجاوز الحد الأقصى 6MB`);
  const mime = sniffMime(buf);
  if (!mime) throw new ToolError("الملف ليس بصيغة صورة مدعومة — الصيغ المدعومة: PNG وJPEG وGIF وWEBP وAVIF وSVG وBMP وICO");
  if (!filename) filename = `mcp-${Date.now().toString(36)}.${EXT_BY_MIME[mime] || "img"}`;
  filename = filename.replace(/[^\w.\-\u0600-\u06FF]/g, "_").slice(0, 200);
  return { buf, mime, filename };
}

async function storeImage(img: { buf: Buffer; mime: string; filename: string }): Promise<number> {
  return insert("media", {
    filename: img.filename,
    mime: img.mime,
    size: img.buf.length,
    width: 0,
    height: 0,
    data: img.buf,
    created_at: nowISO(),
  });
}

/* ─────────────── تصنيفات: توليد رابط فريد ─────────────── */

async function uniqueCategorySlug(base: string, excludeId = 0): Promise<string> {
  const root = slugify(base) || `cat-${Date.now().toString(36)}`;
  let slug = root;
  let i = 2;
  while (await one("SELECT id FROM categories WHERE slug = ? AND id != ?", [slug, excludeId])) {
    slug = `${root}-${i++}`;
    if (i > 100) { slug = `${root}-${Date.now().toString(36)}`; break; }
  }
  return slug;
}

/* ─────────────── تنفيذ الأدوات ─────────────── */

export async function dispatchTool(
  name: string,
  args: Record<string, any>,
  origin = ""
): Promise<{ text: string; isError?: boolean }> {
  const base = baseUrl(origin);

  switch (name) {
    /* ═════════ المقالات ═════════ */

    case "create_post": {
      if (!args.title || !String(args.title).trim()) throw new ToolError("عنوان المقال مطلوب (title)");
      const content = args.content_html !== undefined
        ? String(args.content_html)
        : args.content_markdown !== undefined
        ? mdToHtml(String(args.content_markdown))
        : "";
      if (!content.trim()) throw new ToolError("المحتوى مطلوب — أرسله في content_html (HTML مباشر) أو content_markdown (يُحول تلقائيًا)");

      const publishedAt = optionalISO(args.published_at);

      const payload: PostPayload = {
        title: String(args.title),
        content,
        excerpt: args.excerpt !== undefined ? String(args.excerpt) : undefined,
        slug: args.slug !== undefined ? String(args.slug) : undefined,
        tags: normalizeTags(args),
        status: args.status !== undefined ? String(args.status) : "draft",
        published_at: publishedAt ?? null,
        featured: !!args.featured,
        seo_title: args.seo_title !== undefined ? String(args.seo_title) : undefined,
        seo_description: args.seo_description !== undefined ? String(args.seo_description) : undefined,
      };
      if (args.category !== undefined && String(args.category).trim()) {
        payload.category_id = (await resolveCategoryId(String(args.category))) ?? undefined;
      }
      if (args.cover_media_id !== undefined && args.cover_media_id !== null && String(args.cover_media_id).trim() !== "") {
        payload.cover_media_id = await requireMediaId(args.cover_media_id, "cover_media_id");
      }
      if (args.cover_url !== undefined && String(args.cover_url).trim()) {
        payload.cover_url = String(args.cover_url).trim().slice(0, 500);
      }
      if (args.og_media_id !== undefined && args.og_media_id !== null && String(args.og_media_id).trim() !== "") {
        payload.og_media_id = await requireMediaId(args.og_media_id, "og_media_id");
      }

      const res = await sanitizePostPayload(payload);
      if (!("data" in res) || !res.data) throw new ToolError(String((res as any).error || "حمولة المقال غير صالحة"));
      const id = await insert("posts", {
        ...(res.data as Record<string, any>),
        views: 0,
        created_at: nowISO(),
        updated_at: nowISO(),
      });
      return {
        text:
          `تم إنشاء المقال بنجاح ✓\n` +
          `المعرف: ${id}\n` +
          `العنوان: ${res.data.title}\n` +
          `الرابط: ${base}/post/${res.data.slug}\n` +
          `الحالة: ${res.data.status}${res.data.status === "draft" ? " (مسودة — راجعها ثم انشرها بأداة publish_post أو من لوحة التحكم)" : ""}` +
          (payload.cover_media_id ? `\nالغلاف: الصورة رقم ${payload.cover_media_id}` : ""),
      };
    }

    case "update_post": {
      const existing = await findPost(args);
      const content = args.content_html !== undefined
        ? String(args.content_html)
        : args.content_markdown !== undefined
        ? mdToHtml(String(args.content_markdown))
        : undefined;

      let tags: string[] | undefined;
      if (args.tags !== undefined) tags = normalizeTags(args);
      else { try { tags = JSON.parse(String(existing.tags || "[]")); } catch { tags = []; } }

      let coverMediaId: number | null | undefined = existing.cover_media_id ?? null;
      if (args.cover_media_id !== undefined) {
        coverMediaId =
          args.cover_media_id === null || String(args.cover_media_id).trim() === ""
            ? null
            : await requireMediaId(args.cover_media_id, "cover_media_id");
      }
      let ogMediaId: number | null | undefined = existing.og_media_id ?? null;
      if (args.og_media_id !== undefined) {
        ogMediaId =
          args.og_media_id === null || String(args.og_media_id).trim() === ""
            ? null
            : await requireMediaId(args.og_media_id, "og_media_id");
      }
      const coverUrl =
        args.cover_url !== undefined
          ? String(args.cover_url).trim().slice(0, 500) || null
          : existing.cover_url || null;

      const payload: PostPayload = {
        title: args.title !== undefined ? String(args.title) : existing.title,
        content: content !== undefined ? content : String(existing.content || ""),
        excerpt: args.excerpt !== undefined ? String(args.excerpt) : String(existing.excerpt || "") || undefined,
        slug: args.slug_new !== undefined ? String(args.slug_new) : existing.slug,
        category_id:
          args.category !== undefined
            ? String(args.category).trim()
              ? (await resolveCategoryId(String(args.category))) ?? undefined
              : null
            : existing.category_id ?? undefined,
        tags,
        status: args.status !== undefined ? String(args.status) : existing.status,
        published_at: (optionalISO(args.published_at) ?? existing.published_at) || null,
        featured: args.featured !== undefined ? !!args.featured : !!existing.featured,
        seo_title: args.seo_title !== undefined ? String(args.seo_title) : String(existing.seo_title || ""),
        seo_description: args.seo_description !== undefined ? String(args.seo_description) : String(existing.seo_description || ""),
        cover_media_id: coverMediaId,
        cover_url: coverUrl,
        og_media_id: ogMediaId,
      };
      const res = await sanitizePostPayload(payload, existing.id);
      if (!("data" in res) || !res.data) throw new ToolError(String((res as any).error || "حمولة المقال غير صالحة"));
      await update("posts", existing.id, { ...(res.data as Record<string, any>), updated_at: nowISO() });
      return {
        text: `تم تحديث المقال «${res.data.title}» (المعرف ${existing.id}) ✓\nالحالة الآن: ${res.data.status}\nالرابط: ${base}/post/${res.data.slug}`,
      };
    }

    case "publish_post": {
      const p = await findPost(args);
      if (p.status === "published") return { text: `المقال «${p.title}» منشور بالفعل — الرابط: ${base}/post/${p.slug}` };
      await update("posts", p.id, {
        status: "published",
        published_at: p.published_at || nowISO(),
        updated_at: nowISO(),
      });
      return { text: `تم نشر المقال «${p.title}» ✓\nالرابط: ${base}/post/${p.slug}` };
    }

    case "list_posts": {
      const status = args.status && ["draft", "published", "scheduled"].includes(String(args.status)) ? String(args.status) : "";
      const limit = clampInt(args.limit, 15, 1, 50);
      const where = status ? "p.status = ?" : "1=1";
      const params: any[] = status ? [status, limit] : [limit];
      const rows = await query<Record<string, any>>(
        `SELECT p.id, p.title, p.slug, p.status, p.published_at, p.views, p.excerpt, c.name AS category_name
         FROM posts p LEFT JOIN categories c ON c.id = p.category_id
         WHERE ${where} ORDER BY p.updated_at DESC LIMIT ?`,
        params
      );
      if (!rows.length) return { text: status ? `لا توجد مقالات بحالة «${status}».` : "لا توجد مقالات بعد." };
      return { text: `المقالات (${rows.length}):\n${rows.map(postLine).join("\n")}` };
    }

    case "get_post": {
      const p = await findPost(args);
      return {
        text:
          `العنوان: ${p.title}\nالمعرف: ${p.id}\nالحالة: ${p.status}\nالتصنيف: ${p.category_name || "بدون"}\n` +
          `الغلاف: ${p.cover_media_id ? `الصورة رقم ${p.cover_media_id}` : p.cover_url || "بدون"}\n` +
          `المقتطف: ${p.excerpt}\nالمحتوى (HTML):\n\n${p.content}`,
      };
    }

    case "delete_post": {
      if (args.confirm !== true) throw new ToolError("الحذف نهائي — أرسل confirm: true لتأكيد الحذف");
      const p = await findPost(args);
      await query("DELETE FROM posts WHERE id = ?", [p.id]);
      return { text: `تم حذف المقال «${p.title}» (المعرف ${p.id}) نهائيًا.` };
    }

    /* ═════════ الوسائط (الصور) ═════════ */

    case "upload_image": {
      const img = await processImageInput(args);
      const id = await storeImage(img);
      return {
        text:
          `تم رفع الصورة بنجاح ✓\n` +
          `المعرف: ${id}\n` +
          `رابط الصورة: /api/media/${id}\n` +
          (base ? `الرابط الكامل: ${base}/api/media/${id}\n` : "") +
          `النوع: ${img.mime} | الحجم: ${Math.round(img.buf.length / 1024)}KB\n\n` +
          `الاستخدام داخل المقال: <img src="/api/media/${id}" alt="وصف الصورة">\n` +
          `ولجعلها غلاف المقال أو صورة المشاركة: مرر cover_media_id = ${id} في create_post / update_post`,
      };
    }

    case "list_media": {
      const limit = clampInt(args.limit, 20, 1, 50);
      const rows = await query<Record<string, any>>(
        "SELECT id, filename, mime, size, created_at FROM media ORDER BY id DESC LIMIT ?",
        [limit]
      );
      if (!rows.length) return { text: "لا توجد صور في مكتبة الوسائط بعد — ارفع أول صورة بأداة upload_image." };
      return {
        text:
          `مكتبة الوسائط (${rows.length}):\n` +
          rows
            .map((m) => `- [${m.id}] ${m.filename} (${m.mime}، ${Math.round(Number(m.size || 0) / 1024)}KB) → /api/media/${m.id}`)
            .join("\n") +
          `\nاستخدم أي صورة في المقال بـ <img src="/api/media/المعرف"> أو كغلاف عبر cover_media_id`,
      };
    }

    case "delete_media": {
      if (args.confirm !== true) throw new ToolError("الحذف نهائي — أرسل confirm: true لتأكيد الحذف");
      const mid = await requireMediaId(args.id ?? args.media_id, "id");
      await query("UPDATE posts SET cover_media_id = NULL WHERE cover_media_id = ?", [mid]);
      await query("UPDATE posts SET og_media_id = NULL WHERE og_media_id = ?", [mid]);
      await query("DELETE FROM media WHERE id = ?", [mid]);
      return { text: `تم حذف الصورة رقم ${mid} نهائيًا ✓ — فُصلت عن أغلفة المقالات التي كانت تستخدمها (المقالات نفسها لم تُحذف).` };
    }

    /* ═════════ التصنيفات ═════════ */

    case "list_categories": {
      const cats = await query<Record<string, any>>(
        `SELECT c.id, c.name, c.slug, (SELECT COUNT(*) FROM posts p WHERE p.category_id = c.id) AS count
         FROM categories c ORDER BY c.name`
      );
      if (!cats.length) return { text: "لا توجد تصنيفات بعد — أنشئ أول تصنيف بأداة create_category." };
      return { text: `التصنيفات (${cats.length}):\n${cats.map((c) => `- [${c.id}] ${c.name} (${c.slug}) — ${c.count} مقال`).join("\n")}` };
    }

    case "create_category": {
      const catName = String(args.name || "").trim().slice(0, 100);
      if (!catName) throw new ToolError("اسم التصنيف مطلوب (name)");
      const slug = await uniqueCategorySlug(String(args.slug || catName));
      const id = await insert("categories", { name: catName, slug, created_at: nowISO() });
      return {
        text: `تم إنشاء التصنيف «${catName}» ✓\nالمعرف: ${id} | الرابط المختصر: ${slug}\nاستخدمه في create_post بتمرير category: "${slug}" أو "${catName}"`,
      };
    }

    case "update_category": {
      const cat = await findCategory(args);
      const catName = args.name !== undefined ? String(args.name).trim().slice(0, 100) : String(cat.name);
      if (!catName) throw new ToolError("الاسم لا يمكن أن يكون فارغًا");
      // عند تغيير الاسم فقط نُبقي الرابط الحالي حتى لا تنكسر روابط التصنيف القديمة
      const slug =
        args.new_slug !== undefined
          ? await uniqueCategorySlug(String(args.new_slug), cat.id)
          : String(cat.slug);
      await update("categories", cat.id, { name: catName, slug });
      return { text: `تم تحديث التصنيف ✓\nالاسم: ${catName}\nالمعرف: ${cat.id} | الرابط المختصر: ${slug}` };
    }

    case "delete_category": {
      if (args.confirm !== true) throw new ToolError("الحذف نهائي — أرسل confirm: true لتأكيد الحذف. مقالات التصنيف لن تُحذف بل تصبح بلا تصنيف");
      const cat = await findCategory(args);
      const used = await one<{ c: any }>("SELECT COUNT(*) AS c FROM posts WHERE category_id = ?", [cat.id]);
      await query("UPDATE posts SET category_id = NULL WHERE category_id = ?", [cat.id]);
      await query("DELETE FROM categories WHERE id = ?", [cat.id]);
      return { text: `تم حذف التصنيف «${cat.name}» نهائيًا ✓ — فُصل ${Number(used?.c || 0)} مقال عنه (المقالات نفسها لم تُحذف).` };
    }

    /* ═════════ الروابط المختصرة ═════════ */

    case "create_short_link": {
      const url = String(args.url || "").trim();
      if (!url) throw new ToolError("الرابط الأصلي مطلوب (url)");
      if (!isValidUrl(url)) throw new ToolError("الرابط غير صالح — يجب أن يبدأ بـ http:// أو https://");
      const title = String(args.title || "").trim().slice(0, 200);
      let code = String(args.code || "").trim();
      if (code) {
        if (!isValidCode(code)) throw new ToolError("الكود غير صالح — 3-30 حرفًا لاتينيًا أو رقمًا أو شرطة (_) (-) بدون مسافات");
        if (await codeExists(code)) throw new ToolError(`الكود «${code}» مستخدم بالفعل — اختر كودًا آخر`);
      } else {
        for (let i = 0; i < 10; i++) {
          code = generateCode();
          if (!(await codeExists(code))) break;
          code = "";
        }
        if (!code) throw new ToolError("تعذر توليد كود فريد — أعد المحاولة");
      }
      const now = nowISO();
      await query(
        "INSERT INTO short_links (code, url, title, clicks, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)",
        [code, url, title, now, now]
      );
      return {
        text:
          `تم إنشاء الرابط المختصر ✓\n` +
          `الرابط المختصر: ${base}/s/${code}\n` +
          `يشير إلى: ${url}${title ? `\nالعنوان: ${title}` : ""}`,
      };
    }

    case "list_short_links": {
      const links = await query<Record<string, any>>(
        "SELECT id, code, url, title, clicks, created_at FROM short_links ORDER BY id DESC LIMIT 50"
      );
      if (!links.length) return { text: "لا توجد روابط مختصرة بعد — أنشئ أول رابط بأداة create_short_link." };
      return {
        text:
          `الروابط المختصرة (${links.length}):\n` +
          links
            .map((l) => `- [${l.id}] ${base}/s/${l.code} → ${l.url}${l.title ? ` («${l.title}»)` : ""} | نقرات: ${Number(l.clicks || 0)}`)
            .join("\n"),
      };
    }

    case "delete_short_link": {
      if (args.confirm !== true) throw new ToolError("الحذف نهائي — أرسل confirm: true لتأكيد الحذف");
      const link = await findShortLink(args);
      await query("DELETE FROM short_links WHERE id = ?", [link.id]);
      return { text: `تم حذف الرابط المختصر «${link.code}» نهائيًا ✓` };
    }

    /* ═════════ المعلومات والإحصائيات ═════════ */

    case "get_site_info": {
      const s = await getSettings();
      const cats = await query<Record<string, any>>(
        `SELECT c.id, c.name, c.slug, (SELECT COUNT(*) FROM posts p WHERE p.category_id = c.id) AS count
         FROM categories c ORDER BY c.name`
      );
      const stats = await query<{ status: string; c: any }>("SELECT status, COUNT(*) AS c FROM posts GROUP BY status");
      const recent = await query<Record<string, any>>("SELECT id, title, slug, status FROM posts ORDER BY updated_at DESC LIMIT 5");
      const mediaC = await one<{ c: any }>("SELECT COUNT(*) AS c FROM media");
      const slC = await one<{ c: any }>("SELECT COUNT(*) AS c FROM short_links");
      const by = (st: string) => Number(stats.find((r) => r.status === st)?.c || 0);
      return {
        text:
          `معلومات المدونة:\n` +
          `- الاسم: ${s.site_name}\n` +
          `- الرابط: ${base}${base ? ` (المقالات: ${base}/posts)` : ""}\n` +
          `- الوصف: ${s.site_tagline}\n` +
          `- الكاتب: ${s.author_name}\n` +
          `- المقالات: منشورة ${by("published")} | مسودات ${by("draft")} | مجدولة ${by("scheduled")}\n` +
          `- صور الوسائط: ${Number(mediaC?.c || 0)} | الروابط المختصرة: ${Number(slC?.c || 0)}\n` +
          `التصنيفات: ${cats.map((c) => `${c.name} (${c.slug})`).join("، ") || "لا توجد"}\n` +
          `أحدث المقالات:\n${recent.map((p) => `- [${p.id}] «${p.title}» (${p.status}) — /post/${p.slug}`).join("\n") || "- لا يوجد"}`,
      };
    }

    case "blog_stats": {
      const rows = await query<{ status: string; c: any }>("SELECT status, COUNT(*) AS c FROM posts GROUP BY status");
      const views = await one<{ v: any }>("SELECT COALESCE(SUM(views), 0) AS v FROM posts");
      const cats = await one<{ c: any }>("SELECT COUNT(*) AS c FROM categories");
      const mediaC = await one<{ c: any }>("SELECT COUNT(*) AS c FROM media");
      const sl = await one<{ c: any; k: any }>("SELECT COUNT(*) AS c, COALESCE(SUM(clicks), 0) AS k FROM short_links");
      const by = (s: string) => Number(rows.find((r) => r.status === s)?.c || 0);
      return {
        text:
          `إحصائيات المدونة:\n` +
          `- منشورة: ${by("published")} | مسودات: ${by("draft")} | مجدولة: ${by("scheduled")}\n` +
          `- إجمالي المشاهدات: ${Number(views?.v || 0)}\n` +
          `- التصنيفات: ${Number(cats?.c || 0)} | صور الوسائط: ${Number(mediaC?.c || 0)}\n` +
          `- الروابط المختصرة: ${Number(sl?.c || 0)} (إجمالي نقراتها: ${Number(sl?.k || 0)})`,
      };
    }

    default:
      throw new ToolError(`أداة غير معروفة: ${name}`);
  }
}

/* ─────────────── تعريفات الأدوات (JSON Schema) ─────────────── */

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const bool = (description: string) => ({ type: "boolean", description });

export const TOOLS = [
  /* ═════ المقالات ═════ */
  {
    name: "create_post",
    description:
      "إنشاء مقال جديد كامل المواصفات في المدونة. المحتوى: مرّره في content_html بصيغة HTML مباشرة " +
      "(<h2>/<h3> عناوين أقسام، <p> فقرات، <ul>/<ol> قوائم، <blockquote> اقتباسات، <img> صور، <table> جداول، <pre><code> أكواد) " +
      "أو في content_markdown ليُحوَّل تلقائيًا إلى HTML منسق (أحدهما واجب). " +
      "لإدراج صورة: ارفعها أولًا بأداة upload_image ثم ضع رابطها في وسم <img>، وللغلاف مرّر معرفها في cover_media_id. " +
      "اكتب بالعربية الفصحى بأسلوب مدوني محترف، واستخدم ## للعناوين الفرعية الرئيسية والقوائم لتسهيل القراءة. " +
      "يُحفظ المقال كمسودة افتراضيًا لمراجعتك ما لم تطلب status=published.",
    inputSchema: {
      type: "object",
      properties: {
        title: str("عنوان المقال — جاذب وواضح"),
        content_html: str("محتوى المقال بصيغة HTML مباشرة — الخيار الأمثل لتنسيق كامل (لا تستخدمه مع content_markdown)"),
        content_markdown: str("بديل: المحتوى بصيغة Markdown يُحوَّل تلقائيًا إلى HTML منسق"),
        excerpt: str("مقتطف قصير للوصف — اختياري، يُولد تلقائيًا من بداية المقال إن تُرك فارغًا"),
        category: str("التصنيف — بالاسم أو بالرابط المختصر (مثال: ai) — اختياري، أو أنشئ تصنيفًا بأداة create_category"),
        tags: { type: "array", items: { type: "string" }, description: "وسوم المقال — اختياري" },
        status: { type: "string", enum: ["draft", "published", "scheduled"], description: "حالة المقال — الافتراضي draft (مسودة)" },
        published_at: str("تاريخ النشر ISO 8601 — يلزم عند الجدولة scheduled، مثل 2026-01-15T10:00:00Z"),
        featured: bool("مقال مميز في الصفحة الرئيسية — اختياري"),
        slug: str("رابط المقال المختصر — اختياري، يُولد من العنوان"),
        cover_media_id: num("معرف صورة الغلاف — من أداة upload_image أو list_media"),
        cover_url: str("أو رابط خارجي مباشر لصورة الغلاف"),
        og_media_id: num("معرف صورة المشاركة الاجتماعية (OG) — من أداة upload_image"),
        seo_title: str("عنوان SEO مخصص — اختياري"),
        seo_description: str("وصف SEO مخصص — اختياري"),
      },
      required: ["title"],
    },
  },
  {
    name: "update_post",
    description:
      "تحديث مقال موجود — حدد المقال بمعرفه (id) أو رابطه (slug)، ثم أرسل الحقول التي تريد تغييرها فقط. " +
      "المحتوى الجديد في content_html (HTML مباشر) أو content_markdown (يستبدل المحتوى كاملًا)، " +
      "ويمكن تغيير الغلاف (cover_media_id / cover_url) والتصنيف والوسوم وتاريخ النشر.",
    inputSchema: {
      type: "object",
      properties: {
        id: num("معرف المقال (أو استخدم slug)"),
        slug: str("رابط المقال المختصر الحالي (بديل عن id)"),
        title: str("عنوان جديد"),
        content_html: str("المحتوى الجديد بصيغة HTML مباشرة (يستبدل المحتوى كاملًا)"),
        content_markdown: str("بديل: المحتوى الجديد بصيغة Markdown"),
        excerpt: str("مقتطف جديد"),
        category: str("نقل المقال لتصنيف آخر بالاسم أو الرابط المختصر — أرسل قيمة فارغة لإزالة التصنيف"),
        tags: { type: "array", items: { type: "string" }, description: "وسوم جديدة" },
        status: { type: "string", enum: ["draft", "published", "scheduled"], description: "تغيير حالة المقال" },
        published_at: str("تاريخ نشر/جدولة جديد ISO 8601"),
        featured: bool("تمييز المقال أو إلغاء تمييزه"),
        slug_new: str("رابط مختصر جديد للمقال"),
        cover_media_id: num("معرف صورة غلاف جديدة — أو null لإزالة الغلاف"),
        cover_url: str("رابط خارجي لصورة الغلاف — أو فارغ لإزالته"),
        og_media_id: num("معرف صورة OG جديدة — أو null لإزالتها"),
        seo_title: str("عنوان SEO"),
        seo_description: str("وصف SEO"),
      },
    },
  },
  {
    name: "publish_post",
    description: "نشر مسودة فورًا — حدد المقال بمعرفه (id) أو رابطه (slug) ويصبح متاحًا للعامة مباشرة.",
    inputSchema: {
      type: "object",
      properties: { id: num("معرف المقال"), slug: str("أو رابط المقال") },
    },
  },
  {
    name: "list_posts",
    description: "عرض مقالات المدونة مع معرفاتها وحالاتها — استخدمها قبل التعديل لتعرف المعرفات.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["draft", "published", "scheduled"], description: "فلترة بالحالة — اختياري" },
        limit: num("أقصى عدد (1-50، الافتراضي 15)"),
      },
    },
  },
  {
    name: "get_post",
    description: "قراءة مقال كامل بمحتواه HTML — بمعرفه أو رابطه.",
    inputSchema: {
      type: "object",
      properties: { id: num("معرف المقال"), slug: str("أو رابط المقال") },
    },
  },
  {
    name: "delete_post",
    description: "حذف مقال نهائيًا — يتطلب confirm: true صراحةً. استخدمها بحذر شديد.",
    inputSchema: {
      type: "object",
      properties: { id: num("معرف المقال"), slug: str("أو رابط المقال"), confirm: bool("يجب إرسال true لتأكيد الحذف") },
      required: ["confirm"],
    },
  },

  /* ═════ الوسائط ═════ */
  {
    name: "upload_image",
    description:
      "رفع صورة إلى مكتبة الوسائط وإرجاع رابطها للاستخدام في المقالات. " +
      "الطريقة المفضلة: image_base64 (بيانات الصورة كاملة بترميز base64، ويُقبل أيضًا شكل data:image/...;base64,...) " +
      "أو image_url لجلب صورة من رابط مباشر. " +
      "الصيغ المدعومة: PNG وJPEG وGIF وWEBP وAVIF وSVG وBMP وICO، والحد الأقصى 6MB. " +
      "الناتج: معرف الصورة ورابطها — ضع الرابط في وسم <img> داخل المقال، أو مرّر المعرف في cover_media_id لجعلها الغلاف.",
    inputSchema: {
      type: "object",
      properties: {
        image_base64: str("بيانات الصورة بترميز base64 — الأسلوب المفضل للإيجنت"),
        image_url: str("بديل: رابط مباشر للصورة (http/https) تُجلب وتُخزن في المدونة"),
        filename: str("اسم ملف اختياري مثل cover.png — يُولد تلقائيًا إن تُرك"),
      },
    },
  },
  {
    name: "list_media",
    description: "عرض أحدث صور مكتبة الوسائط بمعرفاتها وروابطها — لإعادة استخدام صورة موجودة بدل رفع نسخة مكررة.",
    inputSchema: {
      type: "object",
      properties: { limit: num("أقصى عدد (1-50، الافتراضي 20)") },
    },
  },
  {
    name: "delete_media",
    description: "حذف صورة نهائيًا من مكتبة الوسائط — تُفصل تلقائيًا عن أغلفة المقالات التي تستخدمها (المقالات نفسها لا تُحذف). يتطلب confirm: true.",
    inputSchema: {
      type: "object",
      properties: { id: num("معرف الصورة"), confirm: bool("يجب إرسال true لتأكيد الحذف") },
      required: ["id", "confirm"],
    },
  },

  /* ═════ التصنيفات ═════ */
  {
    name: "list_categories",
    description: "عرض تصنيفات المدونة وعدد مقالات كل تصنيف — استخدمها قبل create_post لاختيار تصنيف صحيح.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_category",
    description: "إنشاء تصنيف جديد — مرّر الاسم (بالعربية مثل: أدوات الذكاء الاصطناعي) ويُولد الرابط اللاتيني المختصر تلقائيًا، أو حدده بنفسك.",
    inputSchema: {
      type: "object",
      properties: {
        name: str("اسم التصنيف بالعربية — مطلوب"),
        slug: str("رابط مختصر لاتيني اختياري مثل ai-tools — يُولد من الاسم إن تُرك"),
      },
      required: ["name"],
    },
  },
  {
    name: "update_category",
    description: "تعديل اسم أو رابط تصنيف — حدده بمعرفه (id) أو رابطه (slug).",
    inputSchema: {
      type: "object",
      properties: {
        id: num("معرف التصنيف"),
        slug: str("أو رابط التصنيف الحالي"),
        name: str("الاسم الجديد"),
        new_slug: str("الرابط المختصر الجديد — اختياري"),
      },
    },
  },
  {
    name: "delete_category",
    description: "حذف تصنيف نهائيًا — مقالاته تبقى لكن تصبح بلا تصنيف. يتطلب confirm: true.",
    inputSchema: {
      type: "object",
      properties: { id: num("معرف التصنيف"), slug: str("أو رابط التصنيف"), confirm: bool("يجب إرسال true لتأكيد الحذف") },
      required: ["confirm"],
    },
  },

  /* ═════ الروابط المختصرة ═════ */
  {
    name: "create_short_link",
    description:
      "إنشاء رابط مختصر على دومين موقعك بصيغة ‎/s/الكود يشير إلى أي رابط (مقال من المدونة أو موقع خارجي) — مثالي للمشاركة. " +
      "مرّر الرابط الأصلي (url)، وكودًا مخصصًا اختياريًا (3-30 حرفًا لاتينيًا/أرقامًا/شرطات)، وعنوانًا وصفيًا. " +
      "يعيد الرابط المختصر الجاهز للمشاركة، مع عداد نقرات تلقائي.",
    inputSchema: {
      type: "object",
      properties: {
        url: str("الرابط الأصلي الكامل (http/https) — مطلوب"),
        code: str("كود مخصص اختياري مثل ai-tools — يُولد تلقائيًا إن تُرك"),
        title: str("عنوان وصفي للرابط — اختياري"),
      },
      required: ["url"],
    },
  },
  {
    name: "list_short_links",
    description: "عرض الروابط المختصرة وعدد نقرات كل رابط.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "delete_short_link",
    description: "حذف رابط مختصر نهائيًا — حدده بمعرفه (id) أو كوده (code). يتطلب confirm: true.",
    inputSchema: {
      type: "object",
      properties: { id: num("معرف الرابط"), code: str("أو كود الرابط"), confirm: bool("يجب إرسال true لتأكيد الحذف") },
      required: ["confirm"],
    },
  },

  /* ═════ المعلومات ═════ */
  {
    name: "get_site_info",
    description:
      "نظرة شاملة على المدونة: الاسم والرابط والوصف والإحصائيات والتصنيفات وأحدث المقالات — " +
      "استخدمها أول ما تتصل لتفهم هوية المدونة قبل الكتابة، ولتعرف الرابط الأساسي لصياغة الروابط.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "blog_stats",
    description: "إحصائيات المدونة: المقالات بكل حالة، المشاهدات، التصنيفات، الصور، الروابط المختصرة ونقراتها.",
    inputSchema: { type: "object", properties: {} },
  },
];
