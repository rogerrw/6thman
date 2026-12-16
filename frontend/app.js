// UI wiring: chat <-> /api/chat, chart stage, style controls, history, exports.
(function () {
  const $ = (id) => document.getElementById(id);
  const EXAMPLES = [
    "I want to see all players' plus minus correlated with number of wins for their team for the 2026-27 season",
    "I want to compare Stephen Curry's stats from the 2025-26 season with his stats from 26-27",
    "Shot chart for Stephen Curry this season",
    "Heat map of every team's points, rebounds, assists, 3P% and steals",
    "Top 15 scorers this season as a table",
  ];
  const DEFAULT_STYLE = { theme: "light", palette: "default", accent: "#f47230", font: "Inter",
    show_grid: true, show_labels: true, show_images: true, shot_mode: null, kind_override: {} };

  const state = {
    sessionId: null, charts: [], current: null, busy: false, showTable: false, sort: null,
    style: Object.assign({}, DEFAULT_STYLE, safeLoad()),
  };

  function safeLoad() { try { return JSON.parse(localStorage.getItem("cv-style") || "{}"); } catch { return {}; } }
  function save() { try { localStorage.setItem("cv-style", JSON.stringify(state.style)); } catch {} }

  // ------------------------------------------------------------------ controls
  function initControls() {
    const sel = $("palette");
    Object.entries(PALETTES).forEach(([k, p]) => sel.add(new Option(p.label, k)));
    const og = document.createElement("optgroup"); og.label = "Team colors";
    Object.entries(TEAMS).sort((a, b) => a[1].name.localeCompare(b[1].name))
      .forEach(([ab, t]) => og.appendChild(new Option(`${t.name} (${ab})`, ab)));
    sel.appendChild(og);

    const bind = (id, key, prop = "value") => $(id).addEventListener("change", (e) => {
      state.style[key] = e.target[prop]; applyStyle();
    });
    bind("theme", "theme"); bind("palette", "palette"); bind("font", "font");
    bind("showGrid", "show_grid", "checked"); bind("showLabels", "show_labels", "checked");
    bind("showImages", "show_images", "checked"); bind("shotMode", "shot_mode");
    $("accent").addEventListener("input", (e) => { state.style.accent = e.target.value; applyStyle(); });
    $("chartKind").addEventListener("change", (e) => {
      if (state.current) { state.style.kind_override[state.current.id] = e.target.value; applyStyle(); }
    });
    $("toggleTable").addEventListener("click", () => { state.showTable = !state.showTable; draw(); });
    $("downloadPng").addEventListener("click", downloadPng);
    $("downloadCsv").addEventListener("click", downloadCsv);
    $("newChat").addEventListener("click", newChat);
    syncControls();
  }

  function syncControls() {
    const s = state.style;
    $("theme").value = s.theme;
    const pal = TEAMS[(s.palette || "").toUpperCase()] ? s.palette.toUpperCase() : s.palette;
    $("palette").value = PALETTES[pal] || TEAMS[pal] ? pal : "default";
    $("accent").value = s.accent; $("font").value = s.font;
    $("showGrid").checked = s.show_grid; $("showLabels").checked = s.show_labels; $("showImages").checked = s.show_images;
  }

  function applyStyle() {
    const th = THEMES[state.style.theme] || THEMES.light;
    const root = document.documentElement.style;
    document.body.dataset.theme = state.style.theme;
    root.setProperty("--page", th.page); root.setProperty("--surface", th.surface);
    root.setProperty("--text", th.text); root.setProperty("--muted", th.muted);
    root.setProperty("--grid", th.grid); root.setProperty("--axis", th.axis);
    root.setProperty("--accent", state.style.accent);
    root.setProperty("--chart-font", `"${state.style.font}", Inter, system-ui, sans-serif`);
    save(); draw();
  }

  // ------------------------------------------------------------------ chat
  function addMsg(role, html, cls = "") {
    const div = document.createElement("div");
    div.className = `msg ${role} ${cls}`;
    div.innerHTML = html;
    $("messages").appendChild(div);
    $("messages").scrollTop = $("messages").scrollHeight;
    return div;
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>").replace(/\n/g, "<br>");

  const TOOL_TEXT = {
    find_player: (i) => `Looked up ${i.name}`,
    get_league_player_stats: (i) => `Fetched league player stats${i.season ? " · " + i.season : ""}`,
    get_team_stats: (i) => `Fetched team stats${i.season ? " · " + i.season : ""}`,
    get_player_career_stats: (i) => `Fetched career stats · ${(i.players || []).join(", ")}`,
    get_player_game_log: (i) => `Fetched game log · ${i.player}`,
    get_shot_chart_data: (i) => `Fetched shot data · ${i.player || i.team}`,
    transform_dataset: (i) => `Prepared data · ${i.name}`,
    create_chart: (i) => `Drew ${i.type.replace("_", " ")}`,
    set_style: () => "Updated style",
  };

  async function send(text) {
    if (state.busy || !text.trim()) return;
    state.busy = true; $("send").disabled = true;
    document.querySelectorAll(".question:not(.answered)").forEach(q => q.classList.add("answered"));
    addMsg("user", esc(text));
    const typing = addMsg("agent", '<span class="dots"><i></i><i></i><i></i></span>', "typing");
    let activity = null;
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, session_id: state.sessionId }) });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      const out = await res.json();
      state.sessionId = out.session_id;
      typing.remove();
      for (const ev of out.events) {
        if (ev.type === "tool" || ev.type === "tool_error") {
          activity ||= addMsg("agent", "", "activity");
          const t = ev.type === "tool" ? (TOOL_TEXT[ev.name] || ((i) => ev.name))(ev.input) : `⚠ ${ev.error}`;
          activity.insertAdjacentHTML("beforeend", `<div class="${ev.type}">${esc(t)}</div>`);
        } else if (ev.type === "message") addMsg("agent", md(ev.text));
        else if (ev.type === "chart") { state.charts.push(ev.chart); showChart(ev.chart); }
        else if (ev.type === "style") { Object.assign(state.style, normalizeStyle(ev.style)); syncControls(); applyStyle(); }
        else if (ev.type === "question") askCard(ev);
        else if (ev.type === "error") addMsg("agent", "Something went wrong: " + esc(ev.text), "error");
      }
    } catch (e) {
      typing.remove();
      addMsg("agent", "Couldn't reach the server: " + esc(e.message), "error");
    } finally {
      state.busy = false; $("send").disabled = false; $("input").focus();
    }
  }

  function normalizeStyle(s) {
    const out = { ...s };
    if (out.palette && TEAMS[out.palette.toUpperCase()]) out.palette = out.palette.toUpperCase();
    return out;
  }

  function askCard(ev) {
    const card = addMsg("agent", `<div class="q-text">${md(ev.question)}</div><div class="opts"></div>` +
      (ev.allow_multiple ? '<button class="q-send">Continue</button>' : "") +
      '<div class="q-hint">…or type your own answer below.</div>', "question");
    const opts = card.querySelector(".opts");
    (ev.options || []).forEach(o => {
      const b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.textContent = o;
      b.onclick = () => {
        if (card.classList.contains("answered")) return;
        if (ev.allow_multiple) b.classList.toggle("on");
        else { b.classList.add("on"); send(o); }
      };
      opts.appendChild(b);
    });
    const go = card.querySelector(".q-send");
    if (go) go.onclick = () => {
      const picked = [...opts.querySelectorAll(".chip.on")].map(b => b.textContent);
      if (picked.length) send(picked.join("; "));
    };
  }

  function newChat() {
    if (state.sessionId) fetch(`/api/reset/${state.sessionId}`, { method: "POST" });
    state.sessionId = null; state.charts = []; state.current = null;
    $("messages").querySelectorAll(".msg:not(.intro)").forEach(m => m.remove());
    $("history").innerHTML = ""; Plotly.purge($("plot"));
    $("title").textContent = "Your chart will appear here"; $("subtitle").textContent = "Ask in the chat on the left.";
    $("statline").innerHTML = ""; $("tableView").hidden = true;
  }

  // ------------------------------------------------------------------ stage
  function showChart(chart) {
    state.current = chart; state.sort = null; state.showTable = false;
    $("title").textContent = chart.spec.title || "";
    $("subtitle").textContent = chart.spec.subtitle || "";
    renderHistory(); draw();
  }

  function draw() {
    const chart = state.current; if (!chart) return;
    const isTable = chart.type === "table";
    const kind = state.style.kind_override[chart.id] || chart.type;
    document.body.classList.toggle("is-shot", chart.type === "shot_chart");
    document.body.classList.toggle("is-xy", chart.type === "bar" || chart.type === "line");
    document.body.classList.toggle("is-table", isTable);
    $("chartKind").value = kind;
    $("shotMode").value = state.style.shot_mode || chart.spec.shot_mode || "dots";
    $("card").classList.toggle("court", chart.type === "shot_chart");

    const showTable = isTable || state.showTable;
    $("plot").hidden = isTable;
    $("tableView").hidden = !showTable;
    $("toggleTable").classList.toggle("on", state.showTable);
    if (!isTable) renderChart($("plot"), chart, state.style);
    if (showTable) {
      const cols = chart.columns || tableCols(chart);
      $("tableView").innerHTML = renderTable(chart.matrix ? matrixAsTable(chart) : chart,
        state.style, THEMES[state.style.theme], chart.matrix ? ["ROW", ...chart.matrix.x] : cols, state.sort);
      $("tableView").querySelectorAll("th").forEach(th => th.onclick = () => {
        const col = th.dataset.col;
        state.sort = { col, dir: state.sort && state.sort.col === col ? -state.sort.dir : -1 }; draw();
      });
    }
    $("statline").innerHTML = statline(chart);
  }

  function tableCols(chart) {
    const keys = Object.keys(chart.data[0] || {});
    return keys.filter(k => !/_ID$/.test(k) || keys.length < 4);
  }
  function matrixAsTable(chart) {
    const m = chart.matrix;
    return { ...chart, data: m.y.map((r, i) => Object.fromEntries([["ROW", r], ...m.x.map((c, j) => [c, m.raw[i][j]])])) };
  }

  function statline(chart) {
    const s = chart.stats; if (!s) return "";
    if (chart.type === "scatter" && s.pearson_r !== undefined) {
      const r = s.pearson_r, strength = Math.abs(r) >= 0.7 ? "strong" : Math.abs(r) >= 0.4 ? "moderate" : Math.abs(r) >= 0.2 ? "weak" : "little to no";
      return `<span><b>r = ${r.toFixed(2)}</b> (${strength} ${r >= 0 ? "positive" : "negative"} relationship)</span>` +
        `<span>R² = ${s.r_squared.toFixed(2)}</span><span>n = ${s.n}</span>`;
    }
    if (chart.type === "shot_chart") {
      const z = (s.zones || []).map(z => `<span class="zone">${esc(z.zone)} <b>${(100 * z.fg_pct).toFixed(1)}%</b> <small>${z.fgm}/${z.fga}</small></span>`).join("");
      return `<span><b>FG ${(100 * s.fg_pct).toFixed(1)}%</b> <small>${s.fgm}/${s.fga}</small></span>${z}`;
    }
    return "";
  }

  const ICON = { scatter: "⋰", bar: "▮", line: "⟋", table: "▦", heatmap: "▩", shot_chart: "◠", histogram: "▁▃▅" };
  function renderHistory() {
    $("history").innerHTML = "";
    state.charts.slice().reverse().forEach(c => {
      const b = document.createElement("button");
      b.className = "hist" + (c === state.current ? " on" : "");
      b.innerHTML = `<span class="ico">${ICON[c.type] || "•"}</span>${esc(c.spec.title || c.type)}`;
      b.onclick = () => showChart(c);
      $("history").appendChild(b);
    });
  }

  // ------------------------------------------------------------------ exports
  const fileName = () => ($("title").textContent || "chart").trim().replace(/[^\w\- ]+/g, "").replace(/\s+/g, "_").slice(0, 60) || "chart";

  async function downloadPng() {
    const chart = state.current; if (!chart || chart.type === "table") return;
    const el = $("plot"), th = THEMES[state.style.theme];
    const title = $("title").textContent, sub = $("subtitle").textContent;
    const old = { margin: { ...el.layout.margin }, title: el.layout.title };
    await Plotly.relayout(el, {
      title: { text: `<b>${esc(title)}</b>` + (sub ? `<br><span style="font-size:13px;color:${th.muted}">${esc(sub)}</span>` : ""),
        x: 0.02, xanchor: "left", font: { size: 20, color: th.text } },
      "margin.t": (old.margin.t || 16) + 70,
    });
    await Plotly.downloadImage(el, { format: "png", filename: fileName(), width: el.clientWidth * 1.5 > 1000 ? el.clientWidth : 1000,
      height: el.clientHeight + 70, scale: 2 });
    await Plotly.relayout(el, { title: old.title || { text: "" }, "margin.t": old.margin.t });
  }

  function downloadCsv() {
    const chart = state.current; if (!chart) return;
    const data = chart.matrix ? matrixAsTable(chart).data : chart.data;
    if (!data.length) return;
    const cols = Object.keys(data[0]);
    const cell = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
    const csv = [cols.join(","), ...data.map(r => cols.map(c => cell(r[c])).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = fileName() + ".csv"; a.click(); URL.revokeObjectURL(a.href);
  }

  // ------------------------------------------------------------------ boot
  function boot() {
    initControls(); applyStyle();
    const ex = $("examples");
    EXAMPLES.forEach(t => { const b = document.createElement("button"); b.className = "chip"; b.textContent = t; b.onclick = () => send(t); ex.appendChild(b); });
    $("composer").addEventListener("submit", (e) => { e.preventDefault(); const v = $("input").value; $("input").value = ""; send(v); });
    $("input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("composer").requestSubmit(); } });
    fetch("/api/config").then(r => r.json()).then(c => {
      $("meta").textContent = `Season ${c.season}` + (c.data_mode === "mock" ? " · MOCK DATA" : "");
    }).catch(() => {});
    let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(draw, 150); });
  }
  window.__cv = { state, showChart, draw };   // handy for debugging in the console
  document.addEventListener("DOMContentLoaded", boot);
})();
