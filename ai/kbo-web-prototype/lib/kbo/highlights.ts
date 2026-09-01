// kbo-cli(src/render.ts filterResultHighlights) 이식 — 렌더 계층에서만 쓰는
// 순수 필터라 서버 전용 api.ts 와 분리해 클라이언트 컴포넌트에서도 import 가능하다.
const SIMPLE_COUNT_RE = /^\d+구\s*(볼|스트라이크|파울|타격|헛스윙|번트)/;
const RESULT_META_RE = /^(승리투수|패전투수|세이브투수|결승타|블론세이브|홀드)\s*:/;

export function filterResultHighlights(plays: string[]): string[] {
  return plays.filter((p) => !SIMPLE_COUNT_RE.test(p) && !RESULT_META_RE.test(p));
}
