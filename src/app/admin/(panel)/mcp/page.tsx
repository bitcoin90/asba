"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson, PageHeader, Spinner, StatusBanner } from "@/components/admin/adminui";

const TOOLS_LIST: { name: string; desc: string }[] = [
  { name: "create_post", desc: "إنشاء مقال جديد — يكتب المحتوى بـ Markdown ويُحول تلقائيًا إلى تنسيق المدونة، ويُحفظ كمسودة افتراضيًا" },
  { name: "update_post", desc: "تعديل مقال موجود — تغيير العنوان أو المحتوى أو التصنيف أو الحالة (مثل نشر مسودة)" },
  { name: "list_posts", desc: "عرض المقالات ومعرفاتها وحالاتها — خطوة قبل التعديل" },
  { name: "get_post", desc: "قراءة مقال كاملًا بالمحتوى" },
  { name: "delete_post", desc: "حذف نهائي — يتطلب تأكيدًا صريحًا confirm: true" },
  { name: "list_categories", desc: "عرض التصنيفات المتاحة وعدد مقالاتها" },
  { name: "blog_stats", desc: "إحصائيات المدونة: عدد المقالات والمشاهدات والتصنيفات" },
];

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
        desc="اربط مدونتك بأي إيجنت ذكاء اصطناعي عبر بروتوكول MCP ليكتب المقالات ويديرها نيابة عنك — رابط خادم واحد ومفتاح خاص."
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
            <ul className="space-y-3">
              {TOOLS_LIST.map((t) => (
                <li key={t.name} className="flex flex-wrap items-start gap-2 border-b border-zinc-100 pb-3 last:border-0 last:pb-0 dark:border-zinc-800">
                  <code className="rounded bg-zinc-100 px-2 py-1 text-xs font-bold text-[var(--brand)] dark:bg-zinc-800" dir="ltr">
                    {t.name}
                  </code>
                  <span className="flex-1 text-xs leading-6 text-zinc-600 dark:text-zinc-400">{t.desc}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 rounded-lg bg-blue-50 p-3 text-xs leading-6 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
              💡 نصيحة: اطلب من الإيجنت دائمًا حفظ المقالات كمسودة أولًا وستراها في صفحة المقالات لمراجعتها ونشرها —
              أو اسمح له بالنشر المباشر بطلب status=published.
            </p>
          </div>
        </>
      )}
    </>
  );
}
