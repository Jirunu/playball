package com.ssafy.kboscraper.api.controllers

import com.ssafy.kboscraper.api.domain.game.Team
import com.ssafy.kboscraper.api.dto.requests.CollectKboDataRequest
import com.ssafy.kboscraper.api.dto.responses.BoxScoreResponse
import com.ssafy.kboscraper.api.dto.responses.CollectKboDataResponse
import com.ssafy.kboscraper.api.dto.responses.FindGameInfoResponse
import com.ssafy.kboscraper.api.services.BoxScoreFinderService
import com.ssafy.kboscraper.api.services.CollectGameScheduleService
import com.ssafy.kboscraper.api.services.GameInfoFinderService
import org.springframework.web.bind.annotation.*
import java.time.LocalDate

@RestController
@RequestMapping("/api/game-schedule")
class GameScheduleController(
    private val collectGameScheduleService: CollectGameScheduleService,
    private val gameInfoFinderService: GameInfoFinderService,
    private val boxScoreFinderService: BoxScoreFinderService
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
}