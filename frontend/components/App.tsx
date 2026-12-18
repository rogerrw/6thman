"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { downloadPng, purgePlot, renderChart, tableHtml, type ChartPayload } from "@/lib/charts";
import {
  applyStylePatch,
  cssVars,
  DEFAULT_STYLE,
  FONTS,
  loadStyle,
  lookupPalette,
  PALETTES,
  resolveStyle,
  saveStyle,
  teamOptions,
  THEMES,
  type Style,
} from "@/lib/theme";

const EXAMPLES = [
  "I want to see all players' plus minus correlated with number of wins for their team for the 2026-27 season",
  "I want to compare Stephen Curry's stats from the 2025-26 season with his stats from 26-27",
  "Shot chart for Stephen Curry this season",
  "Heat map of every team's points, rebounds, assists, 3P% and steals",
  "Top 15 scorers this season as a table",
];

const ICONS: Record<string, string> = {
  scatter: "⋰", bar: "▮", line: "⟋", table: "▦", heatmap: "▩", shot_chart: "◠", histogram: "▁▃▅",
};

type Line = { kind: string; text: string };
type Msg =
  | { id: number; role: "user" | "agent" | "error"; text: string }
  | { id: number; role: "activity"; lines: Line[] }
  | { id: number; role: "question"; question: string; options: string[]; allowMultiple: boolean; answered: boolean }
  | { id: number; role: "typing" };

type AgentEvent = {
  type: string;
  name?: string;
  input?: Record<string, unknown>;
  error?: string;
  text?: string;
  chart?: ChartPayload;
  style?: Record<string, unknown>;
  question?: string;
  options?: string[];
  allow_multiple?: boolean;
};

const TOOL_TEXT: Record<string, (input: Record<string, unknown>) => string> = {
  find_player: (i) => `Looked up ${i.name}`,
  get_league_player_stats: (i) => `Fetched league player stats${i.season ? " · " + i.season : ""}`,
  get_team_stats: (i) => `Fetched team stats${i.season ? " · " + i.season : ""}`,
  get_player_career_stats: (i) => `Fetched career stats · ${((i.players as string[]) || []).join(", ")}`,
  get_player_game_log: (i) => `Fetched game log · ${i.player}`,
  get_shot_chart_data: (i) => `Fetched shot data · ${i.player || i.team}`,
  transform_dataset: (i) => `Prepared data · ${i.name}`,
  create_chart: (i) => `Drew ${String(i.type || "").replace("_", " ")}`,
  set_style: () => "Updated style",
};

function esc(s: unknown) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c);
}
function rich(text: string) {
  const html = esc(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>").replace(/\n/g, "<br>");
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

function tableCols(chart: ChartPayload): string[] {
  const keys = Object.keys(chart.data[0] || {});
  return keys.filter((k) => !/_ID$/.test(k) || keys.length < 4);
}
function matrixAsTable(chart: ChartPayload): ChartPayload {
  const m = chart.matrix!;
  return {
    ...chart,
    data: m.y.map((row, i) => Object.fromEntries([["ROW", row], ...m.x.map((c, j) => [c, m.raw[i][j]])])),
  };
}

export default function App() {
  const [style, setStyle] = useState<Style>(DEFAULT_STYLE);
  const [hydrated, setHydrated] = useState(false);
  const [meta, setMeta] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [charts, setCharts] = useState<ChartPayload[]>([]);
  const [current, setCurrent] = useState<ChartPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [sort, setSort] = useState<{ col: string; dir: number } | null>(null);
  const [draft, setDraft] = useState("");
  const [resizeTick, setResizeTick] = useState(0);
  const idRef = useRef(1);
  const messagesRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const subRef = useRef<HTMLParagraphElement>(null);
  const styleRef = useRef(style);
  const drawGen = useRef(0);
  const skipSave = useRef(true);
  styleRef.current = style;

  useEffect(() => {
    setStyle(loadStyle());
    setHydrated(true);
    fetch("/api/config").then((r) => r.json()).then((c) => {
      setMeta(`Season ${c.season}` + (c.data_mode === "mock" ? " · MOCK DATA" : ""));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const resolved = resolveStyle(style);
    Object.entries(cssVars(style)).forEach(([k, v]) => root.style.setProperty(k, v));
    root.dataset.theme = resolved.theme.dark ? "dark" : "light";
    root.style.colorScheme = resolved.theme.dark ? "dark" : "light";
    if (!hydrated) return;
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    saveStyle(style);
  }, [style, hydrated]);

  useEffect(() => {
    messagesRef.current?.scrollTo({ top: messagesRef.current.scrollHeight });
  }, [msgs]);

  useEffect(() => {
    let timer: number;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setResizeTick((n) => n + 1), 150);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (titleRef.current) titleRef.current.textContent = current?.spec.title as string || "Your chart will appear here";
    if (subRef.current) subRef.current.textContent = (current?.spec.subtitle as string) || (current ? "" : "Ask in the chat on the left.");
  }, [current]);

  useEffect(() => {
    const el = plotRef.current;
    if (!el || !current || current.type === "table") return;
    const gen = ++drawGen.current;
    renderChart(el, current, style, () => drawGen.current === gen);
  }, [current, style, resizeTick]);

  function nextId() {
    return idRef.current++;
  }

  async function send(text: string) {
    const message = text.trim();
    if (busy || !message) return;
    setBusy(true);
    const userId = nextId();
    const typingId = nextId();
    setMsgs((list) => [
      ...list.map((m) => (m.role === "question" ? { ...m, answered: true } : m)),
      { id: userId, role: "user", text: message },
      { id: typingId, role: "typing" },
    ]);
    setDraft("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, session_id: sessionId }),
      });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      const out = await res.json() as { session_id: string; events: AgentEvent[] };
      setSessionId(out.session_id);
      const added: Msg[] = [];
      let activity: Extract<Msg, { role: "activity" }> | null = null;
      let styleNow = styleRef.current;
      const incoming: ChartPayload[] = [];
      for (const ev of out.events) {
        if (ev.type === "tool" || ev.type === "tool_error") {
          if (!activity) {
            activity = { id: nextId(), role: "activity", lines: [] };
            added.push(activity);
          }
          const input = ev.input || {};
          const line = ev.type === "tool"
            ? (TOOL_TEXT[ev.name || ""] || (() => ev.name || "tool"))(input)
            : `⚠ ${ev.error}`;
          activity.lines.push({ kind: ev.type, text: line });
        } else if (ev.type === "message" && ev.text) {
          added.push({ id: nextId(), role: "agent", text: ev.text });
        } else if (ev.type === "chart" && ev.chart) {
          incoming.push(ev.chart);
        } else if (ev.type === "style" && ev.style) {
          styleNow = applyStylePatch(styleNow, ev.style);
        } else if (ev.type === "question") {
          added.push({
            id: nextId(), role: "question", question: ev.question || "",
            options: ev.options || [], allowMultiple: !!ev.allow_multiple, answered: false,
          });
        } else if (ev.type === "error") {
          added.push({ id: nextId(), role: "error", text: "Something went wrong: " + (ev.text || "") });
        }
      }
      setStyle(styleNow);
      if (incoming.length) {
        setCharts((prev) => [...prev, ...incoming]);
        setCurrent(incoming[incoming.length - 1]);
        setShowTable(false);
        setSort(null);
      }
      setMsgs((list) => [...list.filter((m) => m.id !== typingId), ...added]);
    } catch (e) {
      const messageText = e instanceof Error ? e.message : String(e);
      setMsgs((list) => [...list.filter((m) => m.id !== typingId), { id: nextId(), role: "error", text: "Couldn't reach the server: " + messageText }]);
    } finally {
      setBusy(false);
    }
  }

  function newChat() {
    if (sessionId) fetch(`/api/reset/${sessionId}`, { method: "POST" });
    setSessionId(null);
    setCharts([]);
    setCurrent(null);
    setMsgs([]);
    setShowTable(false);
    setSort(null);
    purgePlot(plotRef.current);
  }

  const chart = current;
  const isTable = chart?.type === "table";
  const isShot = chart?.type === "shot_chart";
  const isXy = chart?.type === "bar" || chart?.type === "line";
  const kind = chart ? (style.kind_override[chart.id] || chart.type) : "";
  const showData = !!chart && (isTable || showTable);
  const cols = chart ? (chart.matrix ? ["ROW", ...chart.matrix.x] : (chart.columns || tableCols(chart))) : [];
  const tableChart = chart?.matrix ? matrixAsTable(chart) : chart;
  const paletteValue = lookupPalette(style.palette) ?? "default";

  function onSortClick(event: MouseEvent) {
    const th = (event.target as HTMLElement).closest("th");
    const col = th?.dataset.col;
    if (!col) return;
    setSort((prev) => ({ col, dir: prev && prev.col === col ? -prev.dir : -1 }));
  }

  async function onPng() {
    const el = plotRef.current;
    if (!el || !chart || isTable) return;
    const title = titleRef.current?.textContent || "chart";
    const filename = title.trim().replace(/[^\w\- ]+/g, "").replace(/\s+/g, "_").slice(0, 60) || "chart";
    await downloadPng(el, style, title, subRef.current?.textContent || "", filename);
  }

  function onCsv() {
    if (!chart) return;
    const data = chart.matrix ? matrixAsTable(chart).data : chart.data;
    if (!data.length) return;
    const keys = Object.keys(data[0]);
    const cell = (v: unknown) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
    const csv = [keys.join(","), ...data.map((r) => keys.map((c) => cell(r[c])).join(","))].join("\n");
    const a = document.createElement("a");
    const title = titleRef.current?.textContent || "chart";
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = (title.trim().replace(/[^\w\- ]+/g, "").replace(/\s+/g, "_").slice(0, 60) || "chart") + ".csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="app">
      <header className="navbar">
        <div className="navbar-start">
          <span className="brand"><span className="ball" aria-hidden="true" />6thman</span>
        </div>
        <div className="navbar-center meta">{meta}</div>
        <div className="navbar-end">
          <button className="btn btn-outline btn-sm" type="button" onClick={newChat} title="Start a new conversation">New chat</button>
        </div>
      </header>
      <main className="workspace">
        <section className="chat-pane" aria-label="Conversation">
          <div className="messages" ref={messagesRef}>
            <div className="chat chat-start">
              <div className="chat-bubble">
                <p>Describe the chart you want. I&apos;ll pull the numbers from stats.nba.com and draw it, and I&apos;ll ask a quick question when something&apos;s open.</p>
                <div className="examples">
                  {EXAMPLES.map((text) => (
                    <button key={text} type="button" className="btn btn-outline btn-xs chip-btn" onClick={() => send(text)}>{text}</button>
                  ))}
                </div>
              </div>
            </div>
            {msgs.map((m) => {
              if (m.role === "typing") {
                return (
                  <div key={m.id} className="chat chat-start">
                    <div className="chat-bubble"><span className="loading loading-dots loading-sm" /></div>
                  </div>
                );
              }
              if (m.role === "activity") {
                return (
                  <ul key={m.id} className="activity">
                    {m.lines.map((line, i) => (
                      <li key={i} className={line.kind === "tool_error" ? "tool-error" : ""}>
                        {line.kind === "tool" && <span className="ok">✓ </span>}
                        {line.text}
                      </li>
                    ))}
                  </ul>
                );
              }
              if (m.role === "question") {
                return <Question key={m.id} msg={m} onSend={send} />;
              }
              if (m.role === "user") {
                return (
                  <div key={m.id} className="chat chat-end">
                    <div className="chat-bubble chat-bubble-neutral">{m.text}</div>
                  </div>
                );
              }
              if (m.role === "error") {
                return <div key={m.id} className="alert alert-error alert-soft">{rich(m.text)}</div>;
              }
              return (
                <div key={m.id} className="chat chat-start">
                  <div className="chat-bubble">{rich(m.text)}</div>
                </div>
              );
            })}
          </div>
          <form className="composer" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
            <textarea
              className="textarea"
              rows={2}
              value={draft}
              placeholder="e.g. Plus-minus vs team wins for every player this season"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(draft);
                }
              }}
            />
            <button className="btn btn-primary" type="submit" disabled={busy}>Send</button>
          </form>
        </section>

        <section className="stage" aria-label="Chart">
          <div className="toolbar">
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Theme</legend>
              <select aria-label="Theme" className="select select-sm" value={style.theme in THEMES ? style.theme : "light"} onChange={(e) => {
                const theme = e.target.value;
                setStyle((s) => {
                  const next = { ...s, theme };
                  if (!next.accentLocked) next.accent = resolveStyle(next).accent;
                  return next;
                });
              }}>
                {Object.entries(THEMES).map(([id, theme]) => <option key={id} value={id}>{theme.label}</option>)}
              </select>
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Colors</legend>
              <select aria-label="Colors" className="select select-sm colors" value={paletteValue} onChange={(e) => {
                const palette = e.target.value;
                setStyle((s) => {
                  const next = { ...s, palette, accentLocked: false };
                  next.accent = resolveStyle(next).accent;
                  return next;
                });
              }}>
                {Object.entries(PALETTES).map(([id, palette]) => <option key={id} value={id}>{palette.label}</option>)}
                <option value="teams">Each team&apos;s colors</option>
                <optgroup label="Team colors">
                  {teamOptions().map((team) => <option key={team.abbr} value={team.abbr}>{team.name} ({team.abbr})</option>)}
                </optgroup>
              </select>
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Accent</legend>
              <input
                aria-label="Accent"
                className="swatch"
                type="color"
                value={style.accent}
                onChange={(e) => setStyle((s) => ({ ...s, accent: e.target.value, accentLocked: true }))}
              />
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Font</legend>
              <select aria-label="Font" className="select select-sm" value={style.font} onChange={(e) => setStyle((s) => ({ ...s, font: e.target.value }))}>
                {FONTS.map((font) => <option key={font}>{font}</option>)}
              </select>
            </fieldset>
            <label className="label">
              <input className="checkbox checkbox-xs checkbox-primary" type="checkbox" checked={style.show_grid} onChange={(e) => setStyle((s) => ({ ...s, show_grid: e.target.checked }))} />
              Grid
            </label>
            <label className="label">
              <input className="checkbox checkbox-xs checkbox-primary" type="checkbox" checked={style.show_labels} onChange={(e) => setStyle((s) => ({ ...s, show_labels: e.target.checked }))} />
              Labels
            </label>
            <label className="label">
              <input className="checkbox checkbox-xs checkbox-primary" type="checkbox" checked={style.show_images} onChange={(e) => setStyle((s) => ({ ...s, show_images: e.target.checked }))} />
              Photos
            </label>
            <span className="spacer" />
            {isShot && (
              <select className="select select-sm" title="Shot chart view" value={String(style.shot_mode || chart?.spec.shot_mode || "dots")} onChange={(e) => setStyle((s) => ({ ...s, shot_mode: e.target.value }))}>
                <option value="dots">Makes / misses</option>
                <option value="hex">Hot zones (hex)</option>
                <option value="zones">Zone FG%</option>
              </select>
            )}
            {isXy && (
              <select className="select select-sm" title="Chart type" value={kind} onChange={(e) => {
                if (!chart) return;
                const value = e.target.value;
                setStyle((s) => ({ ...s, kind_override: { ...s.kind_override, [chart.id]: value } }));
              }}>
                <option value="bar">Bar</option>
                <option value="line">Line</option>
              </select>
            )}
            {chart && !isTable && (
              <button type="button" className={`btn btn-sm ${showTable ? "btn-primary" : "btn-outline"}`} onClick={() => setShowTable((v) => !v)}>Data</button>
            )}
            {chart && <button type="button" className="btn btn-outline btn-sm" onClick={onCsv}>CSV</button>}
            {chart && !isTable && <button type="button" className="btn btn-primary btn-sm" onClick={onPng}>PNG</button>}
          </div>

          <div className={`card card-border chart-card${isShot ? " court" : ""}`}>
            <div className="card-body">
              <div className="card-head" style={{ fontFamily: "var(--chart-font)" }}>
                <h1 className="card-title" ref={titleRef} contentEditable suppressContentEditableWarning spellCheck={false}>Your chart will appear here</h1>
                <p className="subtitle" ref={subRef} contentEditable suppressContentEditableWarning spellCheck={false}>Ask in the chat on the left.</p>
              </div>
              <div ref={plotRef} className="plot" hidden={!!isTable} />
              {showData && tableChart && (
                <div className="table-view" onClick={onSortClick} dangerouslySetInnerHTML={{ __html: tableHtml(tableChart, style, cols, sort) }} />
              )}
              <Statline chart={chart} />
              <div className="source">Data: NBA.com/Stats</div>
            </div>
          </div>

          <div className="history" aria-label="Previous charts">
            {[...charts].reverse().map((item) => (
              <button
                key={item.id}
                type="button"
                className={`btn btn-sm ${item === current ? "btn-primary" : "btn-outline"}`}
                onClick={() => { setCurrent(item); setShowTable(false); setSort(null); }}
              >
                <span>{ICONS[item.type] || "•"}</span>
                <span className="title">{String(item.spec.title || item.type)}</span>
              </button>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

function Question({ msg, onSend }: { msg: Extract<Msg, { role: "question" }>; onSend: (text: string) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <div className={`chat chat-start${msg.answered ? " answered" : ""}`}>
      <div className="chat-bubble bubble-plain">
        <div className="q-text">{rich(msg.question)}</div>
        <div className="opts">
          {msg.options.map((option) => (
            <button
              key={option}
              type="button"
              className={`btn btn-xs chip-btn ${picked.includes(option) ? "btn-primary" : "btn-outline"}`}
              disabled={msg.answered}
              onClick={() => {
                if (msg.answered) return;
                if (msg.allowMultiple) setPicked((list) => list.includes(option) ? list.filter((x) => x !== option) : [...list, option]);
                else onSend(option);
              }}
            >{option}</button>
          ))}
        </div>
        {msg.allowMultiple && <button type="button" className="btn btn-primary btn-sm q-send" disabled={msg.answered || picked.length === 0} onClick={() => { if (picked.length) onSend(picked.join("; ")); }}>Continue</button>}
        <div className="q-hint">…or type your own answer below.</div>
      </div>
    </div>
  );
}

function Statline({ chart }: { chart: ChartPayload | null }) {
  const stats = chart?.stats;
  if (!chart || !stats) return null;
  if (chart.type === "scatter" && stats.pearson_r !== undefined) {
    const r = stats.pearson_r as number;
    const strength = Math.abs(r) >= 0.7 ? "strong" : Math.abs(r) >= 0.4 ? "moderate" : Math.abs(r) >= 0.2 ? "weak" : "little to no";
    return (
      <div className="statline">
        <span><b>r = {r.toFixed(2)}</b> ({strength} {r >= 0 ? "positive" : "negative"} relationship)</span>
        <span>R² = {(stats.r_squared as number).toFixed(2)}</span>
        <span>n = {String(stats.n)}</span>
      </div>
    );
  }
  if (chart.type === "shot_chart") {
    const zones = (stats.zones as { zone: string; fg_pct: number; fgm: number; fga: number }[]) || [];
    return (
      <div className="statline">
        <span><b>FG {(100 * (stats.fg_pct as number)).toFixed(1)}%</b> <small>{String(stats.fgm)}/{String(stats.fga)}</small></span>
        {zones.map((z) => (
          <span key={z.zone}>{z.zone} <b>{(100 * z.fg_pct).toFixed(1)}%</b> <small>{z.fgm}/{z.fga}</small></span>
        ))}
      </div>
    );
  }
  return null;
}
