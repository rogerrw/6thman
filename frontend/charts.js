// Chart renderers. Each takes a chart payload from the backend and the current style,
// and draws with Plotly (or HTML for tables). Nothing here calls the agent.

(function () {
  const LABELS = {
    PTS: "Points", REB: "Rebounds", AST: "Assists", STL: "Steals", BLK: "Blocks", TOV: "Turnovers",
    MIN: "Minutes", GP: "Games", W: "Wins", L: "Losses", PLUS_MINUS: "Plus-minus", FG_PCT: "FG%",
    FG3_PCT: "3P%", FT_PCT: "FT%", FG3M: "3PM", FG3A: "3PA", FGM: "FGM", FGA: "FGA", OREB: "Off. reb",
    DREB: "Def. reb", TEAM_W: "Team wins", TEAM_L: "Team losses", TEAM_W_PCT: "Team win %",
    W_PCT: "Win %", PLAYER_NAME: "Player", TEAM_ABBREVIATION: "Team", TEAM_NAME: "Team",
    SEASON_ID: "Season", AGE: "Age", PLAYER_AGE: "Age", NET_RATING: "Net rating", OFF_RATING: "Off. rating",
    DEF_RATING: "Def. rating", TS_PCT: "TS%", USG_PCT: "Usage %", EFG_PCT: "eFG%", PIE: "PIE",
    GAME_NUM: "Game", GAME_DATE: "Date", MATCHUP: "Matchup", WL: "W/L", STAT: "Stat", VALUE: "Value",
  };
  const label = (c) => (c ? LABELS[c] || c.replace(/_/g, " ").toLowerCase().replace(/^./, s => s.toUpperCase()) : "");
  window.colLabel = label;

  const isPct = (col, spec) => spec.value_format === "percent" || /(_PCT|PCT_)/.test(col || "");
  function fmt(v, col, spec = {}) {
    if (v === null || v === undefined || v === "") return "–";
    if (typeof v !== "number") return col === "STAT" ? LABELS[v] || v : v;
    if (isPct(col, spec) && Math.abs(v) <= 1.5) return (v * 100).toFixed(1) + "%";
    const s = Number.isInteger(v) ? v.toLocaleString() : v.toFixed(Math.abs(v) >= 100 ? 0 : 1);
    return spec.value_format === "signed" || col === "PLUS_MINUS" ? (v > 0 ? "+" : "") + s : s;
  }
  window.fmtValue = fmt;
  const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const unique = (arr) => [...new Set(arr)];

  function baseLayout(th, style, spec, extra = {}) {
    const font = { family: `${style.font}, Inter, system-ui, sans-serif`, color: th.text, size: 13 };
    const axis = (title) => ({
      title: { text: title, font: { color: th.muted, size: 12 }, standoff: 10 },
      gridcolor: th.grid, showgrid: style.show_grid, zeroline: false, linecolor: th.axis,
      tickfont: { color: th.muted, size: 11 }, ticks: "", automargin: true,
    });
    return Object.assign({
      paper_bgcolor: th.surface, plot_bgcolor: th.surface, font,
      margin: { l: 56, r: 24, t: 16, b: 52 },
      xaxis: axis(spec.x_title ?? label(spec.x)),
      yaxis: axis(spec.y_title ?? (Array.isArray(spec.y) ? "" : label(spec.y))),
      hoverlabel: { bgcolor: th.surface, bordercolor: th.axis, font: { color: th.text, family: font.family } },
      legend: { orientation: "h", y: 1.08, x: 0, font: { color: th.text, size: 12 }, bgcolor: "rgba(0,0,0,0)" },
      showlegend: false,
    }, extra);
  }
  // Fresh plot when the chart or view changes (avoids Plotly carrying over axis constraints);
  // a fast react() when only the style changed.
  const plot = (el, traces, layout) => {
    Object.assign(layout, { height: parseInt(el.style.height, 10) || 480, autosize: true });
    const key = el.dataset.viewKey;
    return key === el.dataset.lastKey ? Plotly.react(el, traces, layout, config)
      : (el.dataset.lastKey = key, Plotly.newPlot(el, traces, layout, config));
  };
  const config = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d", "toImage"] };

  // Map group values to colours. Teams get their brand colour when palette = teams (or a group of teams).
  function groupColors(values, groupCol, style, th) {
    const pal = resolvePalette(style);
    const teamish = /TEAM_ABBREVIATION/.test(groupCol || "");
    const all = unique(values);
    const map = {};
    if (teamish && (style.palette === "teams" || all.length > pal.length)) {
      all.forEach(c => (map[c] = teamColor(c, th.surface) || th.muted));
      return { map, cats: all, key: (v) => v, legend: all.length <= 8 };
    }
    // Never cycle hues: past the palette length, the remaining groups fold into "Other".
    const keep = all.length <= pal.length ? all : all.slice(0, pal.length - 1);
    keep.forEach((c, i) => (map[c] = pal[i]));
    const key = (v) => (keep.includes(v) ? v : "Other");
    const cats = keep.length < all.length ? [...keep, "Other"] : keep;
    map.Other = th.muted;
    return { map, cats, key, legend: true };
  }

  // ---------------------------------------------------------------- scatter
  function scatter(el, chart, style, th) {
    const { spec, data, stats } = chart;
    const x = spec.x, y = spec.y, lab = spec.label, hi = new Set(asList(spec.highlight));
    const pal = resolvePalette(style);
    const sizeOf = (() => {
      if (!spec.size) return () => 10;
      const vals = data.map(d => +d[spec.size] || 0), mx = Math.max(...vals, 1);
      return (d) => 6 + 18 * Math.sqrt(Math.max(0, +d[spec.size] || 0) / mx);
    })();
    const hover = (d) => `<b>${lab ? d[lab] : ""}</b>${spec.group && spec.group !== lab ? " · " + d[spec.group] : ""}` +
      `<br>${label(x)}: ${fmt(d[x], x, spec)}<br>${label(y)}: ${fmt(d[y], y, spec)}` +
      (spec.size ? `<br>${label(spec.size)}: ${fmt(d[spec.size], spec.size, spec)}` : "") + "<extra></extra>";
    const mk = (rows, color, name, extra = {}) => ({
      type: "scatter", mode: "markers", name, x: rows.map(d => d[x]), y: rows.map(d => d[y]),
      hovertemplate: rows.map(hover),
      marker: { color, size: rows.map(sizeOf), opacity: 0.82, line: { color: th.surface, width: 1.5 }, ...extra },
    });
    const traces = [];
    let legend = false;
    const normal = data.filter(d => !(lab && hi.has(d[lab])));
    if (spec.group) {
      const g = groupColors(normal.map(d => d[spec.group]), spec.group, style, th);
      legend = g.legend;
      g.cats.forEach(c => traces.push(mk(normal.filter(d => g.key(d[spec.group]) === c), g.map[c], String(c))));
    } else {
      traces.push(mk(normal, pal[0], "Players"));
    }
    const his = data.filter(d => lab && hi.has(d[lab]));
    if (his.length) traces.push(mk(his, style.accent, "Highlighted", { size: his.map(d => sizeOf(d) + 5), opacity: 1, line: { color: th.surface, width: 2 } }));

    const layout = baseLayout(th, style, spec, { showlegend: legend, hovermode: "closest" });
    const annotations = [], shapes = [];
    if (spec.trendline !== false && stats && stats.slope !== undefined) {
      const [x0, x1] = stats.x_range;
      shapes.push({ type: "line", x0, x1, y0: stats.intercept + stats.slope * x0, y1: stats.intercept + stats.slope * x1,
        line: { color: th.muted, width: 2, dash: "dash" }, layer: "below" });
      annotations.push({ x: x1, y: stats.intercept + stats.slope * x1, text: `r = ${stats.pearson_r.toFixed(2)}`,
        showarrow: false, xanchor: "right", yanchor: "bottom", font: { color: th.muted, size: 12 } });
    }
    if (style.show_labels && lab) {
      // label the interesting points only: highlights + extremes on each axis
      const by = (k, dir) => [...data].filter(d => typeof d[k] === "number").sort((a, b) => dir * (b[k] - a[k]));
      const pick = new Map();
      his.forEach(d => pick.set(d[lab], d));
      [[y, 1, 1], [y, -1, 1], [x, 1, 2], [x, -1, 2]].forEach(([k, dir, n]) => by(k, dir).slice(0, n).forEach(d => pick.set(d[lab], d)));
      [...pick.values()].slice(0, 10).forEach((d, i) => annotations.push({
        x: d[x], y: d[y], text: hi.has(d[lab]) ? `<b>${d[lab]}</b>` : d[lab], showarrow: true, arrowhead: 0,
        arrowcolor: th.axis, ax: 0, ay: i % 2 ? -32 : -18, font: { size: 11, color: th.text }, bgcolor: th.surface, borderpad: 1,
      }));
    }
    // team logos at their points (small team-level scatters)
    const images = [];
    if (style.show_images && data.length <= 40 && data[0] && data[0].TEAM_ID && !data[0].PLAYER_ID) {
      const xs = data.map(d => +d[x]), ys = data.map(d => +d[y]);
      const sx = (Math.max(...xs) - Math.min(...xs) || 1) * 0.06, sy = (Math.max(...ys) - Math.min(...ys) || 1) * 0.08;
      data.forEach(d => images.push({ source: logoUrl(d.TEAM_ID), xref: "x", yref: "y", x: d[x], y: d[y],
        sizex: sx, sizey: sy, xanchor: "center", yanchor: "middle", layer: "above" }));
      traces.forEach(t => (t.marker.opacity = 0.15));
    }
    Object.assign(layout, { shapes, annotations, images });
    plot(el, traces, layout);
  }

  // ---------------------------------------------------------------- bar & line
  function xy(el, chart, style, th, kind) {
    const { spec, data } = chart;
    const ys = asList(spec.y), x = spec.x, horiz = kind === "bar" && spec.orientation === "h";
    const pal = resolvePalette(style), hi = new Set(asList(spec.highlight));
    let series;
    if (ys.length > 1) series = ys.map((col, i) => ({ name: label(col), rows: data, col, color: pal[i] || th.muted }));
    else if (spec.group) {
      const g = groupColors(data.map(d => d[spec.group]), spec.group, style, th);
      series = g.cats.map(c => ({ name: String(c), rows: data.filter(d => g.key(d[spec.group]) === c), col: ys[0], color: g.map[c] }));
    } else series = [{ name: label(ys[0]), rows: data, col: ys[0], color: pal[0] }];

    const nBars = series.reduce((s, r) => s + r.rows.length, 0);
    const traces = series.map((s) => {
      const cats = s.rows.map(d => (x === "STAT" ? (LABELS[d[x]] || d[x]) : d[x]));
      const vals = s.rows.map(d => d[s.col]);
      let color = s.color;
      if (series.length === 1 && kind === "bar") {
        color = s.rows.map(d => {
          if (hi.has(d[x]) || hi.has(d.PLAYER_NAME)) return style.accent;
          if (style.palette === "teams" && d.TEAM_ABBREVIATION) return teamColor(d.TEAM_ABBREVIATION, th.surface) || s.color;
          return s.color;
        });
      }
      const t = {
        type: kind === "bar" ? "bar" : "scatter", name: s.name,
        x: horiz ? vals : cats, y: horiz ? cats : vals,
        hovertemplate: s.rows.map(d => `<b>${d[x]}</b>${series.length > 1 ? " · " + s.name : ""}<br>${label(s.col)}: ${fmt(d[s.col], s.col, spec)}<extra></extra>`),
      };
      if (kind === "bar") {
        t.orientation = horiz ? "h" : "v";
        t.marker = { color, line: { color: th.surface, width: 1 } };
        if (style.show_labels && nBars <= 30) {
          t.text = vals.map(v => fmt(v, s.col, spec)); t.textposition = "outside"; t.cliponaxis = false;
          t.textfont = { color: th.text, size: 11 };
        }
      } else {
        t.mode = data.length > 60 ? "lines" : "lines+markers";
        t.line = { color, width: 2, shape: "linear" };
        t.marker = { size: 7, color, line: { color: th.surface, width: 1.5 } };
      }
      return t;
    });
    const layout = baseLayout(th, style, spec, {
      showlegend: series.length > 1, barmode: spec.barmode || "group", bargap: 0.28, bargroupgap: 0.06,
      barcornerradius: 4, hovermode: kind === "line" ? "x unified" : "closest",
    });
    const valAxis = horiz ? layout.xaxis : layout.yaxis;
    if (ys.length === 1 && isPct(ys[0], spec)) valAxis.tickformat = ".0%";
    if (ys.length > 1 || spec.group) valAxis.title.text = spec.y_title ?? (ys.length === 1 ? label(ys[0]) : "");
    if (horiz) {
      layout.yaxis.autorange = "reversed"; layout.yaxis.showgrid = false; layout.margin.l = 140;
      layout.xaxis.title.text = spec.x_title ?? label(ys[0]); layout.yaxis.title.text = spec.y_title ?? "";
    } else if (kind === "bar") layout.xaxis.showgrid = false;
    if (kind === "line" && style.show_labels && series.length > 1 && series.length <= 4) {
      layout.annotations = series.map((s, i) => {   // direct labels at line ends
        const t = traces[i]; const n = t.x.length - 1;
        return { x: t.x[n], y: t.y[n], text: s.name, showarrow: false, xanchor: "left", xshift: 6, font: { color: th.text, size: 11 } };
      });
      layout.margin.r = 90;
    }
    plot(el, traces, layout);
  }

  function histogram(el, chart, style, th) {
    const { spec, data } = chart, pal = resolvePalette(style);
    const groups = spec.group ? unique(data.map(d => d[spec.group])).slice(0, 4) : [null];
    const traces = groups.map((g, i) => ({
      type: "histogram", name: g ?? label(spec.x), opacity: groups.length > 1 ? 0.65 : 1,
      x: data.filter(d => g === null || d[spec.group] === g).map(d => d[spec.x]),
      nbinsx: spec.bins || 25, marker: { color: pal[i], line: { color: th.surface, width: 1.5 } },
    }));
    const layout = baseLayout(th, style, spec, { barmode: "overlay", showlegend: groups.length > 1, bargap: 0.04 });
    layout.yaxis.title.text = spec.y_title ?? "Count";
    plot(el, traces, layout);
  }

  // ---------------------------------------------------------------- heatmap
  function heatmap(el, chart, style, th) {
    const { spec, matrix } = chart;
    const xs = matrix.x.map(c => label(c));
    const cells = matrix.x.length * matrix.y.length;
    const rawFmt = (v, j) => fmt(v, matrix.x[j], spec);
    const trace = {
      type: "heatmap", x: xs, y: matrix.y, z: matrix.z, xgap: 2, ygap: 2,
      colorscale: matrix.normalized ? divergingScale(th.dark) : SEQUENTIAL.map((c, i) => [i / (SEQUENTIAL.length - 1), c]),
      zmid: matrix.normalized ? 0 : undefined,
      customdata: matrix.raw.map(row => row.map((v, j) => rawFmt(v, j))),
      hovertemplate: "<b>%{y}</b><br>%{x}: %{customdata}" + (matrix.normalized ? "<br>vs. average: %{z:+.2f} SD" : "") + "<extra></extra>",
      colorbar: { title: { text: matrix.normalized ? "SD from avg" : "", font: { color: th.muted, size: 11 } },
        tickfont: { color: th.muted }, outlinewidth: 0, thickness: 10 },
    };
    if (style.show_labels && cells <= 400) {
      trace.text = trace.customdata; trace.texttemplate = "%{text}"; trace.textfont = { size: 10 };
    }
    const layout = baseLayout(th, style, spec);
    layout.yaxis.autorange = "reversed"; layout.xaxis.side = "top"; layout.xaxis.showgrid = layout.yaxis.showgrid = false;
    layout.xaxis.title.text = ""; layout.yaxis.title.text = ""; layout.margin.t = 40;
    plot(el, [trace], layout);
  }

  // ---------------------------------------------------------------- shot chart
  function shotChart(el, chart, style, th) {
    const { spec, data, stats } = chart;
    const mode = style.shot_mode || spec.shot_mode || "dots";
    const pal = resolvePalette(style);
    const traces = [], annotations = [];
    const shotHover = (d) => `${d.SHOT_MADE_FLAG ? "Made" : "Missed"} · ${d.SHOT_DISTANCE ?? ""} ft` +
      (d.ACTION_TYPE ? `<br>${d.ACTION_TYPE}` : "") + (d.GAME_DATE ? `<br>${d.GAME_DATE}` : "") + "<extra></extra>";

    if (mode === "hex") {
      const s = 14, bins = new Map();
      data.forEach(d => {
        const q = (Math.sqrt(3) / 3 * d.LOC_X - d.LOC_Y / 3) / s, r = (2 / 3 * d.LOC_Y) / s;
        let rx = Math.round(q), rz = Math.round(r), ry = Math.round(-q - r);
        const dx = Math.abs(rx - q), dz = Math.abs(rz - r), dy = Math.abs(ry + q + r);
        if (dx > dy && dx > dz) rx = -ry - rz; else if (dz > dy) rz = -rx - ry;
        const k = rx + "," + rz;
        const b = bins.get(k) || { q: rx, r: rz, n: 0, m: 0, exp: 0 };
        b.n++; b.m += d.SHOT_MADE_FLAG; b.exp += expectedFg(d); bins.set(k, b);
      });
      const arr = [...bins.values()].filter(b => b.n >= 2);
      const maxN = Math.max(...arr.map(b => b.n), 1);
      const pxPerUnit = (el.clientWidth || 600) / 520;
      traces.push({
        type: "scatter", mode: "markers",
        x: arr.map(b => s * Math.sqrt(3) * (b.q + b.r / 2)), y: arr.map(b => s * 1.5 * b.r),
        marker: {
          symbol: "hexagon", size: arr.map(b => Math.max(4, 2 * s * pxPerUnit * Math.sqrt(b.n / maxN) * 0.98)),
          color: arr.map(b => b.m / b.n - b.exp / b.n), cmin: -0.15, cmax: 0.15,
          colorscale: divergingScale(th.dark), line: { width: 0 },
          colorbar: { title: { text: "FG% vs. league avg", font: { color: th.muted, size: 11 }, side: "top" }, tickformat: "+.0%",
            tickfont: { color: th.muted, size: 10 }, outlinewidth: 0, thickness: 8, len: 0.42,
            orientation: "h", x: 0.5, xanchor: "center", y: 0.97, yanchor: "top", bgcolor: th.court },
        },
        hovertemplate: arr.map(b => `${b.m}/${b.n} (${(100 * b.m / b.n).toFixed(0)}%)<br>League avg here ≈ ${(100 * b.exp / b.n).toFixed(0)}%<extra></extra>`),
      });
    } else {
      const made = data.filter(d => d.SHOT_MADE_FLAG), miss = data.filter(d => !d.SHOT_MADE_FLAG);
      const faint = mode === "zones";
      traces.push({ type: "scatter", mode: "markers", name: "Missed", x: miss.map(d => d.LOC_X), y: miss.map(d => d.LOC_Y),
        marker: { symbol: "x-thin", size: 7, line: { width: 1.5, color: th.muted }, opacity: faint ? 0.15 : 0.55 }, hovertemplate: miss.map(shotHover) });
      traces.push({ type: "scatter", mode: "markers", name: "Made", x: made.map(d => d.LOC_X), y: made.map(d => d.LOC_Y),
        marker: { size: 7, color: pal[0], opacity: faint ? 0.2 : 0.8, line: { color: th.court, width: 1 } }, hovertemplate: made.map(shotHover) });
      if (faint && data.length && data[0].SHOT_ZONE_BASIC) {
        const zones = {};
        data.forEach(d => { const z = (zones[d.SHOT_ZONE_BASIC] ||= { x: 0, y: 0, n: 0, m: 0 }); z.x += d.LOC_X; z.y += d.LOC_Y; z.n++; z.m += d.SHOT_MADE_FLAG; });
        // fixed label spots for stats.nba.com's zone names; centroid for anything else
        const SPOT = { "Restricted Area": [0, 18], "In The Paint (Non-RA)": [0, 105], "Mid-Range": [0, 185],
          "Left Corner 3": [-195, 30], "Right Corner 3": [195, 30], "Above the Break 3": [0, 300] };
        Object.entries(zones).filter(([n, z]) => z.n >= 5 && n !== "Backcourt").forEach(([name, z]) => annotations.push({
          x: (SPOT[name] || [Math.max(-200, Math.min(200, z.x / z.n))])[0], y: (SPOT[name] || [0, z.y / z.n])[1], showarrow: false, bgcolor: th.surface, bordercolor: th.axis, borderpad: 4,
          text: `<b>${(100 * z.m / z.n).toFixed(1)}%</b><br><span style="font-size:10px">${z.m}/${z.n} · ${name}</span>`,
          font: { color: th.text, size: 13 },
        }));
      }
    }
    const layout = baseLayout(th, style, spec, {
      shapes: courtShapes(th.line, th.court), annotations, showlegend: mode === "dots", hovermode: "closest",
      margin: { l: 8, r: 8, t: 8, b: 8 },
    });
    Object.assign(layout.xaxis, { range: COURT_RANGE.x, visible: false, fixedrange: false, showgrid: false });
    Object.assign(layout.yaxis, { range: COURT_RANGE.y, visible: false, scaleanchor: "x", scaleratio: 1, showgrid: false });
    layout.legend = { ...layout.legend, y: 0.99, x: 0.01, orientation: "v", bgcolor: th.court };
    if (style.show_images && chart.player_id) {
      layout.images = [{ source: headshotUrl(chart.player_id), xref: "x", yref: "y", x: 245, y: 420, sizex: 110, sizey: 80, xanchor: "right", yanchor: "top" }];
    }
    plot(el, traces, layout);
  }

  // ---------------------------------------------------------------- table (HTML)
  function tableHtml(chart, style, th, cols, sortState) {
    const { spec } = chart;
    let rows = [...chart.data];
    if (sortState && sortState.col) rows.sort((a, b) => {
      const A = a[sortState.col], B = b[sortState.col];
      return (typeof A === "number" && typeof B === "number" ? A - B : String(A).localeCompare(String(B))) * sortState.dir;
    });
    const hi = new Set(asList(spec.highlight));
    const numeric = cols.filter(c => rows.some(r => typeof r[c] === "number") && !/_ID$/.test(c));
    const ext = Object.fromEntries(numeric.map(c => {
      const v = rows.map(r => r[c]).filter(v => typeof v === "number");
      return [c, [Math.min(...v), Math.max(...v)]];
    }));
    const shade = (c, v) => {
      if (typeof v !== "number" || !ext[c] || ext[c][1] === ext[c][0]) return "";
      const t = (v - ext[c][0]) / (ext[c][1] - ext[c][0]);
      const col = mix(th.surface, th.dark ? "#338ced" : "#84b9f3", t * (th.dark ? 0.55 : 0.75));
      return `background:${col}`;
    };
    const img = (r) => {
      if (!style.show_images) return "";
      if (r.PLAYER_ID) return `<img class="hs" src="${headshotUrl(r.PLAYER_ID)}" alt="" loading="lazy" onerror="this.remove()">`;
      if (r.TEAM_ID) return `<img class="logo" src="${logoUrl(r.TEAM_ID)}" alt="" loading="lazy" onerror="this.remove()">`;
      return "";
    };
    const head = cols.map(c => `<th data-col="${c}" class="${numeric.includes(c) ? "num" : ""}">${label(c)}${sortState && sortState.col === c ? (sortState.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("");
    const body = rows.map(r => `<tr class="${cols.some(c => hi.has(r[c])) ? "hi" : ""}">` + cols.map((c, i) =>
      `<td class="${numeric.includes(c) ? "num" : ""}" style="${numeric.includes(c) ? shade(c, r[c]) : ""}">${i === 0 ? img(r) : ""}${fmt(r[c], c, spec)}</td>`).join("") + "</tr>").join("");
    return `<table class="data-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }
  window.renderTable = tableHtml;

  // Every chart gets an explicit height so switching between charts never leaves a stale size.
  function heightFor(el, chart, style) {
    const kind = chart.type === "bar" || chart.type === "line" ? (style.kind_override?.[chart.id] || chart.type) : chart.type;
    if (kind === "shot_chart") return Math.round(Math.min(el.parentElement.clientWidth - 48, 720) * 477 / 504);
    if (kind === "heatmap") return Math.max(360, 26 * chart.matrix.y.length + 110);
    if (kind === "bar" && chart.spec.orientation === "h") {
      const n = new Set(chart.data.map(d => d[chart.spec.x])).size;
      return Math.max(360, 30 * n + 110);
    }
    return 480;
  }

  window.renderChart = function (el, chart, style) {
    const h = heightFor(el, chart, style);
    el.dataset.viewKey = [chart.id, style.kind_override?.[chart.id] || "", chart.type === "shot_chart" ? (style.shot_mode || chart.spec.shot_mode || "dots") : "", style.theme].join("|");
    el.style.height = h + "px";
    return draw(el, chart, style);
  };

  function draw(el, chart, style) {
    const th = THEMES[style.theme] || THEMES.light;
    const kind = chart.type === "bar" || chart.type === "line" ? (style.kind_override?.[chart.id] || chart.type) : chart.type;
    if (kind === "scatter") return scatter(el, chart, style, th);
    if (kind === "bar" || kind === "line") return xy(el, chart, style, th, kind);
    if (kind === "histogram") return histogram(el, chart, style, th);
    if (kind === "heatmap") return heatmap(el, chart, style, th);
    if (kind === "shot_chart") return shotChart(el, chart, style, th);
  }
})();
