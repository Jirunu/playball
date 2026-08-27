package com.ssafy.kboscraper.api.scrapers

import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import com.fasterxml.jackson.annotation.JsonProperty
import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import com.microsoft.playwright.Browser
import com.ssafy.kboscraper.api.dto.responses.BoxScoreResponse
import java.time.LocalDate
import java.time.format.DateTimeFormatter

private val objectMapper = jacksonObjectMapper()

@JsonIgnoreProperties(ignoreUnknown = true)
private data class KboTableCell(@JsonProperty("Text") val text: String? = null)

@JsonIgnoreProperties(ignoreUnknown = true)
private data class KboTableRow(@JsonProperty("row") val cells: List<KboTableCell> = emptyList())

@JsonIgnoreProperties(ignoreUnknown = true)
private data class KboTable(@JsonProperty("rows") val rows: List<KboTableRow> = emptyList())

/**
 * KBO 경기 상세(리뷰) 페이지를 렌더링하면서 박스스코어 API 응답(GetScoreBoardScroll,
 * GetBoxScoreScroll)을 네트워크 레벨에서 가로채 파싱한다.
 *
 * 두 API 모두 `/ws/` 경로의 SOAP(ASMX) 엔드포인트라, curl 등 단순 HTTP 요청으로 직접
 * 호출하면 401로 막힌다(ASP.NET 봇 감지로 추정). 실제 브라우저로 페이지를 렌더링하며
 * 그 안에서 페이지 자체 스크립트가 호출하는 요청을 가로채는 방식으로만 접근 가능하다.
 *
 * @param gameCenterBaseUrl `Schedule/GameCenter/Main.aspx` URL
 * @param gameDate 경기 날짜
 * @param kboGameId KBO 사이트 자체 gameId (예: "20260801HHKT0")
 * @param gameKey kbo-scraper 내부 게임키 (응답에 그대로 포함시켜 반환)
 * @param awayTeamName 원정팀 전체 이름 (응답에 그대로 포함시켜 반환)
 * @param homeTeamName 홈팀 전체 이름 (응답에 그대로 포함시켜 반환)
 * @param awayScore 원정팀 최종 스코어 (응답에 그대로 포함시켜 반환)
 * @param homeScore 홈팀 최종 스코어 (응답에 그대로 포함시켜 반환)
 */
internal fun Browser.scrapeBoxScore(
    gameCenterBaseUrl: String,
    gameDate: LocalDate,
    kboGameId: String,
    gameKey: String,
    awayTeamName: String,
    homeTeamName: String,
    awayScore: Int?,
    homeScore: Int?
): BoxScoreResponse = newPage().use { page ->
    var scoreBoardJson: String? = null
    var boxScoreJson: String? = null

    page.onResponse { response ->
        when {
            response.url().contains("GetScoreBoardScroll") -> scoreBoardJson = response.text()
            response.url().contains("GetBoxScoreScroll") -> boxScoreJson = response.text()
        }
    }

    val dateParam = gameDate.format(DateTimeFormatter.BASIC_ISO_DATE)
    page.navigate("$gameCenterBaseUrl?gameDate=$dateParam&gameId=$kboGameId&section=REVIEW")

    val scoreBoard = scoreBoardJson?.let { objectMapper.readTree(it) }
    val etc = boxScoreJson?.let { parseEtcTable(it) } ?: emptyMap()

    BoxScoreResponse(
        gameKey = gameKey,
        awayTeam = awayTeamName,
        homeTeam = homeTeamName,
        awayScore = awayScore,
        homeScore = homeScore,
        stadium = scoreBoard?.get("S_NM")?.asText(),
        crowd = scoreBoard?.get("CROWD_CN")?.asText(),
        gameTime = buildGameTime(scoreBoard),
        gameWinningHit = etc["결승타"],
        homeRuns = etc["홈런"],
        triples = etc["3루타"],
        doubles = etc["2루타"],
        errors = etc["실책"],
        doublePlays = etc["병살타"],
        umpires = etc["심판"]
    )
}

private fun buildGameTime(scoreBoard: JsonNode?): String? {
    val start = scoreBoard?.get("START_TM")?.asText()?.takeIf { it.isNotBlank() } ?: return null
    val end = scoreBoard.get("END_TM")?.asText()?.takeIf { it.isNotBlank() } ?: return null
    val duration = scoreBoard.get("USE_TM")?.asText()?.takeIf { it.isNotBlank() }
    return "$start~$end" + (duration?.let { " ($it)" } ?: "")
}

private fun parseEtcTable(boxScoreJson: String): Map<String, String> {
    val tableEtcRaw = objectMapper.readTree(boxScoreJson).get("tableEtc")?.asText() ?: return emptyMap()
    val table = objectMapper.readValue<KboTable>(tableEtcRaw)
    return table.rows.mapNotNull { row ->
        val label = row.cells.getOrNull(0)?.text?.trim()
        val value = row.cells.getOrNull(1)?.text?.trim()
        if (label.isNullOrEmpty() || value.isNullOrEmpty()) null else label to value
    }.toMap()
}
