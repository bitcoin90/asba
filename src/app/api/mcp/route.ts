// خادم MCP لمدونة ASBA AI — بروتوكول Model Context Protocol عبر HTTP (وضع عديم الحالة)
// أي إيجنت (ChatGPT / Claude / Cursor / غيرها) يتصل بـ /api/mcp بعدالة JSON-RPC
// المصادقة: Authorization: Bearer <مفتاح> أو ?key=<مفتاح> — يُدار من /admin/mcp
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { ensureData } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { TOOLS, dispatchTool } from "@/lib/mcpTools";

const LATEST_PROTOCOL = "2025-06-18";

/** أصل الموقع من ترويسات الطلب — ليبني الأدوات روابط مطلقة صحيحة خلف نطاق Vercel */
function originOf(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (!host) return req.nextUrl.origin;
  const proto = req.headers.get("x-forwarded-proto") || (/^(localhost|127\.|\[::1\])/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

function jsonrpc(id: unknown, result: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id, result });
}

function rpcError(id: unknown, code: number, message: string, status = 200) {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status });
}

const notification = () => new NextResponse(null, { status: 202 });

async function checkKey(req: NextRequest): Promise<boolean> {
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const urlKey = req.nextUrl.searchParams.get("key") || "";
  const provided = bearer || urlKey;
  if (!provided) return false;
  const stored = await getSetting("mcp_api_key");
  if (!stored) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(stored, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  await ensureData();

  if (!(await checkKey(req))) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "مفتاح غير صالح — أرسل Authorization: Bearer <المفتاح> أو أضف ?key=<المفتاح> للرابط. المفتاح من لوحة التحكم ← اتصال الإيجنت" },
      },
      { status: 401 }
    );
  }

  let msg: any;
  try {
    msg = await req.json();
  } catch {
    return rpcError(null, -32700, "Parse error — الجسم ليس JSON صالحًا");
  }

  const { id, method, params } = msg || {};
  if (!method || typeof method !== "string") return rpcError(id, -32600, "Invalid Request");

  switch (method) {
    case "initialize": {
      const requested = String(params?.protocolVersion || "");
      const version = /^20\d\d-\d\d-\d\d$/.test(requested) ? requested : LATEST_PROTOCOL;
      return jsonrpc(id, {
        protocolVersion: version,
        capabilities: { tools: {} },
        serverInfo: { name: "asba-blog", title: "خادم MCP لمدونة ASBA AI", version: "1.1.0" },
      });
    }

    // إشعارات لا تطلب ردًا
    case "notifications/initialized":
    case "notifications/cancelled":
    case "notifications/roots/list_changed":
      return notification();

    case "ping":
      return jsonrpc(id, {});

    case "tools/list":
      return jsonrpc(id, { tools: TOOLS });

    case "tools/call": {
      const name = String(params?.name || "");
      if (!TOOLS.some((t) => t.name === name)) {
        return jsonrpc(id, {
          content: [{ type: "text", text: `أداة غير معروفة: «${name}». الأدوات المتاحة: ${TOOLS.map((t) => t.name).join(", ")}` }],
          isError: true,
        });
      }
      try {
        const r = await dispatchTool(name, (params?.arguments as Record<string, any>) || {}, originOf(req));
        return jsonrpc(id, { content: [{ type: "text", text: r.text }], ...(r.isError ? { isError: true } : {}) });
      } catch (e: any) {
        return jsonrpc(id, { content: [{ type: "text", text: e?.message || "خطأ داخلي" }], isError: true });
      }
    }

    default:
      if (id === undefined || id === null) return notification();
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export async function GET() {
  return new NextResponse("ASBA AI Blog MCP Server — استخدم POST مع JSON-RPC (بروتوكول MCP Streamable HTTP)", {
    status: 405,
    headers: { Allow: "POST", "content-type": "text/plain; charset=utf-8" },
  });
}

export const dynamic = "force-dynamic";
