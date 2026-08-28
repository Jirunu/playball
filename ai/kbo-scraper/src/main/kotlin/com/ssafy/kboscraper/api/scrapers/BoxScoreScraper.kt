package com.ssafy.kboscraper.api.scrapers

import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import com.fasterxml.jackson.annotation.JsonProperty
import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import com.microsoft.playwright.Browser
import com.ssafy.kboscraper.api.dto.responses.BoxScoreEvent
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

private val PLAYER_NAME_RE = Regex("^[가-힣]+")
private val INNING_RE = Regex("(\\d+)회")
private val ENTRY_SPLIT_RE = Regex("(?<=\\))\\s+")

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

    // arrHitter[0]/arrHitter[1] 는 각각 원정/홈 팀의 타순표(GetBoxScoreScroll 응답의 별도 필드,
    // 지금까지 안 쓰던 것). tableEtc(결승타·홈런 등)의 원본 텍스트는 KBO 쪽에서 양 팀 선수를
    // 구분 없이 한 줄로 섞어 주는데, 이 로스터와 선수 이름을 대조하면 팀을 역산할 수 있다.
    // 순서(원정 먼저, 홈 나중)는 이 응답의 다른 필드(HOME_NM/AWAY_NM 등)와 동일한 관례이고,
    // 실제 선수 소속으로도 교차 검증됨(예: 20260827-DOOSAN-KT-1에서 index0에 두산 소속
    // 양의지가 들어있음).
    val awayRoster = boxScoreJson?.let { extractRosterNames(it, 0) } ?: emptySet()
    val homeRoster = boxScoreJson?.let { extractRosterNames(it, 1) } ?: emptySet()

    fun events(raw: String?) = splitEvents(raw, awayTeamName, homeTeamName, awayRoster, homeRoster)

    BoxScoreResponse(
        gameKey = gameKey,
        awayTeam = awayTeamName,
        homeTeam = homeTeamName,
        awayScore = awayScore,
        homeScore = homeScore,
        stadium = scoreBoard?.get("S_NM")?.asText(),
        gameWinningHit = events(etc["결승타"]),
        homeRuns = events(etc["홈런"]),
        triples = events(etc["3루타"]),
        doubles = events(etc["2루타"]),
        errors = events(etc["실책"]),
        doublePlays = events(etc["병살타"])
    )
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

// arrHitter[index].table1 은 타순표 하나를 [타순, 포지션, 선수명] 3칸 반복으로 담고 있다.
private fun extractRosterNames(boxScoreJson: String, index: Int): Set<String> {
    val table1Raw = (objectMapper.readTree(boxScoreJson).get("arrHitter") as? JsonNode)
        ?.get(index)?.get("table1")?.asText() ?: return emptySet()
    val table = objectMapper.readValue<KboTable>(table1Raw)
    val cells = table.rows.flatMap { row -> row.cells.mapNotNull { it.text?.trim() } }
    return cells.chunked(3).mapNotNull { it.getOrNull(2) }.filter { it.isNotEmpty() }.toSet()
}

// "허인서15호(4회2점 배제성) 노시환22호(4회1점 배제성)" 같은 한 줄을 선수별로 쪼개서
// 로스터와 대조해 팀·이닝을 붙인다. 로스터에 없는 이름(파싱 누락 등)이면 팀은 "확인불가"로
// 남기고 원정/홈 구분 없이 이닝 숫자만 붙인다 — 잘못 단정하는 것보다 모른다고 하는 게 낫다.
private fun splitEvents(
    raw: String?,
    awayTeam: String,
    homeTeam: String,
    awayRoster: Set<String>,
    homeRoster: Set<String>
): List<BoxScoreEvent> {
    if (raw.isNullOrBlank()) return emptyList()
    return raw.split(ENTRY_SPLIT_RE).mapNotNull { entry ->
        val text = entry.trim()
        if (text.isEmpty()) return@mapNotNull null

        val name = PLAYER_NAME_RE.find(text)?.value
        val inning = INNING_RE.find(text)?.groupValues?.getOrNull(1)
        val team = when {
            name != null && awayRoster.contains(name) -> awayTeam
            name != null && homeRoster.contains(name) -> homeTeam
            else -> "확인불가"
        }
        val halfInning = when {
            inning == null -> null
            team == awayTeam -> "${inning}회초"
            team == homeTeam -> "${inning}회말"
            else -> "${inning}회"
        }
        BoxScoreEvent(team = team, halfInning = halfInning, text = text)
    }
}
