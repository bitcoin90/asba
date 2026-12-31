#!/bin/bash
# اختبار شامل لخادم MCP للمدونة — 18 أداة — يُشغل محليًا على منفذ 3106
set -e
cd /home/z/my-project/download/asba-ai
PORT=3106
BASE="http://localhost:$PORT"

U=$(grep '^ADMIN_USERNAME=' .env.local | cut -d= -f2 | tr -d '"')
P=$(grep '^ADMIN_PASSWORD=' .env.local | cut -d= -f2 | tr -d '"')

pkill -f "next start" 2>/dev/null || true
sleep 1
(npx next start -p $PORT > /tmp/next-mcp.log 2>&1 &)
sleep 8

call() { # call <json-file> — يطبع الرد كنص
  curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" -d "@$1"
}
tool_text() { # tool_text <json-file> — يستخرج نص الأداة من الرد
  call "$1" | python3 -c "import json,sys; d=json.load(sys.stdin); r=d.get('result',{}); print(('ERROR: ' + (d.get('error') or {}).get('message','?')) if not r or r.get('isError') else r['content'][0]['text'])"
}

echo "=== 1) بدون مفتاح → 401 ==="
curl -s -o /dev/null -w "%{http_code}\n" -X POST $BASE/api/mcp -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'

echo "=== 2) مفتاح خاطئ → 401 ==="
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$BASE/api/mcp?key=wrong-key-123" \
  -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

echo "=== 3) جلب المفتاح من لوحة التحكم ==="
curl -s -c /tmp/mcp-jar.txt -X POST $BASE/api/admin/login -H "content-type: application/json" \
  -d "{\"username\":\"$U\",\"password\":\"$P\"}" > /dev/null
KEY=$(curl -s -b /tmp/mcp-jar.txt $BASE/api/admin/mcp-key | python3 -c "import json,sys; print(json.load(sys.stdin)['key'])")
echo "key: ${KEY:0:12}..."

echo "=== 4) initialize (مصادقة Bearer) ==="
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","clientInfo":{"name":"test"}}}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin)['result']; print('protocol:', d['protocolVersion'], '| server:', d['serverInfo']['name'], d['serverInfo']['version'])"

echo "=== 5) notifications/initialized → 202 ==="
curl -s -o /dev/null -w "%{http_code}\n" -X POST $BASE/api/mcp -H "content-type: application/json" \
  -H "Authorization: Bearer $KEY" -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'

echo "=== 6) tools/list → 18 أداة ==="
curl -s -X POST "$BASE/api/mcp?key=$KEY" -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin); ts=[t['name'] for t in d['result']['tools']]; print('count:', len(ts)); print('tools:', ', '.join(ts))"

echo "=== 7) get_site_info ==="
echo '{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"get_site_info","arguments":{}}}' > /tmp/mcp-req.json
tool_text /tmp/mcp-req.json | head -6

echo "=== 8) upload_image (PNG حقيقية base64) ==="
PNG_B64=$(python3 - << 'EOF'
import base64, struct, zlib
def chunk(t, d):
    c = struct.pack('>I', len(d)) + t + d
    return c + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
sig = b'\x89PNG\r\n\x1a\n'
ihdr = chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0))
idat = chunk(b'IDAT', zlib.compress(b'\x00\xff\x00\x00'))
iend = chunk(b'IEND', b'')
print(base64.b64encode(sig + ihdr + idat + iend).decode())
EOF
)
python3 - "$PNG_B64" > /tmp/mcp-req.json << 'EOF'
import json, sys
print(json.dumps({"jsonrpc":"2.0","id":20,"method":"tools/call","params":{"name":"upload_image","arguments":{"image_base64": sys.argv[1], "filename": "mcp-test.png"}}}))
EOF
UPLOAD_TXT=$(tool_text /tmp/mcp-req.json)
echo "$UPLOAD_TXT"
MEDIA_ID=$(echo "$UPLOAD_TXT" | python3 -c "import sys,re; m=re.search(r'المعرف: (\d+)', sys.stdin.read()); print(m.group(1) if m else '')")
echo "media id: $MEDIA_ID"

echo "=== 9) ملف غير صورة → رفض ==="
python3 > /tmp/mcp-req.json << 'EOF'
import json, base64
print(json.dumps({"jsonrpc":"2.0","id":21,"method":"tools/call","params":{"name":"upload_image","arguments":{"image_base64": base64.b64encode(b"this is definitely not an image file at all").decode(), "filename": "bad.txt"}}}))
EOF
tool_text /tmp/mcp-req.json | head -2

echo "=== 10) عرض الصورة عبر /api/media/ID → 200 image/png ==="
curl -s -o /dev/null -w "status=%{http_code} type=%{content_type}\n" "$BASE/api/media/$MEDIA_ID"

echo "=== 11) list_media ==="
echo '{"jsonrpc":"2.0","id":22,"method":"tools/call","params":{"name":"list_media","arguments":{}}}' > /tmp/mcp-req.json
tool_text /tmp/mcp-req.json | head -3

echo "=== 12) create_post بصيغة HTML + غلاف ==="
python3 - "$MEDIA_ID" > /tmp/mcp-req.json << 'EOF'
import json, sys
mid = int(sys.argv[1])
print(json.dumps({"jsonrpc":"2.0","id":23,"method":"tools/call","params":{"name":"create_post","arguments":{
  "title": "مقال اختبار الأدوات الكاملة MCP",
  "content_html": "<h2>قسم أول</h2><p>فقرة <strong>عريضة</strong> بصيغة HTML مباشرة.</p><ul><li>نقطة أولى</li><li>نقطة ثانية</li></ul><blockquote><p>اقتباس</p></blockquote><img src=\"/api/media/" + str(mid) + "\" alt=\"صورة اختبار\">",
  "cover_media_id": mid,
  "status": "draft",
  "tags": ["mcp", "اختبار"]
}}}, ensure_ascii=False))
EOF
CREATE_TXT=$(tool_text /tmp/mcp-req.json)
echo "$CREATE_TXT"
POST_ID=$(echo "$CREATE_TXT" | python3 -c "import sys,re; m=re.search(r'المعرف: (\d+)', sys.stdin.read()); print(m.group(1) if m else '')")
echo "post id: $POST_ID"

echo "=== 13) create_post بمحتوى Markdown (ما زال يعمل) ==="
python3 > /tmp/mcp-req.json << 'EOF'
import json
print(json.dumps({"jsonrpc":"2.0","id":24,"method":"tools/call","params":{"name":"create_post","arguments":{
  "title": "مقال اختبار MCP بصيغة Markdown",
  "content_markdown": "مقدمة قصيرة.\n\n## عنوان فرعي\n\nنص **عريض** و*مائل*.",
  "status": "draft"
}}}, ensure_ascii=False))
EOF
MD_TXT=$(tool_text /tmp/mcp-req.json)
echo "$MD_TXT"
MD_POST_ID=$(echo "$MD_TXT" | python3 -c "import sys,re; m=re.search(r'المعرف: (\d+)', sys.stdin.read()); print(m.group(1) if m else '')")

echo "=== 14) التحقق من الحفظ في Turso (HTML + غلاف) ==="
node -e '
import("@libsql/client").then(async ({ createClient }) => {
  const fs = await import("node:fs");
  const env = fs.readFileSync(".env.local", "utf8");
  const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1]?.trim().replace(/^["\x27]|["\x27]$/g, "");
  const db = createClient({ url: get("LIBSQL_URL"), authToken: get("LIBSQL_AUTH_TOKEN") });
  const r = await db.execute({ sql: "SELECT id, status, cover_media_id, content FROM posts WHERE id = ?", args: ['"$POST_ID"'] });
  const row = r.rows[0];
  const ok = (cond, label) => console.log(label, cond ? "OK" : "FAIL");
  ok(row.status === "draft", "status=draft:");
  ok(Number(row.cover_media_id) === '"$MEDIA_ID"', "cover set:");
  for (const tag of ["<h2>", "<strong>", "<ul>", "<blockquote>", "<img"]) ok(String(row.content).includes(tag), tag + ":");
});'

echo "=== 15) create_category ثم update_post بنقله إليه ==="
python3 > /tmp/mcp-req.json << 'EOF'
import json
print(json.dumps({"jsonrpc":"2.0","id":25,"method":"tools/call","params":{"name":"create_category","arguments":{"name": "تصنيف اختبار MCP"}}}, ensure_ascii=False))
EOF
CAT_TXT=$(tool_text /tmp/mcp-req.json)
echo "$CAT_TXT"
CAT_SLUG=$(echo "$CAT_TXT" | python3 -c "import sys,re; m=re.search(r'الرابط المختصر: (\S+)', sys.stdin.read()); print(m.group(1) if m else '')")
echo "cat slug: $CAT_SLUG"
# نمرر id المقال مع التصنيف
python3 - "$CAT_SLUG" "$POST_ID" > /tmp/mcp-req.json << 'EOF'
import json, sys
print(json.dumps({"jsonrpc":"2.0","id":26,"method":"tools/call","params":{"name":"update_post","arguments":{"id": int(sys.argv[2]), "category": sys.argv[1]}}}, ensure_ascii=False))
EOF
tool_text /tmp/mcp-req.json

echo "=== 16) update_category (تغيير الاسم فقط — الرابط يبقى) ==="
python3 - "$CAT_SLUG" > /tmp/mcp-req.json << 'EOF'
import json, sys
print(json.dumps({"jsonrpc":"2.0","id":27,"method":"tools/call","params":{"name":"update_category","arguments":{"slug": sys.argv[1], "name": "تصنيف اختبار MCP معدل"}}}, ensure_ascii=False))
EOF
tool_text /tmp/mcp-req.json

echo "=== 17) publish_post ==="
python3 - "$POST_ID" > /tmp/mcp-req.json << 'EOF'
import json, sys
print(json.dumps({"jsonrpc":"2.0","id":28,"method":"tools/call","params":{"name":"publish_post","arguments":{"id": int(sys.argv[1])}}}))
EOF
tool_text /tmp/mcp-req.json

echo "=== 18) create_short_link (كود مخصص) ==="
python3 > /tmp/mcp-req.json << 'EOF'
import json
print(json.dumps({"jsonrpc":"2.0","id":29,"method":"tools/call","params":{"name":"create_short_link","arguments":{"url": "https://www.asba.pw/posts", "code": "mcptest1", "title": "رابط اختبار"}}}, ensure_ascii=False))
EOF
tool_text /tmp/mcp-req.json

echo "=== 19) توجيه /s/mcptest1 → 302 ==="
curl -s -o /dev/null -w "status=%{http_code} → %{redirect_url}\n" "$BASE/s/mcptest1"

echo "=== 20) list_short_links ==="
echo '{"jsonrpc":"2.0","id":30,"method":"tools/call","params":{"name":"list_short_links","arguments":{}}}' > /tmp/mcp-req.json
tool_text /tmp/mcp-req.json | head -3

echo "=== 21) delete_short_link بدون تأكيد → خطأ ==="
echo '{"jsonrpc":"2.0","id":31,"method":"tools/call","params":{"name":"delete_short_link","arguments":{"code":"mcptest1"}}}' > /tmp/mcp-req.json
tool_text /tmp/mcp-req.json | head -2

echo "=== 22) delete_short_link مع تأكيد ==="
echo '{"jsonrpc":"2.0","id":32,"method":"tools/call","params":{"name":"delete_short_link","arguments":{"code":"mcptest1","confirm":true}}}' > /tmp/mcp-req.json
tool_text /tmp/mcp-req.json

echo "=== 23) delete_category مع تأكيد → المقال يبقى بلا تصنيف ==="
echo '{"jsonrpc":"2.0","id":33,"method":"tools/call","params":{"name":"delete_category","arguments":{"slug":"__CAT_SLUG__","confirm":true}}}' > /tmp/mcp-req.json
sed -i "s/__CAT_SLUG__/$CAT_SLUG/" /tmp/mcp-req.json
tool_text /tmp/mcp-req.json
node -e '
import("@libsql/client").then(async ({ createClient }) => {
  const fs = await import("node:fs");
  const env = fs.readFileSync(".env.local", "utf8");
  const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1]?.trim().replace(/^["\x27]|["\x27]$/g, "");
  const db = createClient({ url: get("LIBSQL_URL"), authToken: get("LIBSQL_AUTH_TOKEN") });
  const r = await db.execute({ sql: "SELECT category_id FROM posts WHERE id = ?", args: ['"$POST_ID"'] });
  console.log("post category_id:", r.rows[0].category_id, Number(r.rows[0].category_id) === 0 || r.rows[0].category_id === null ? "(فُصل ✓)" : "(FAIL)");
});'

echo "=== 24) delete_media مع تأكيد → الغلاف يُفصل ==="
python3 - "$MEDIA_ID" > /tmp/mcp-req.json << 'EOF'
import json, sys
print(json.dumps({"jsonrpc":"2.0","id":34,"method":"tools/call","params":{"name":"delete_media","arguments":{"id": int(sys.argv[1]), "confirm": True}}}))
EOF
tool_text /tmp/mcp-req.json
node -e '
import("@libsql/client").then(async ({ createClient }) => {
  const fs = await import("node:fs");
  const env = fs.readFileSync(".env.local", "utf8");
  const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1]?.trim().replace(/^["\x27]|["\x27]$/g, "");
  const db = createClient({ url: get("LIBSQL_URL"), authToken: get("LIBSQL_AUTH_TOKEN") });
  const r = await db.execute({ sql: "SELECT cover_media_id FROM posts WHERE id = ?", args: ['"$POST_ID"'] });
  console.log("post cover_media_id:", r.rows[0].cover_media_id, Number(r.rows[0].cover_media_id) === 0 || r.rows[0].cover_media_id === null ? "(أزيل ✓)" : "(FAIL)");
});'

echo "=== 25) التحقق من النشر: status=published في القاعدة ==="
node -e '
import("@libsql/client").then(async ({ createClient }) => {
  const fs = await import("node:fs");
  const env = fs.readFileSync(".env.local", "utf8");
  const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1]?.trim().replace(/^["\x27]|["\x27]$/g, "");
  const db = createClient({ url: get("LIBSQL_URL"), authToken: get("LIBSQL_AUTH_TOKEN") });
  const r = await db.execute({ sql: "SELECT status FROM posts WHERE id = ?", args: ['"$POST_ID"'] });
  console.log("post status:", r.rows[0].status, r.rows[0].status === "published" ? "OK" : "FAIL");
});'

echo "=== 26) حذف مقالي الاختبار (تنظيف) ==="
python3 - "$POST_ID" > /tmp/mcp-req.json << 'EOF'
import json, sys
print(json.dumps({"jsonrpc":"2.0","id":35,"method":"tools/call","params":{"name":"delete_post","arguments":{"id": int(sys.argv[1]), "confirm": True}}}))
EOF
tool_text /tmp/mcp-req.json
python3 - "$MD_POST_ID" > /tmp/mcp-req.json << 'EOF'
import json, sys
print(json.dumps({"jsonrpc":"2.0","id":36,"method":"tools/call","params":{"name":"delete_post","arguments":{"id": int(sys.argv[1]), "confirm": True}}}))
EOF
tool_text /tmp/mcp-req.json

echo "=== 27) blog_stats + أداة مجهولة → خطأ ==="
echo '{"jsonrpc":"2.0","id":37,"method":"tools/call","params":{"name":"blog_stats","arguments":{}}}' > /tmp/mcp-req.json
tool_text /tmp/mcp-req.json
echo '{"jsonrpc":"2.0","id":38,"method":"tools/call","params":{"name":"no_such_tool","arguments":{}}}' > /tmp/mcp-req.json
call /tmp/mcp-req.json | python3 -c "import json,sys; d=json.load(sys.stdin); print('isError:', d['result'].get('isError'))"

echo "=== 28) method مجهولة → -32601 ==="
echo '{"jsonrpc":"2.0","id":39,"method":"resources/list"}' > /tmp/mcp-req.json
call /tmp/mcp-req.json | python3 -c "import json,sys; print(json.load(sys.stdin)['error'])"

echo "=== 29) GET → 405 ==="
curl -s -o /dev/null -w "%{http_code}\n" $BASE/api/mcp

pkill -f "next start" 2>/dev/null || true
echo "ALL-MCP-TESTS-DONE"
