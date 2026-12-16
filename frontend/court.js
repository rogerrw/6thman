// Half-court drawing in stats.nba.com shot coordinates: tenths of feet, hoop at (0, 0),
// baseline at y = -47.5, half-court line at y = 422.5, sidelines at x = ±250.

(function () {
  function arc(cx, cy, r, a0, a1, n = 48) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * (i / n);
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }
  const path = (pts, close = false) =>
    "M " + pts.map(p => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" L ") + (close ? " Z" : "");

  // 3-pt line: corners at x = ±220 meet the 23.75 ft arc where y = sqrt(237.5² - 220²) ≈ 89.5
  const threeA = Math.acos(220 / 237.5);
  // the arc runs from the left corner (angle π-a) over the top to the right corner (angle a)
  const threePts = [[-220, -47.5], ...arc(0, 0, 237.5, Math.PI - threeA, threeA), [220, -47.5]];

  window.courtShapes = function (lineColor, courtFill, lw = 1.6) {
    const L = { color: lineColor, width: lw };
    const s = (type, extra) => Object.assign({ type, xref: "x", yref: "y", line: L, layer: "below" }, extra);
    return [
      s("rect", { x0: -250, y0: -47.5, x1: 250, y1: 422.5, fillcolor: courtFill }),        // floor
      s("rect", { x0: -80, y0: -47.5, x1: 80, y1: 142.5 }),                                  // paint (16 ft)
      s("rect", { x0: -60, y0: -47.5, x1: 60, y1: 142.5 }),                                  // inner lane (12 ft)
      s("path", { path: path(arc(0, 142.5, 60, 0, Math.PI)) }),                             // free-throw top
      s("path", { path: path(arc(0, 142.5, 60, Math.PI, 2 * Math.PI)), line: { ...L, dash: "dot" } }),
      s("path", { path: path(arc(0, 0, 40, 0, Math.PI)) }),                                 // restricted area
      s("line", { x0: -30, y0: -7.5, x1: 30, y1: -7.5 }),                                   // backboard
      s("circle", { x0: -7.5, y0: -7.5, x1: 7.5, y1: 7.5 }),                               // hoop
      s("path", { path: path(threePts) }),                                                  // 3-pt line
      s("path", { path: path(arc(0, 422.5, 60, Math.PI, 2 * Math.PI)) }),                   // center circle
      s("path", { path: path(arc(0, 422.5, 20, Math.PI, 2 * Math.PI)) }),
    ];
  };

  window.COURT_RANGE = { x: [-252, 252], y: [-52, 425] };

  // Rough league-average FG% by shot location, used to colour hot/cold zones.
  window.expectedFg = (shot) => {
    const d = shot.SHOT_DISTANCE ?? Math.hypot(shot.LOC_X, shot.LOC_Y) / 10;
    const is3 = shot.SHOT_TYPE ? shot.SHOT_TYPE.startsWith("3") :
      (Math.abs(shot.LOC_X) >= 220 && shot.LOC_Y < 92) || Math.hypot(shot.LOC_X, shot.LOC_Y) >= 237.5;
    if (is3) return 0.36;
    if (d < 4) return 0.64;
    if (d < 10) return 0.43;
    return 0.41;
  };
})();
