package com.ssafy.kboscraper.api.dto.responses

// team: 소속 팀 전체 이름(awayTeam/homeTeam 중 하나), 로스터에서 이름을 못 찾으면 "확인불가".
// halfInning: "N회초"(원정 공격) / "N회말"(홈 공격) — 이닝 숫자를 원본 텍스트에서 못 찾으면 null.
// text: KBO 원본 텍스트 그대로(선수명+부가정보), 가공하지 않음.
data class BoxScoreEvent(
    val team: String,
    val halfInning: String?,
    val text: String
)

data class BoxScoreResponse(
    val gameKey: String,
    val awayTeam: String,
    val homeTeam: String,
    val awayScore: Int?,
    val homeScore: Int?,
    val stadium: String?,
    val gameWinningHit: List<BoxScoreEvent>,
    val homeRuns: List<BoxScoreEvent>,
    val triples: List<BoxScoreEvent>,
    val doubles: List<BoxScoreEvent>,
    val errors: List<BoxScoreEvent>,
    val doublePlays: List<BoxScoreEvent>
)
