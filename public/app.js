$(function () {
  const DEFAULT_API_URL = "https://nemogram.onigiricraft.workers.dev/api/audit";
  const DEFAULT_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
  const SECRET_RE = /(nvapi-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
  const SEV_BORDER = {
    critical: "border-l-red-500",
    high: "border-l-orange-500",
    medium: "border-l-yellow-400",
    low: "border-l-emerald-400",
  };

  let selectedFile = null;
  let fileText = "";
  let report = { summary: "", findings: [], truncated: false, model: DEFAULT_MODEL };

  function resetSelection(msg = "未選択") {
    selectedFile = null;
    fileText = "";
    $("#fileInput").val("");
    $("#warn").addClass("hidden").text("");
    $("#runBtn").prop("disabled", true);
    $("#status").text(msg);
  }

  function setExportButtonsEnabled(enabled) {
    $("#mdBtn, #txtBtn, #csvBtn, #printBtn").prop("disabled", !enabled);
  }

  function getFilteredFindings() {
    const sev = $("#sevFilter").val();
    return (report.findings || []).filter(
      (f) => sev === "all" || String(f.severity || "").toLowerCase() === sev
    );
  }

  function formatFindingText(f) {
    return [
      `[${f.severity || "-"}] ${f.title || "指摘"}`,
      `区分: ${f.category || "-"} / 位置: L${f.line_start ?? "?"}-L${f.line_end ?? "?"}`,
      `理由: ${f.reason || ""}`,
      `修正案:\n${f.suggested_fix || ""}`,
    ].join("\n");
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const $ta = $("<textarea>").val(text).css({ position: "fixed", opacity: 0 }).appendTo("body");
    $ta[0].select();
    document.execCommand("copy");
    $ta.remove();
  }

  function downloadFile(filename, content, mimeType) {
    const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function csvEscape(val) {
    const s = String(val ?? "").replace(/"/g, '""');
    return `"${s}"`;
  }

  function renderList() {
    const $list = $("#list").empty();
    const items = getFilteredFindings();

    if (!items.length) {
      $list.append($("<p>").addClass("text-sm text-slate-400").text("該当する指摘はありません。"));
      return;
    }

    items.forEach((f) => {
      const sevKey = String(f.severity || "low").toLowerCase();
      const borderCls = SEV_BORDER[sevKey] || "border-l-sky-400";

      const $card = $("<div>").addClass(
        `rounded-lg border border-slate-800 border-l-4 ${borderCls} bg-slate-950 p-3.5 print:break-inside-avoid print:border-slate-300 print:bg-white`
      );

      const $top = $("<div>").addClass("flex items-start justify-between gap-2");
      const $meta = $("<div>").addClass("text-xs text-slate-400 print:text-slate-600").text(
        `${f.severity || "-"} / ${f.category || "-"} / L${f.line_start ?? "?"}-${f.line_end ?? "?"}`
      );
      const $copyBtn = $("<button>")
        .attr("type", "button")
        .addClass("rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800 print:hidden")
        .text("コピー")
        .on("click", async function () {
          try {
            await copyText(formatFindingText(f));
            const $btn = $(this);
            $btn.text("コピー済み");
            setTimeout(() => $btn.text("コピー"), 1500);
          } catch {
            $("#status").text("クリップボードへのコピーに失敗しました");
          }
        });

      $top.append($meta, $copyBtn);

      const $title = $("<div>").addClass("mt-1 font-bold text-slate-100 print:text-slate-900").text(f.title || "指摘");
      const $reason = $("<div>").addClass("mt-1 text-sm text-slate-300 print:text-slate-800").text(f.reason || "");
      const $fix = $("<pre>").addClass(
        "mt-2 overflow-x-auto rounded bg-black/60 p-2.5 text-xs text-sky-200 print:whitespace-pre-wrap print:border print:border-slate-300 print:bg-slate-50 print:text-slate-900"
      ).text(f.suggested_fix || "");

      $card.append($top, $title, $reason, $fix);
      $list.append($card);
    });
  }

  $("#fileInput").on("change", async function () {
    const file = this.files && this.files[0];
    if (!file) return resetSelection();

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.includes(0)) {
      return resetSelection("バイナリファイルは非対応です");
    }

    selectedFile = file;
    fileText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    $("#runBtn").prop("disabled", false);
    $("#status").text(`${file.name} (${file.size} B)`);

    if (SECRET_RE.test(fileText)) {
      $("#warn").removeClass("hidden").text("警告: APIキーや秘密鍵らしき文字列が含まれています。送信前に削除してください。");
    } else {
      $("#warn").addClass("hidden").text("");
    }
  });

  $("#clearBtn").on("click", function () {
    resetSelection();
  });

  $("#sevFilter").on("change", renderList);

  $("#mdBtn").on("click", function () {
    const items = getFilteredFindings();
    const md = [
      `# Nemogram Report: ${selectedFile ? selectedFile.name : "file"}`,
      `Model: ${report.model || DEFAULT_MODEL}`,
      report.summary || "",
      ...items.map(
        (f) => `## [${f.severity}] ${f.title} (L${f.line_start}-${f.line_end})\n${f.reason}\n\n\`\`\`\n${f.suggested_fix || ""}\n\`\`\``
      ),
    ].join("\n\n");
    downloadFile(`${(selectedFile && selectedFile.name) || "report"}-nemogram.md`, md, "text/markdown;charset=utf-8");
  });

  $("#txtBtn").on("click", function () {
    const items = getFilteredFindings();
    const txt = [
      `Nemogram Report: ${selectedFile ? selectedFile.name : "file"}`,
      `Model: ${report.model || DEFAULT_MODEL}`,
      `Summary: ${report.summary || ""}`,
      "----------------------------------------",
      ...items.map((f, i) => `#${i + 1}\n${formatFindingText(f)}\n----------------------------------------`),
    ].join("\n");
    downloadFile(`${(selectedFile && selectedFile.name) || "report"}-nemogram.txt`, txt, "text/plain;charset=utf-8");
  });

  $("#csvBtn").on("click", function () {
    const items = getFilteredFindings();
    const header = ["severity", "category", "line_start", "line_end", "title", "reason", "suggested_fix"].map(csvEscape).join(",");
    const rows = items.map((f) =>
      [f.severity, f.category, f.line_start, f.line_end, f.title, f.reason, f.suggested_fix].map(csvEscape).join(",")
    );
    const csv = "\uFEFF" + [header, ...rows].join("\r\n");
    downloadFile(`${(selectedFile && selectedFile.name) || "report"}-nemogram.csv`, csv, "text/csv;charset=utf-8");
  });

  $("#printBtn").on("click", function () {
    window.print();
  });

  $("#runBtn").on("click", async function () {
    if (!selectedFile) return;
    const endpoint = String($("#apiUrl").val() || DEFAULT_API_URL).trim();
    if (!endpoint) {
      window.alert("Worker API URL が設定されていません。");
      return;
    }

    const rawModel = String($("#modelId").val() || "").trim();
    const model = rawModel || DEFAULT_MODEL;

    $("#runBtn").prop("disabled", true);
    setExportButtonsEnabled(false);
    $("#status").text("送信・監査中...");

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: selectedFile.name,
          content: fileText,
          model,
        }),
      });

      const rawText = await res.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`HTTP ${res.status} (${res.statusText || "Error"}) 非JSON応答: ${rawText.slice(0, 160)}`);
      }

      if (!res.ok) {
        const detail = data.detail ? ` - ${data.detail}` : "";
        const raw = data.raw ? ` / raw: ${data.raw}` : "";
        throw new Error(`${data.error || `HTTP ${res.status}`} (${res.statusText || "Error"})${detail}${raw}`);
      }

      report = { ...data, model: data.model || model };
      const note = data.truncated ? "（先頭400行のみ送信）" : "";
      $("#summary").text(`${data.summary || "完了"} / Model: ${report.model}${note}`);
      $("#result").removeClass("hidden");
      renderList();
      setExportButtonsEnabled(Boolean(data.findings && data.findings.length));
      $("#status").text("完了");
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      $("#status").text(`失敗: ${msg}`);
      if (window.location.search.includes("debug=1")) {
        window.alert(msg);
      }
    } finally {
      $("#runBtn").prop("disabled", !selectedFile);
    }
  });
});
