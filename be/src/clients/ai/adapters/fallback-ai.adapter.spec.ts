import { AiError, type AiPort } from '../ai.port';
import { FallbackAiAdapter } from './fallback-ai.adapter';

/**
 * 폴백 AI 어댑터 (S15P21A503-504).
 *
 * `.env`·`.env.test` 의 기본값이 `AI_ADAPTER=fallback` 이다. **이 어댑터가 던지면
 * AI 서버 없이 백엔드가 못 돈다** — 그게 이 어댑터의 존재 이유라 그것부터 본다.
 *
 * 예외가 하나 있다 — 복기(`createRecap`)는 **일부러 던진다** (S15P21A503-494). 이유는
 * 아래 그 케이스에 적었다.
 */
describe('FallbackAiAdapter', () => {
  it('던지지 않고 받은 팀명을 그대로 실어 돌려준다', async () => {
    const result = await new FallbackAiAdapter().fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
      gameId: '42',
    });

    expect(result.away.team).toBe('두산');
    expect(result.home.team).toBe('LG');
  });

  it('전적·순위 칸은 null 이고 뉴스 요약만 고정 문구다', async () => {
    const result = await new FallbackAiAdapter().fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
      gameId: '42',
    });

    for (const team of [result.away, result.home]) {
      // 고정값뿐이라 예측·추천 표현이 섞일 여지가 없다 (CLAUDE.md §7).
      // 실제 AI 응답과 같은 모양이다 — 대부분 null, 뉴스 요약은 문자열 (S15P21A503-522).
      expect(team.newsSummary).toBe('관련 뉴스 없음');
      // ⚠️ 전적 두 칸만 값이 있다 (S15P21A503-549). `recentForm` 이 양 팀 다 비면 수집
      // 처리기가 저장을 막으므로, null 로 두면 로컬에 ai_contents 가 한 줄도 안 쌓인다.
      expect(team.recentForm).toBe('최근 5경기 3승 2패');
      expect(team.headToHead).toBe('4승 0무 2패');
      expect(team.rank).toBeNull();
      expect(team.wins).toBeNull();
      expect(team.losses).toBeNull();
      expect(team.draws).toBeNull();
      expect(team.winRate).toBeNull();
      expect(team.gamesBehind).toBeNull();
      // S15P21A503-597 의 네 칸도 `null` 이다 — AI 도 오늘 경기를 못 찾으면 여기를 비운다.
      expect(team.recentLineup).toBeNull();
      expect(team.keyPlayers).toBeNull();
      expect(team.teamRecord).toBeNull();
      expect(team.starterAnalysis).toBeNull();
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

  it('질의응답도 던지지 않고 AI 의 보류 문구를 그대로 준다', async () => {
    // 포트 타입으로 부른다 — 실제 호출자(서비스)가 보는 계약이 이것이고, 어댑터가 질문을
    // 안 보는 것은 구현 사정이다.
    const port: AiPort = new FallbackAiAdapter();

    const result = await port.askQuestion({
      question: '두산 선발 누구야?',
      sessionId: '42:abc123',
    });

    // AI 서버의 `_INSUFFICIENT_RESPONSE` 와 같은 값이라 화면에 새 문구가 생기지 않는다.
    expect(result.answer).toBe(
      '죄송하지만 현재 제공되는 데이터로는 확인이 어렵습니다.',
    );

    // 🔴 가드레일에 걸린 것이 아니라 **AI 서버가 없어서** 답하지 못한 것이다.
    // true 로 주면 화면이 "답하지 않기로 했다" 로 잘못 읽는다.
    expect(result.isGuardrailTriggered).toBe(false);
  });

  it('복기만은 던진다 (S15P21A503-494)', async () => {
    // 🔴 위 셋과 갈리는 유일한 자리다. 복기에는 "값 없음" 모양이 없어서 — `summary` 가
    // 필수 문자열이다 — 무엇을 돌려주든 지어낸 문장이고, 그 문장은 ai_contents 에
    // 이벤트당 한 번 쓰이고 영구히 남는다. AI 가 실패 안내 문구를 200 대신 502 로 바꿔
    // 주는(S15P21A503-499) 이유를 어댑터가 되살리게 된다.
    const port: AiPort = new FallbackAiAdapter();

    const call = port.createRecap({
      gameDate: '2026-09-10',
      awayTeam: 'SSG',
      homeTeam: '두산',
      awayScore: 1,
      homeScore: 0,
    });

    await expect(call).rejects.toBeInstanceOf(AiError);
  });
});
