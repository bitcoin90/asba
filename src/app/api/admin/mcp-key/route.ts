// إدارة مفتاح اتصال الإيجنت (MCP) — توليد وإعادة توليد
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { requireAuth } from "@/lib/auth";
import { ensureData } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/settings";

function generateKey(): string {
  return `mcp_${crypto.randomBytes(24).toString("base64url")}`;
}

export async function GET(req: NextRequest) {
  const session = await requireAuth(req);
  if (!session) return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
  await ensureData();
  let key = await getSetting("mcp_api_key");
  let created = false;
  if (!key) {
    key = generateKey();
    await setSetting("mcp_api_key", key);
    created = true;
  }
  return NextResponse.json({ key, created });
}

export async function POST(req: NextRequest) {
  const session = await requireAuth(req);
  if (!session) return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
  await ensureData();
  const key = generateKey();
  await setSetting("mcp_api_key", key);
  return NextResponse.json({ key });
}

export const dynamic = "force-dynamic";
