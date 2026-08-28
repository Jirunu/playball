import { NextResponse } from "next/server";
import { fetchSchedule, todayDate } from "@/lib/kbo/api";

export async function GET(req: Request): Promise<Response> {
  const date = new URL(req.url).searchParams.get("date") ?? todayDate();
  try {
    const games = await fetchSchedule(date);
    return NextResponse.json({ date, games });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
