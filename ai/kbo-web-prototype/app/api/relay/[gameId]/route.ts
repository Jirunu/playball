import { NextResponse } from "next/server";
import { fetchRelay, fetchSchedule, normalize, todayDate } from "@/lib/kbo/api";
import {
  MOCK_BEFORE_ID,
  MOCK_GAME_ID,
  MOCK_RESULT_ID,
  mockBeforeGame,
  mockNormalizedGame,
  mockResultGame,
} from "@/lib/kbo/mock";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ gameId: string }> }
): Promise<Response> {
  const { gameId } = await params;
  const url = new URL(req.url);
  if (gameId === MOCK_GAME_ID) {
    // ?frame=N 이 오면 재생 위치를 그 프레임으로 고정 (수동 스크럽), 없으면 자동 재생.
    const raw = url.searchParams.get("frame");
    const frameIndex = raw != null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
    return NextResponse.json(mockNormalizedGame(frameIndex));
  }
  if (gameId === MOCK_RESULT_ID) {
    return NextResponse.json(mockResultGame());
  }
  if (gameId === MOCK_BEFORE_ID) {
    return NextResponse.json(mockBeforeGame());
  }
  const date = url.searchParams.get("date") ?? todayDate();
  try {
    const games = await fetchSchedule(date);
    const sched = games.find((g) => g.gameId === gameId);
    if (!sched) {
      return NextResponse.json({ error: `gameId ${gameId} not found on ${date}` }, { status: 404 });
    }
    const relay = await fetchRelay(gameId);
    const game = normalize(sched, relay);
    return NextResponse.json(game);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
