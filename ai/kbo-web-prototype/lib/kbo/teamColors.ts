// kbo-cli(src/render.ts TEAM_HEX/brightHex) 이식 — 팀 식별색.
export const TEAM_HEX: Record<string, string> = {
  LG: "#C30452",
  두산: "#1A1748",
  KIA: "#EA0029",
  KT: "#333333",
  삼성: "#074CA1",
  한화: "#FC4E00",
  SSG: "#CE0E2D",
  롯데: "#041E42",
  NC: "#315288",
  키움: "#570514",
};

// 어두운 팀 컬러(검정/남색 등)는 채도를 유지한 채 최대 채널을 끌어올려
// 어두운 배경에서도 보이게 한다.
function brightHex(hex: string): string {
  let r = Number.parseInt(hex.slice(1, 3), 16);
  let g = Number.parseInt(hex.slice(3, 5), 16);
  let b = Number.parseInt(hex.slice(5, 7), 16);
  const max = Math.max(r, g, b);
  if (max === 0) return "#969696";
  if (max < 150) {
    const f = 150 / max;
    r = Math.round(r * f);
    g = Math.round(g * f);
    b = Math.round(b * f);
  }
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

export function teamColor(name: string): string {
  const hex = TEAM_HEX[name];
  return hex ? brightHex(hex) : "#9ca3af";
}
