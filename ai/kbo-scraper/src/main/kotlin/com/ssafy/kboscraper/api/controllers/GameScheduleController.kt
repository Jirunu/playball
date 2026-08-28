package com.ssafy.kboscraper.api.controllers

import com.ssafy.kboscraper.api.domain.game.Team
import com.ssafy.kboscraper.api.dto.requests.CollectKboDataRequest
import com.ssafy.kboscraper.api.dto.responses.BoxScoreResponse
import com.ssafy.kboscraper.api.dto.responses.CollectKboDataResponse
import com.ssafy.kboscraper.api.dto.responses.FindGameInfoResponse
import com.ssafy.kboscraper.api.dto.responses.RecapResponse
import com.ssafy.kboscraper.api.services.BoxScoreFinderService
import com.ssafy.kboscraper.api.services.CollectGameScheduleService
import com.ssafy.kboscraper.api.services.GameInfoFinderService
import com.ssafy.kboscraper.api.services.RecapService
import org.springframework.web.bind.annotation.*
import java.time.LocalDate

@RestController
@RequestMapping("/api/game-schedule")
class GameScheduleController(
    private val collectGameScheduleService: CollectGameScheduleService,
    private val gameInfoFinderService: GameInfoFinderService,
    private val boxScoreFinderService: BoxScoreFinderService,
    private val recapService: RecapService
) {
    @PostMapping("/collect")
    suspend fun collectGameScheduleData(@RequestBody request: CollectKboDataRequest): CollectKboDataResponse {
        return collectGameScheduleService.collectAndSaveSeasonGameInfo(request.season)
    }

    @GetMapping("/date/{date}")
    suspend fun findGameInfoByDate(@PathVariable date: LocalDate): List<FindGameInfoResponse> {
        return gameInfoFinderService.findGameInfoByDate(date)
    }

    @GetMapping("/latest-result/{date}")
    suspend fun findLatestResult(@PathVariable date: LocalDate): List<FindGameInfoResponse> {
        return gameInfoFinderService.findLatestResultBeforeDate(date)
    }

    @GetMapping("/upcoming/{date}")
    suspend fun findUpcomingSchedule(@PathVariable date: LocalDate): List<FindGameInfoResponse> {
        return gameInfoFinderService.findUpcomingScheduleFromDate(date)
    }

    @GetMapping("/{team}/{date}")
    suspend fun findGameInfo(@PathVariable team: Team, @PathVariable date: LocalDate): List<FindGameInfoResponse> {
        return gameInfoFinderService.findGameInfoByTeamAndDate(date, team)
    }

    @GetMapping("/{gameKey}")
    suspend fun findSpecificGameInfo(@PathVariable gameKey: String): FindGameInfoResponse? {
        return gameInfoFinderService.findGameInfoByGameKey(gameKey)
    }

    @GetMapping("/{gameKey}/boxscore")
    suspend fun findBoxScore(@PathVariable gameKey: String): BoxScoreResponse {
        return boxScoreFinderService.findBoxScore(gameKey)
    }

    // 클라이언트가 이미 받아둔 박스스코어를 그대로 넘겨받는다 — gameKey로 다시 조회하면
    // Playwright 스크래핑이 중복(수십 초 재대기)되므로 피한다.
    @PostMapping("/recap")
    suspend fun createRecap(@RequestBody box: BoxScoreResponse): RecapResponse {
        return RecapResponse(recapService.generateRecap(box))
    }
}