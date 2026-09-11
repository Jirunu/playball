import { FallbackAiAdapter } from './fallback-ai.adapter';

/**
 * 폴백 AI 어댑터 (S15P21A503-504).
 *
 * `.env`·`.env.test` 의 기본값이 `AI_ADAPTER=fallback` 이다. **이 어댑터가 던지면
 * AI 서버 없이 백엔드가 못 돈다** — 그게 이 어댑터의 존재 이유라 그것부터 본다.
 */
describe('FallbackAiAdapter', () => {
  it('던지지 않고 받은 팀명을 그대로 실어 돌려준다', async () => {
    const result = await new FallbackAiAdapter().fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
    });

    expect(result.away.team).toBe('두산');
    expect(result.home.team).toBe('LG');
  });

  it('전적·순위 칸은 null 이고 뉴스 요약만 고정 문구다', async () => {
    const result = await new FallbackAiAdapter().fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
    });

    for (const team of [result.away, result.home]) {
      // 고정값뿐이라 예측·추천 표현이 섞일 여지가 없다 (CLAUDE.md §7).
      // 실제 AI 응답과 같은 모양이다 — 전적은 null, 뉴스 요약만 문자열 (S15P21A503-522).
      expect(team.newsSummary).toBe('관련 뉴스 없음');
      expect(team.recentForm).toBeNull();
      expect(team.headToHead).toBeNull();
      expect(team.rank).toBeNull();
      expect(team.wins).toBeNull();
      expect(team.losses).toBeNull();
      expect(team.draws).toBeNull();
      expect(team.winRate).toBeNull();
      expect(team.gamesBehind).toBeNull();
    }
  });

  it('일정은 빈 목록이다 — 휴식일과 같은 모양 (S15P21A503-490)', async () => {
    // 경기를 지어내지 않는다. 목록 자체가 응답이라 흉내내려면 없는 팀을 만들어야 하고,
    // 그러면 로컬에서 본 kbo_games 가 실제와 달라진다.
    const result = await new FallbackAiAdapter().fetchSchedule({
      date: '2026-09-11',
    });

    expect(result).toEqual({ date: '2026-09-11', games: [] });
  });
});
