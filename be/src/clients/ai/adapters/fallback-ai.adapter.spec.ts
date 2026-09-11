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
});
