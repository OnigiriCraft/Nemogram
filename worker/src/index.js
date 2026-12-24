const DEFAULT_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
const SECRET_PATTERNS = [
  /nvapi-[A-Za-z0-9_-]{8,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

function corsHeaders(origin, allowedOrigin) {
  const allow = !allowedOrigin || allowedOrigin === "*" ? "*" : origin === allowedOrigin ? origin : allowedOrigin;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function jsonResponse(payload, status, cors) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

function extractJson(raw) {
  const m = raw.match(/```json\s*([\s\S]*?)```/i) || raw.match(/\{[\s\S]*\}/);
  return JSON.parse(m ? (m[1] || m[0]) : raw);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = (env.ALLOWED_ORIGIN || "").trim();
    const cors = corsHeaders(origin, allowedOrigin);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    // /api/audit 以外は public/ の静的ファイル（index.html, app.js）を返す
    if (url.pathname !== "/api/audit") {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return jsonResponse({ error: "Not Found" }, 404, cors);
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Not Found" }, 404, cors);
    }

    if (allowedOrigin && allowedOrigin !== "*" && origin !== allowedOrigin) {
      return jsonResponse({ error: "Forbidden origin" }, 403, cors);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400, cors);
    }

    const filename = String(body.filename || "file");
    const content = String(body.content || "");
    const requestedModel = typeof body.model === "string" ? body.model.trim() : "";
    const model = requestedModel || (env.NEMOTRON_MODEL || "").trim() || DEFAULT_MODEL;

    if (!content.trim()) {
      return jsonResponse({ error: "Empty content" }, 400, cors);
    }

    const maxBytes = Number(env.MAX_BYTES || 262144);
    if (new TextEncoder().encode(content).length > maxBytes) {
      return jsonResponse({ error: "File too large" }, 413, cors);
    }

    if (SECRET_PATTERNS.some((re) => re.test(content))) {
      return jsonResponse({ error: "Secret-like pattern detected. Redact before upload." }, 422, cors);
    }

    const apiKey = String(env.NVIDIA_API_KEY || "").trim().replace(/^Bearer\s+/i, "");
    if (!apiKey) {
      return jsonResponse({ error: "Missing NVIDIA_API_KEY secret" }, 500, cors);
    }

    const allLines = content.split(/\r?\n/);
    const lines = allLines.slice(0, 400);
    const numbered = lines.map((l, i) => `${i + 1}: ${l}`).join("\n");

    const upstream = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content:
              'コード監査エンジニアとして脆弱性と潜在バグを抽出しJSONのみで返してください: {"summary":"...","findings":[{"line_start":1,"line_end":1,"category":"vulnerability|potential_bug","severity":"critical|high|medium|low","title":"...","reason":"...","suggested_fix":"..."}]}',
          },
          { role: "user", content: `ファイル: ${filename} (L1-L${lines.length})\n\n${numbered}` },
        ],
      }),
    });

    if (upstream.status === 429) {
      return jsonResponse({ error: "Upstream rate limit (429). Try again later." }, 429, cors);
    }

    const rawUpstream = await upstream.text();

    if (!upstream.ok) {
      return jsonResponse(
        {
          error: `Upstream ${upstream.status} (${upstream.statusText || "Error"})`,
          detail: rawUpstream.slice(0, 500),
        },
        502,
        cors
      );
    }

    let data;
    try {
      data = JSON.parse(rawUpstream);
    } catch {
      return jsonResponse({ error: "Invalid upstream JSON", raw: rawUpstream.slice(0, 1000) }, 502, cors);
    }

    const rawContent = data.choices?.[0]?.message?.content ?? "";

    try {
      const report = extractJson(rawContent);
      return jsonResponse(
        {
          ...report,
          model,
          truncated: allLines.length > 400,
        },
        200,
        cors
      );
    } catch {
      return jsonResponse({ error: "Failed to parse model JSON", raw: rawContent.slice(0, 1000) }, 502, cors);
    }
  },
};
