// أدوات MCP لمدونة ASBA AI — كتابة وإدارة المقالات من أي إيجنت ذكي
// تُستخدم من /api/mcp عبر بروتوكول MCP (Streamable HTTP بوضع عديم الحالة)
import { query, one, insert, update, nowISO } from "./db";
import { sanitizePostPayload, type PostPayload } from "./post-payload";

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
      // عنوان المقال نفسه هو h1، لذا # و ## تعانيران h2 (قسم رئيسي) و ### تصبح h3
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

/* ─────────────── أدوات مساعدة ─────────────── */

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
      cats.map((c) => `${c.name} (${c.slug})`).join("، ") || "لا توجد تصنيفات بعد"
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

function postLine(p: Record<string, any>): string {
  const cat = p.category_name ? ` | التصنيف: ${p.category_name}` : "";
  const date = p.published_at ? ` | نشر: ${String(p.published_at).slice(0, 10)}` : "";
  return `- [${p.id}] «${p.title}» — الحالة: ${p.status}${cat}${date} | /post/${p.slug}`;
}

function siteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "";
}

/* ─────────────── تنفيذ الأدوات ─────────────── */

export async function dispatchTool(name: string, args: Record<string, any>): Promise<{ text: string; isError?: boolean }> {
  switch (name) {
    case "create_post": {
      if (!args.title || !String(args.title).trim()) throw new ToolError("عنوان المقال مطلوب (title)");
      const content = args.content_html !== undefined
        ? String(args.content_html)
        : args.content_markdown !== undefined
        ? mdToHtml(String(args.content_markdown))
        : "";
      if (!content.trim()) throw new ToolError("المحتوى مطلوب — أرسله في content_markdown (Markdown يُحول تلقائيًا) أو content_html");

      const payload: PostPayload = {
        title: String(args.title),
        content,
        excerpt: args.excerpt !== undefined ? String(args.excerpt) : undefined,
        slug: args.slug !== undefined ? String(args.slug) : undefined,
        tags: normalizeTags(args),
        status: args.status !== undefined ? String(args.status) : "draft",
        published_at: args.published_at ? String(args.published_at) : null,
        featured: !!args.featured,
        seo_title: args.seo_title !== undefined ? String(args.seo_title) : undefined,
        seo_description: args.seo_description !== undefined ? String(args.seo_description) : undefined,
      };
      if (args.category !== undefined && String(args.category).trim()) {
        payload.category_id = (await resolveCategoryId(String(args.category))) ?? undefined;
      }

      const res = await sanitizePostPayload(payload);
      if (!("data" in res) || !res.data) throw new ToolError(String((res as any).error || "حمولة المقال غير صالحة"));
      const id = await insert("posts", {
        ...(res.data as Record<string, any>),
        views: 0,
        created_at: nowISO(),
        updated_at: nowISO(),
      });
      const base = siteUrl();
      return {
        text:
          `تم إنشاء المقال بنجاح ✓\n` +
          `المعرف: ${id}\n` +
          `العنوان: ${res.data.title}\n` +
          `الرابط: ${base}/post/${res.data.slug}\n` +
          `الحالة: ${res.data.status}${res.data.status === "draft" ? " (مسودة — راجعها ثم انشرها من لوحة التحكم أو اطلب من الإيجنت النشر بـ update_post)" : ""}`,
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

      const payload: PostPayload = {
        title: args.title !== undefined ? String(args.title) : existing.title,
        content: content !== undefined ? content : String(existing.content || ""),
        excerpt: args.excerpt !== undefined ? String(args.excerpt) : String(existing.excerpt || "") || undefined,
        slug: args.slug !== undefined ? String(args.slug) : existing.slug,
        category_id: args.category !== undefined && String(args.category).trim()
          ? (await resolveCategoryId(String(args.category))) ?? undefined
          : existing.category_id ?? undefined,
        tags,
        status: args.status !== undefined ? String(args.status) : existing.status,
        published_at: existing.published_at || null,
        featured: args.featured !== undefined ? !!args.featured : !!existing.featured,
        seo_title: args.seo_title !== undefined ? String(args.seo_title) : String(existing.seo_title || ""),
        seo_description: args.seo_description !== undefined ? String(args.seo_description) : String(existing.seo_description || ""),
      };
      const res = await sanitizePostPayload(payload, existing.id);
      if (!("data" in res) || !res.data) throw new ToolError(String((res as any).error || "حمولة المقال غير صالحة"));
      await update("posts", existing.id, { ...(res.data as Record<string, any>), updated_at: nowISO() });
      const base = siteUrl();
      return {
        text: `تم تحديث المقال «${res.data.title}» (المعرف ${existing.id}) ✓\nالحالة الآن: ${res.data.status}\nالرابط: ${base}/post/${res.data.slug}`,
      };
    }

    case "list_posts": {
      const status = args.status && ["draft", "published", "scheduled"].includes(String(args.status)) ? String(args.status) : "";
      const limit = Math.min(Math.max(parseInt(String(args.limit || 15), 10) || 15, 1), 50);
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
          `المقتطف: ${p.excerpt}\nالمحتوى (HTML):\n\n${p.content}`,
      };
    }

    case "delete_post": {
      if (args.confirm !== true) throw new ToolError("الحذف نهائي — أرسل confirm: true لتأكيد الحذف");
      const p = await findPost(args);
      await query("DELETE FROM posts WHERE id = ?", [p.id]);
      return { text: `تم حذف المقال «${p.title}» (المعرف ${p.id}) نهائيًا.` };
    }

    case "list_categories": {
      const cats = await query<Record<string, any>>(
        `SELECT c.id, c.name, c.slug, (SELECT COUNT(*) FROM posts p WHERE p.category_id = c.id) AS count
         FROM categories c ORDER BY c.name`
      );
      if (!cats.length) return { text: "لا توجد تصنيفات بعد." };
      return { text: `التصنيفات (${cats.length}):\n${cats.map((c) => `- ${c.name} (${c.slug}) — ${c.count} مقال`).join("\n")}` };
    }

    case "blog_stats": {
      const rows = await query<Record<string, any>>("SELECT status, COUNT(*) AS c FROM posts GROUP BY status");
      const views = await one<{ v: any }>("SELECT COALESCE(SUM(views), 0) AS v FROM posts");
      const cats = await one<{ c: number }>("SELECT COUNT(*) AS c FROM categories");
      const by = (s: string) => Number(rows.find((r) => r.status === s)?.c || 0);
      return {
        text:
          `إحصائيات المدونة:\n` +
          `- منشورة: ${by("published")}\n- مسودات: ${by("draft")}\n- مجدولة: ${by("scheduled")}\n` +
          `- إجمالي المشاهدات: ${Number(views?.v || 0)}\n- التصنيفات: ${Number(cats?.c || 0)}`,
      };
    }

    default:
      throw new ToolError(`أداة غير معروفة: ${name}`);
  }
}

/* ─────────────── تعريفات الأدوات (JSON Schema) ─────────────── */

const str = (description: string) => ({ type: "string", description });

export const TOOLS = [
  {
    name: "create_post",
    description:
      "إنشاء مقال جديد في المدونة. اكتب المحتوى في content_markdown بصيغة Markdown (يُحول تلقائيًا إلى HTML منسق). " +
      "اكتب بالعربية الفصحى بأسلوب مدوني محترف، واستخدم ## للعناوين الفرعية الرئيسية والقوائم لتسهيل القراءة. " +
      "المقال يُحفظ كمسودة افتراضيًا ما لم تطلب status=published.",
    inputSchema: {
      type: "object",
      properties: {
        title: str("عنوان المقال — جاذب وواضح"),
        content_markdown: str("المحتوى بصيغة Markdown (مفضل) — استخدم ## للعناوين الفرعية والقوائم"),
        content_html: str("بديل: المحتوى جاهزًا بصيغة HTML مباشرة (لا تستخدمه مع content_markdown)"),
        excerpt: str("مقتطف قصير للوصف — اختياري، يُولد تلقائيًا من بداية المقال إن تُرك فارغًا"),
        category: str("التصنيف — بالاسم أو بالرابط المختصر، مثال: ai أو tutorials — اختياري"),
        tags: { type: "array", items: { type: "string" }, description: "وسوم المقال — اختياري" },
        status: { type: "string", enum: ["draft", "published", "scheduled"], description: "حالة المقال — الافتراضي draft (مسودة)" },
        published_at: str("تاريخ النشر ISO 8601 — يلزم عند الجدولة scheduled"),
        featured: { type: "boolean", description: "مقال مميز في الصفحة الرئيسية — اختياري" },
        slug: str("رابط المقال المختصر — اختياري، يُولد من العنوان"),
        seo_title: str("عنوان SEO مخصص — اختياري"),
        seo_description: str("وصف SEO مخصص — اختياري"),
      },
      required: ["title", "content_markdown"],
    },
  },
  {
    name: "update_post",
    description: "تحديث مقال موجود — حدد المقال بمعرفه (id) أو رابطه (slug)، ثم أرسل الحقول التي تريد تغييرها فقط.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number", description: "معرف المقال (أو استخدم slug)" },
        slug: str("رابط المقال المختصر الحالي (بديل عن id)"),
        title: str("عنوان جديد"),
        content_markdown: str("المحتوى الجديد بصيغة Markdown (يستبدل المحتوى كاملًا)"),
        content_html: str("بديل: المحتوى الجديد بصيغة HTML"),
        excerpt: str("مقتطف جديد"),
        category: str("نقل المقال لتصنيف آخر بالاسم أو الرابط"),
        tags: { type: "array", items: { type: "string" }, description: "وسوم جديدة" },
        status: { type: "string", enum: ["draft", "published", "scheduled"], description: "تغيير حالة المقال — مثلاً نشر مسودة بـ published" },
        featured: { type: "boolean", description: "تمييز المقال أو إلغاء تمييزه" },
        seo_title: str("عنوان SEO"),
        seo_description: str("وصف SEO"),
      },
    },
  },
  {
    name: "list_posts",
    description: "عرض مقالات المدونة مع معرفاتها وحالاتها — استخدمها قبل التعديل لتعرف المعرفات.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["draft", "published", "scheduled"], description: "فلترة بالحالة — اختياري" },
        limit: { type: "number", description: "أقصى عدد (1-50، الافتراضي 15)" },
      },
    },
  },
  {
    name: "get_post",
    description: "قراءة مقال كامل بالمحتوى — بمعرفه أو رابطه.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number", description: "معرف المقال" },
        slug: str("أو رابط المقال"),
      },
    },
  },
  {
    name: "delete_post",
    description: "حذف مقال نهائيًا — يتطلب confirm: true صراحةً. استخدمها بحذر شديد.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number", description: "معرف المقال" },
        slug: str("أو رابط المقال"),
        confirm: { type: "boolean", description: "يجب إرسال true لتأكيد الحذف" },
      },
      required: ["confirm"],
    },
  },
  {
    name: "list_categories",
    description: "عرض تصنيفات المدونة وعدد مقالات كل تصنيف — استخدمها قبل create_post لاختيار تصنيف صحيح.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "blog_stats",
    description: "إحصائيات المدونة: عدد المقالات بكل حالة، إجمالي المشاهدات، عدد التصنيفات.",
    inputSchema: { type: "object", properties: {} },
  },
];
