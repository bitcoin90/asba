"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson, PageHeader, Spinner, StatusBanner } from "@/components/admin/adminui";

const TOOLS_LIST: { group: string; name: string; desc: string }[] = [
  // المقالات
  { group: "المقالات", name: "create_post", desc: "إنشاء مقال كامل — المحتوى بصيغة HTML مباشرة (h2، فقرات، قوائم، صور، جداول) أو Markdown يُحول تلقائيًا، مع غلاف ووسوم وSEO — يُحفظ كمسودة افتراضيًا" },
  { group: "المقالات", name: "update_post", desc: "تعديل مقال — المحتوى أو التصنيف أو الغلاف أو الحالة أو رابط المقال" },
  { group: "المقالات", name: "publish_post", desc: "نشر مسودة فورًا لتصبح متاحة للعامة" },
  { group: "المقالات", name: "list_posts", desc: "عرض المقالات ومعرفاتها وحالاتها — خطوة قبل التعديل" },
  { group: "المقالات", name: "get_post", desc: "قراءة مقال كاملًا بمحتواه" },
  { group: "المقالات", name: "delete_post", desc: "حذف نهائي — يتطلب تأكيدًا صريحًا confirm: true" },
  // الوسائط
  { group: "الوسائط", name: "upload_image", desc: "رفع صورة إلى مكتبة الوسائط (base64 أو رابط مباشر) وإرجاع رابطها للتضمين داخل المقالات أو كغلاف" },
  { group: "الوسائط", name: "list_media", desc: "عرض صور مكتبة الوسائط بروابطها — لإعادة الاستخدام بدل رفع نسخة مكررة" },
  { group: "الوسائط", name: "delete_media", desc: "حذف صورة نهائيًا — يؤكد بـ confirm: true" },
  // التصنيفات
  { group: "التصنيفات", name: "list_categories", desc: "عرض التصنيفات المتاحة وعدد مقالاتها" },
  { group: "التصنيفات", name: "create_category", desc: "إنشاء تصنيف جديد — يُولد رابطه المختصر تلقائيًا" },
  { group: "التصنيفات", name: "update_category", desc: "تعديل اسم أو رابط تصنيف دون كسر روابطه القديمة" },
  { group: "التصنيفات", name: "delete_category", desc: "حذف تصنيف — مقالاته تبقى بلا تصنيف (لا تُحذف)" },
  // الروابط المختصرة
  { group: "الروابط المختصرة", name: "create_short_link", desc: "إنشاء رابط مختصر ‎/s/كود على دومين موقعك مع عداد نقرات — لأي رابط داخلي أو خارجي" },
  { group: "الروابط المختصرة", name: "list_short_links", desc: "عرض الروابط المختصرة وعدد نقرات كل رابط" },
  { group: "الروابط المختصرة", name: "delete_short_link", desc: "حذف رابط مختصر نهائيًا — يؤكد بـ confirm: true" },
  // معلومات
  { group: "المعلومات", name: "get_site_info", desc: "نظرة شاملة للإيجنت على المدونة: الاسم والرابط والإحصائيات والتصنيفات وأحدث المقالات — أول أداة يستدعيها الإيجنت" },
  { group: "المعلومات", name: "blog_stats", desc: "إحصائيات كاملة: المقالات والمشاهدات والتصنيفات والصور والروابط المختصرة ونقراتها" },
];

const GROUP_ORDER = ["المقالات", "الوسائط", "التصنيفات", "الروابط المختصرة", "المعلومات"];

export default function McpPage() {
  const [key, setKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [regenerating, setRegenerating] = useState(false);
  const [status, setStatus] = useState<{ type: "ok" | "error" | ""; text: string }>({ type: "", text: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const json = await fetchJson<{ key: string; created: boolean }>("/api/admin/mcp-key");
      setKey(json.key);
      if (json.created) setStatus({ type: "ok", text: "تم توليد مفتاح الاتصال تلقائيًا لأول مرة" });
    } catch (e: any) {
      setStatus({ type: "error", text: e.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus({ type: "ok", text: `تم نسخ ${label}` });
    } catch {
      setStatus({ type: "error", text: `انسخ يدويًا: ${text}` });
    }
  }

  async function regenerate() {
    if (!confirm("إعادة توليد المفتاح ستوقف عمل كل الإيجنتات المرتبطة بالمفتاح الحالي — ستحتاج لتحديث المفتاح عندها. متابعة؟")) return;
    setRegenerating(true);
    try {
      const json = await fetchJson<{ key: string }>("/api/admin/mcp-key", { method: "POST" });
      setKey(json.key);
      setStatus({ type: "ok", text: "تم توليد مفتاح جديد — حدّث المفتاح عند إيجنتاتك المرتبطة" });
    } catch (e: any) {
      setStatus({ type: "error", text: e.message });
    } finally {
      setRegenerating(false);
    }
  }

  const serverUrl = typeof window !== "undefined" ? `${window.location.origin}/api/mcp` : "/api/mcp";
  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        "asba-blog": {
          url: serverUrl,
          headers: { Authorization: `Bearer ${key || "<المفتاح من لوحة التحكم>"}` },
        },
      },
    },
    null,
    2
  );

  return (
    <>
      <PageHeader
        title="اتصال الإيجنت الذكي (MCP)"
        desc="اربط مدونتك بأي إيجنت ذكاء اصطناعي عبر بروتوكول MCP — 18 أداة كاملة: كتابة مقالات HTML، رفع صور، تصنيفات، روابط مختصرة، وكل ما يلزم ليكتب وينشر نيابة عنك."
      />
      <StatusBanner status={status} />

      {loading ? (
        <Spinner />
      ) : (
        <>
          {/* رابط الخادم */}
          <div className="card mb-6 p-5">
            <h3 className="mb-3 text-sm font-bold text-zinc-700 dark:text-zinc-300">رابط الخادم — انسخه كما هو في إعدادات الإيجنت</h3>
            <div className="flex flex-wrap items-center gap-3">
              <code className="flex-1 rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-bold text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200" dir="ltr">
                {serverUrl}
              </code>
              <button onClick={() => copy(serverUrl, "رابط الخادم")} className="btn-ghost !py-2 text-xs">
                نسخ الرابط
              </button>
            </div>
          </div>

          {/* مفتاح الاتصال */}
          <div className="card mb-6 p-5">
            <h3 className="mb-3 text-sm font-bold text-zinc-700 dark:text-zinc-300">مفتاح الاتصال السري</h3>
            <div className="flex flex-wrap items-center gap-3">
              <code
                className="flex-1 truncate rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-bold text-emerald-400 dark:bg-black"
                dir="ltr"
              >
                {key}
              </code>
              <button onClick={() => copy(key, "المفتاح")} className="btn-ghost !py-2 text-xs">
                نسخ المفتاح
              </button>
              <button onClick={regenerate} disabled={regenerating} className="btn bg-amber-50 !py-2 text-xs text-amber-700 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-400">
                {regenerating ? "جارٍ التوليد…" : "إعادة توليد"}
              </button>
            </div>
            <p className="mt-3 text-xs leading-6 text-zinc-500">
              ⚠️ المفتاح يمنح صلاحية كتابة كاملة على مدونتك — لا تشاركه في مكان عام، وأعد توليده فورًا لو تسرب.
              إعادة التوليد تلغي المفتاح القديم.
            </p>
          </div>

          {/* تعليمات الربط */}
          <div className="card mb-6 p-5">
            <h3 className="mb-4 text-sm font-bold text-zinc-700 dark:text-zinc-300">طريقة الربط حسب الأداة</h3>
            <div className="space-y-4 text-sm leading-7 text-zinc-600 dark:text-zinc-400">
              <div>
                <p className="font-bold text-zinc-800 dark:text-zinc-200">ChatGPT (الموصلات المخصصة)</p>
                <p>
                  الإعدادات ← الموصلات (Connectors) ← إنشاء موصل — ضع رابط الخادم، وفي المصادقة اختر
                  «بدون مصادقة» واستخدم الرابط مع المفتاح بصيغة: <code dir="ltr">{serverUrl}?key=...</code>
                </p>
              </div>
              <div>
                <p className="font-bold text-zinc-800 dark:text-zinc-200">Claude (الويب وسطح المكتب)</p>
                <p>
                  الإعدادات ← الموصلات (Connectors) ← إضافة موصل مخصص — ضع رابط الخادم واختر مصادقة مخصصة
                  بنوع Bearer وقيمة المفتاح. ثم فعّل الموصل في المحادثة واكتب: «اكتب مقالًا عن… وانشره كمسودة».
                </p>
              </div>
              <div>
                <p className="font-bold text-zinc-800 dark:text-zinc-200">Cursor وVS Code وغيرها (ملف الإعداد)</p>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-zinc-900 p-4 text-xs leading-6 text-zinc-100" dir="ltr">
                  {cursorConfig}
                </pre>
              </div>
            </div>
          </div>

          {/* الأدوات المتاحة */}
          <div className="card p-5">
            <h3 className="mb-4 text-sm font-bold text-zinc-700 dark:text-zinc-300">الأدوات المتاحة للإيجنت ({TOOLS_LIST.length})</h3>
            <div className="space-y-5">
              {GROUP_ORDER.map((g) => (
                <div key={g}>
                  <p className="mb-2 text-xs font-black tracking-wide text-[var(--brand)]">{g}</p>
                  <ul className="space-y-3">
                    {TOOLS_LIST.filter((t) => t.group === g).map((t) => (
                      <li key={t.name} className="flex flex-wrap items-start gap-2 border-b border-zinc-100 pb-3 last:border-0 last:pb-0 dark:border-zinc-800">
                        <code className="rounded bg-zinc-100 px-2 py-1 text-xs font-bold text-[var(--brand)] dark:bg-zinc-800" dir="ltr">
                          {t.name}
                        </code>
                        <span className="flex-1 text-xs leading-6 text-zinc-600 dark:text-zinc-400">{t.desc}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-4 rounded-lg bg-blue-50 p-3 text-xs leading-6 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
              💡 نصيحة: الإيجنت يكتب المقالات بصيغة HTML مباشرة (عناوين وقوائم وصور وجداول)، ويرفع أي صورة يحتاجها بنفسه عبر upload_image ويضعها داخل المقال أو كغلاف.
              اطلب حفظ المقالات كمسودة أولًا لمراجعتها، أو اسمح بالنشر المباشر بطلب status=published.
            </p>
          </div>
        </>
      )}
    </>
  );
}
