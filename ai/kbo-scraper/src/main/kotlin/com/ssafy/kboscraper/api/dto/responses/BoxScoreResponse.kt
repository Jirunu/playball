package com.ssafy.kboscraper.api.dto.responses

data class BoxScoreResponse(
    val gameKey: String,
    val awayTeam: String,
    val homeTeam: String,
    val awayScore: Int?,
    val homeScore: Int?,
    val stadium: String?,
    val crowd: String?,
    val gameTime: String?,
    val gameWinningHit: String?,
    val homeRuns: String?,
    val triples: String?,
    val doubles: String?,
    val errors: String?,
    val doublePlays: String?,
    val umpires: String?
)
