#!/bin/bash
# اختبار شامل لخادم MCP للمدونة — يُشغل محليًا على منفذ 3106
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
  | python3 -m json.tool | head -12

echo "=== 5) notifications/initialized → 202 ==="
curl -s -o /dev/null -w "%{http_code}\n" -X POST $BASE/api/mcp -H "content-type: application/json" \
  -H "Authorization: Bearer $KEY" -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'

echo "=== 6) tools/list (عدد الأدوات) ==="
curl -s -X POST "$BASE/api/mcp?key=$KEY" -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('tools:', [t['name'] for t in d['result']['tools']])"

echo "=== 7) tools/call list_categories ==="
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_categories","arguments":{}}}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['content'][0]['text'][:200])"

echo "=== 8) tools/call create_post بمحتوى Markdown عربي ==="
cat > /tmp/mcp-create.json << 'EOF'
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"create_post","arguments":{
  "title":"مقال اختبار MCP التلقائي",
  "content_markdown":"هذه فقرة افتتاحية يكتبها الإيجنت تلقائيًا عبر بروتوكول MCP لتجربة الاتصال بالمدونة.\n\n## العنوان الفرعي الأول\n\nفقرة تحت **كلمة عريضة** و*كلمة مائلة* و`كود` ورابط [المدونة](https://www.asba.pw).\n\n- نقطة أولى\n- نقطة ثانية\n\n1. خطوة أولى\n2. خطوة ثانية\n\n> اقتباس للاختبار",
  "status":"draft",
  "tags":["اختبار","mcp"]
}}}
EOF
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d @/tmp/mcp-create.json | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['content'][0]['text'])"

echo "=== 9) التحقق من تحويل Markdown→HTML في القاعدة ==="
node -e '
import("@libsql/client").then(async ({ createClient }) => {
  const fs = await import("node:fs");
  const env = fs.readFileSync(".env.local", "utf8");
  const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1]?.trim().replace(/^["\x27]|["\x27]$/g, "");
  const db = createClient({ url: get("LIBSQL_URL"), authToken: get("LIBSQL_AUTH_TOKEN") });
  const r = await db.execute(`SELECT id, slug, status, content, excerpt FROM posts WHERE title = \x27مقال اختبار MCP التلقائي\x27`);
  const row = r.rows[0];
  console.log("id:", row.id, "| status:", row.status);
  console.log("excerpt:", String(row.excerpt).slice(0, 60), "...");
  const c = String(row.content);
  for (const tag of ["<h2>", "<h3>", "<strong>", "<em>", "<code>", "<ul>", "<ol>", "<blockquote>", "<a href="]) {
    console.log(tag, c.includes(tag) ? "✓" : "✗ MISSING");
  }
  globalThis.__id = row.id;
});'

echo "=== 10) list_posts ثم update_post → نشر ==="
POST_ID=$(curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"list_posts","arguments":{"status":"draft"}}}' \
  | python3 -c "import json,sys,re; t=json.load(sys.stdin)['result']['content'][0]['text']; m=re.search(r'\[(\d+)\]', t); print(m.group(1) if m else '')")
echo "draft id: $POST_ID"
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":6,\"method\":\"tools/call\",\"params\":{\"name\":\"update_post\",\"arguments\":{\"id\":$POST_ID,\"status\":\"published\"}}}" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['content'][0]['text'])"

echo "=== 11) delete_post بدون تأكيد → خطأ ==="
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"tools/call\",\"params\":{\"name\":\"delete_post\",\"arguments\":{\"id\":$POST_ID}}}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('isError:', d['result'].get('isError'), '|', d['result']['content'][0]['text'][:80])"

echo "=== 12) delete_post مع تأكيد → حذف وتنظيف ==="
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":8,\"method\":\"tools/call\",\"params\":{\"name\":\"delete_post\",\"arguments\":{\"id\":$POST_ID,\"confirm\":true}}}" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['content'][0]['text'])"

echo "=== 13) blog_stats + أداة مجهولة → خطأ ==="
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"blog_stats","arguments":{}}}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['content'][0]['text'])"
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d '{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"no_such_tool","arguments":{}}}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('isError:', d['result'].get('isError'))"

echo "=== 14) method مجهولة → -32601 ==="
curl -s -X POST $BASE/api/mcp -H "content-type: application/json" -H "Authorization: Bearer $KEY" \
  -d '{"jsonrpc":"2.0","id":11,"method":"resources/list"}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['error'])"

echo "=== 15) GET → 405 ==="
curl -s -o /dev/null -w "%{http_code}\n" $BASE/api/mcp

pkill -f "next start" 2>/dev/null || true
echo "ALL-MCP-TESTS-DONE"
