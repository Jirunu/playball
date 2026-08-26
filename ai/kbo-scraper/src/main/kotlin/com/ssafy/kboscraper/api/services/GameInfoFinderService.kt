package com.ssafy.kboscraper.api.services

import com.ssafy.kboscraper.api.domain.game.GameInfo
import com.ssafy.kboscraper.api.domain.game.GameStatus
import com.ssafy.kboscraper.api.domain.game.Team
import com.ssafy.kboscraper.api.dto.responses.FindGameInfoResponse
import com.ssafy.kboscraper.api.repositories.GameInfoRepository
import com.ssafy.kboscraper.api.repositories.cache.GameInfoCacheRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.springframework.stereotype.Service
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException

@Service
class GameInfoFinderService(
    private val collectGameScheduleService: CollectGameScheduleService,
    private val gameInfoRepository: GameInfoRepository,
    private val gameInfoCacheRepository: GameInfoCacheRepository
) {
    suspend fun findGameInfoByTeamAndDate(date: LocalDate, team: Team): List<FindGameInfoResponse> {
        return loadGameInfoByDate(date)
            .filter { it.isMyTeam(team) }
            .map(FindGameInfoResponse::from)
    }

    suspend fun findGameInfoByDate(date: LocalDate): List<FindGameInfoResponse> {
        return loadGameInfoByDate(date).map(FindGameInfoResponse::from)
    }

    /**
     * [date] 이전 날짜들 중 경기가 있었던 가장 최근 날짜의 경기 결과를 조회합니다.
     * KBO는 월요일에 경기가 없는 등 경기 없는 날이 존재하므로, 경기가 있는 날을 찾을 때까지
     * 하루씩 거슬러 올라갑니다.
     */
    suspend fun findLatestResultBeforeDate(date: LocalDate): List<FindGameInfoResponse> {
        return findNearestGameInfo(date.minusDays(1)) { it.minusDays(1) }
    }

    /**
     * [date] 이후 날짜들 중(당일 포함) 경기가 예정된 가장 가까운 날짜의 경기 정보를 조회합니다.
     * 당일에 경기가 없으면(예: 월요일) 경기가 있는 날을 찾을 때까지 하루씩 앞으로 넘어갑니다.
     */
    suspend fun findUpcomingScheduleFromDate(date: LocalDate): List<FindGameInfoResponse> {
        return findNearestGameInfo(date) { it.plusDays(1) }
    }

    private suspend fun findNearestGameInfo(startDate: LocalDate, step: (LocalDate) -> LocalDate): List<FindGameInfoResponse> {
        var searchDate = startDate
        repeat(MAX_SEARCH_DAYS) {
            val games = loadGameInfoByDate(searchDate)
            if (games.any { it.gameStatus != GameStatus.CANCELLED }) {
                return games.map(FindGameInfoResponse::from)
            }
            searchDate = step(searchDate)
        }
        return emptyList()
    }

    private suspend fun loadGameInfoByDate(date: LocalDate): List<GameInfo> {
        return gameInfoCacheRepository.findOrLoadGameInfoByDate(date) {
            val gameInfos = withContext(Dispatchers.IO) { gameInfoRepository.findByDate(date) }

            if (gameInfos.isNotEmpty() && gameInfos.all { !it.isExpired() }) {
                return@findOrLoadGameInfoByDate gameInfos
            }

            collectGameScheduleService.collectAndSaveMonthGameInfo(date.year, date.monthValue)
            withContext(Dispatchers.IO) { gameInfoRepository.findByDate(date) }
        }
    }

    suspend fun findGameInfoByGameKey(gameKey: String): FindGameInfoResponse {
        return gameInfoCacheRepository.findOrLoadGameInfoByKey(gameKey) {
            val gameInfo = withContext(Dispatchers.IO) { gameInfoRepository.findByGameKey(gameKey) }

            if (gameInfo != null && !gameInfo.isExpired()) {
                return@findOrLoadGameInfoByKey gameInfo
            }

            val datePart = gameKey.split("-").first()
            val date = try {
                LocalDate.parse(datePart, DateTimeFormatter.BASIC_ISO_DATE)
            } catch (_: DateTimeParseException) {
                throw IllegalArgumentException("게임키 형식이 올바르지 않습니다.")
            }

            collectGameScheduleService.collectAndSaveMonthGameInfo(date.year, date.monthValue)
            withContext(Dispatchers.IO) { gameInfoRepository.findByGameKey(gameKey) }
        }.let(FindGameInfoResponse::from)
    }

    companion object {
        private const val MAX_SEARCH_DAYS = 14
    }
}