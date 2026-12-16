// Team ids, abbreviations and brand colors [primary, secondary, tertiary].
// Edit freely: these drive the per-team palettes and team-colored marks.
window.TEAMS = {
  ATL: { id: 1610612737, name: "Hawks",        colors: ["#E03A3E", "#C1D32F", "#26282A"] },
  BOS: { id: 1610612738, name: "Celtics",      colors: ["#007A33", "#BA9653", "#963821"] },
  CLE: { id: 1610612739, name: "Cavaliers",    colors: ["#860038", "#FDBB30", "#041E42"] },
  NOP: { id: 1610612740, name: "Pelicans",     colors: ["#0C2340", "#C8102E", "#85714D"] },
  CHI: { id: 1610612741, name: "Bulls",        colors: ["#CE1141", "#000000", "#A0A0A0"] },
  DAL: { id: 1610612742, name: "Mavericks",    colors: ["#00538C", "#B8C4CA", "#002B5E"] },
  DEN: { id: 1610612743, name: "Nuggets",      colors: ["#0E2240", "#FEC524", "#8B2131"] },
  GSW: { id: 1610612744, name: "Warriors",     colors: ["#1D428A", "#FFC72C", "#26282A"] },
  HOU: { id: 1610612745, name: "Rockets",      colors: ["#CE1141", "#000000", "#C4CED4"] },
  LAC: { id: 1610612746, name: "Clippers",     colors: ["#C8102E", "#1D428A", "#BEC0C2"] },
  LAL: { id: 1610612747, name: "Lakers",       colors: ["#552583", "#FDB927", "#000000"] },
  MIA: { id: 1610612748, name: "Heat",         colors: ["#98002E", "#F9A01B", "#000000"] },
  MIL: { id: 1610612749, name: "Bucks",        colors: ["#00471B", "#EEE1C6", "#0077C0"] },
  MIN: { id: 1610612750, name: "Timberwolves", colors: ["#0C2340", "#236192", "#78BE20"] },
  BKN: { id: 1610612751, name: "Nets",         colors: ["#111111", "#777D84", "#C4CED4"] },
  NYK: { id: 1610612752, name: "Knicks",       colors: ["#006BB6", "#F58426", "#BEC0C2"] },
  ORL: { id: 1610612753, name: "Magic",        colors: ["#0077C0", "#C4CED4", "#000000"] },
  IND: { id: 1610612754, name: "Pacers",       colors: ["#002D62", "#FDBB30", "#BEC0C2"] },
  PHI: { id: 1610612755, name: "76ers",        colors: ["#006BB6", "#ED174C", "#002B5C"] },
  PHX: { id: 1610612756, name: "Suns",         colors: ["#1D1160", "#E56020", "#F9AD1B"] },
  POR: { id: 1610612757, name: "Trail Blazers",colors: ["#E03A3E", "#000000", "#A0A0A0"] },
  SAC: { id: 1610612758, name: "Kings",        colors: ["#5A2D81", "#63727A", "#000000"] },
  SAS: { id: 1610612759, name: "Spurs",        colors: ["#000000", "#C4CED4", "#8A8D8F"] },
  OKC: { id: 1610612760, name: "Thunder",      colors: ["#007AC1", "#EF3B24", "#002D62"] },
  TOR: { id: 1610612761, name: "Raptors",      colors: ["#CE1141", "#000000", "#A1A1A4"] },
  UTA: { id: 1610612762, name: "Jazz",         colors: ["#4E2A84", "#000000", "#F9A01B"] },
  MEM: { id: 1610612763, name: "Grizzlies",    colors: ["#5D76A9", "#12173F", "#F5B112"] },
  WAS: { id: 1610612764, name: "Wizards",      colors: ["#002B5C", "#E31837", "#C4CED4"] },
  DET: { id: 1610612765, name: "Pistons",      colors: ["#C8102E", "#1D42BA", "#BEC0C2"] },
  CHA: { id: 1610612766, name: "Hornets",      colors: ["#1D1160", "#00788C", "#A1A1A4"] },
};
window.TEAM_BY_ID = Object.fromEntries(Object.entries(TEAMS).map(([ab, t]) => [t.id, ab]));

window.headshotUrl = (playerId) => `https://cdn.nba.com/headshots/nba/latest/260x190/${playerId}.png`;
window.logoUrl = (teamId) => `https://cdn.nba.com/logos/nba/${teamId}/global/L/logo.svg`;
