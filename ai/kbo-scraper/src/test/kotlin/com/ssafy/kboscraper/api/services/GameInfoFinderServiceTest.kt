package com.ssafy.kboscraper.api.services

import com.ssafy.kboscraper.api.domain.game.GameInfo
import com.ssafy.kboscraper.api.domain.game.GameStatus
import com.ssafy.kboscraper.api.domain.game.SeriesType
import com.ssafy.kboscraper.api.domain.game.Team
import com.ssafy.kboscraper.api.repositories.GameInfoRepository
import com.ssafy.kboscraper.api.repositories.cache.GameInfoCacheRepository
import io.kotest.core.spec.style.BehaviorSpec
import io.kotest.matchers.shouldBe
import io.kotest.matchers.shouldNotBe
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import java.time.LocalDate
import java.time.LocalTime

class GameInfoFinderServiceTest : BehaviorSpec({
    val collectGameScheduleService = mockk<CollectGameScheduleService>()
    val gameInfoRepository = mockk<GameInfoRepository>()
    val gameInfoCacheRepository = mockk<GameInfoCacheRepository>()
    val gameInfoFinderService = GameInfoFinderService(collectGameScheduleService, gameInfoRepository, gameInfoCacheRepository)

    coEvery { gameInfoCacheRepository.findOrLoadGameInfoByDate(any(), any()) } coAnswers {
        secondArg<suspend () -> List<GameInfo>>().invoke()
    }
    coEvery { gameInfoCacheRepository.findOrLoadGameInfoByKey(any(), any()) } coAnswers {
        secondArg<suspend () -> GameInfo?>().invoke() ?: throw NoSuchElementException()
    }
    coEvery { collectGameScheduleService.collectAndSaveMonthGameInfo(any(), any()) } returns mockk(relaxed = true)

    Given("경기 정보가 저장되어 있을 때") {
        val gameList = listOf(
            GameInfo(
                gameKey = "20250511-LOTTE-KT-1",
                seriesType= SeriesType.REGULAR_SEASON,
                date = LocalDate.of(2025, 5, 11),
                time = LocalTime.of(14, 0),
                awayTeam = Team.LOTTE,
                homeTeam = Team.KT,
                awayScore = 6,
                homeScore = 1,
                relay = "SS-T",
                stadium = "수원",
                gameStatus = GameStatus.FINISHED,
                cancellationReason = null
            ),
            GameInfo(
                gameKey = "20250511-LOTTE-KT-2",
                seriesType= SeriesType.REGULAR_SEASON,
                date = LocalDate.of(2025, 5, 11),
                time = LocalTime.of(17, 0),
                awayTeam = Team.LOTTE,
                homeTeam = Team.KT,
                awayScore = 1,
                homeScore = 1,
                relay = "SS-T,KN-T",
                stadium = "수원",
                gameStatus = GameStatus.FINISHED,
                cancellationReason = null
            )
        )

        When("특정 날짜, 특정 팀의 경기 결과를 조회하면") {
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 11)) } returns gameList
            val result = gameInfoFinderService.findGameInfoByTeamAndDate(LocalDate.of(2025, 5, 11), Team.LOTTE)

            Then("경기 결과가 리스트로 조회된다") {
                result.size shouldBe 2

                result[0].gameKey shouldBe "20250511-LOTTE-KT-1"
                result[0].seriesType shouldBe "정규시즌"
                result[0].date shouldBe LocalDate.of(2025, 5, 11)
                result[0].time shouldBe LocalTime.of(14, 0)
                result[0].homeTeam shouldBe "KT 위즈"
                result[0].awayTeam shouldBe "롯데 자이언츠"
                result[0].homeScore shouldBe 1
                result[0].awayScore shouldBe 6
                result[0].stadium shouldBe "수원"
                result[0].relay shouldBe listOf("SS-T")
                result[0].gameStatus shouldBe "경기 종료"
                result[0].cancellationReason shouldBe null

                result[1].gameKey shouldBe "20250511-LOTTE-KT-2"
                result[1].seriesType shouldBe "정규시즌"
                result[1].date shouldBe LocalDate.of(2025, 5, 11)
                result[1].time shouldBe LocalTime.of(17, 0)
                result[1].homeTeam shouldBe "KT 위즈"
                result[1].awayTeam shouldBe "롯데 자이언츠"
                result[1].homeScore shouldBe 1
                result[1].awayScore shouldBe 1
                result[1].stadium shouldBe "수원"
                result[1].relay shouldBe listOf("SS-T","KN-T")
                result[1].gameStatus shouldBe "경기 종료"
                result[1].cancellationReason shouldBe null
            }
        }

        When("특정 날짜의 전체 경기 결과를 조회하면") {
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 11)) } returns gameList
            val result = gameInfoFinderService.findGameInfoByDate(LocalDate.of(2025, 5, 11))

            Then("팀 구분 없이 해당 날짜의 경기 결과가 리스트로 조회된다") {
                result.size shouldBe 2
                result[0].gameKey shouldBe "20250511-LOTTE-KT-1"
                result[1].gameKey shouldBe "20250511-LOTTE-KT-2"
            }
        }

        When("기준일 직전에 경기 없는 날(월요일 등)이 껴 있는 상태로 최근 결과를 조회하면") {
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 12)) } returns emptyList()
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 11)) } returns gameList
            val result = gameInfoFinderService.findLatestResultBeforeDate(LocalDate.of(2025, 5, 13))

            Then("경기가 있었던 가장 최근 날짜의 결과가 조회된다") {
                result.size shouldBe 2
                result[0].date shouldBe LocalDate.of(2025, 5, 11)
            }
        }

        When("기준일 당일에 경기 없는 날(월요일 등)이 껴 있는 상태로 예정 경기를 조회하면") {
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 10)) } returns emptyList()
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 11)) } returns gameList
            val result = gameInfoFinderService.findUpcomingScheduleFromDate(LocalDate.of(2025, 5, 10))

            Then("경기가 예정된 가장 가까운 날짜의 정보가 조회된다") {
                result.size shouldBe 2
                result[0].date shouldBe LocalDate.of(2025, 5, 11)
            }
        }

        When("gameKey로 경기 결과를 조회하면") {
            every { gameInfoRepository.findByGameKey("20250511-LOTTE-KT-1") } returns gameList[0]
            val result = gameInfoFinderService.findGameInfoByGameKey("20250511-LOTTE-KT-1")

            Then("단건 경기 정보가 조회된다") {
                result shouldNotBe null
                result.gameKey shouldBe "20250511-LOTTE-KT-1"
                result.seriesType shouldBe "정규시즌"
                result.date shouldBe LocalDate.of(2025, 5, 11)
                result.time shouldBe LocalTime.of(14, 0)
                result.homeTeam shouldBe "KT 위즈"
                result.awayTeam shouldBe "롯데 자이언츠"
                result.homeScore shouldBe 1
                result.awayScore shouldBe 6
                result.stadium shouldBe "수원"
                result.relay shouldBe listOf("SS-T")
                result.gameStatus shouldBe "경기 종료"
                result.cancellationReason shouldBe null
            }
        }

        When("기준일 직전 날짜의 경기가 모두 취소되었다면") {
            val cancelledGame = GameInfo(
                gameKey = "20250512-LOTTE-KT-1",
                seriesType = SeriesType.REGULAR_SEASON,
                date = LocalDate.of(2025, 5, 12),
                time = LocalTime.of(14, 0),
                awayTeam = Team.LOTTE,
                homeTeam = Team.KT,
                awayScore = null,
                homeScore = null,
                relay = null,
                stadium = "수원",
                gameStatus = GameStatus.CANCELLED,
                cancellationReason = null
            )
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 12)) } returns listOf(cancelledGame)
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 11)) } returns gameList
            val result = gameInfoFinderService.findLatestResultBeforeDate(LocalDate.of(2025, 5, 13))

            Then("취소된 날은 건너뛰고 그 이전에 경기가 있었던 날짜의 결과가 조회된다") {
                result.size shouldBe 2
                result[0].date shouldBe LocalDate.of(2025, 5, 11)
            }
        }

        When("기준일 이후 날짜의 경기가 모두 취소되었다면") {
            val cancelledGame = GameInfo(
                gameKey = "20250512-LOTTE-KT-1",
                seriesType = SeriesType.REGULAR_SEASON,
                date = LocalDate.of(2025, 5, 12),
                time = LocalTime.of(14, 0),
                awayTeam = Team.LOTTE,
                homeTeam = Team.KT,
                awayScore = null,
                homeScore = null,
                relay = null,
                stadium = "수원",
                gameStatus = GameStatus.CANCELLED,
                cancellationReason = null
            )
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 12)) } returns listOf(cancelledGame)
            every { gameInfoRepository.findByDate(LocalDate.of(2025, 5, 13)) } returns gameList
            val result = gameInfoFinderService.findUpcomingScheduleFromDate(LocalDate.of(2025, 5, 12))

            Then("취소된 날은 건너뛰고 그 이후에 경기가 예정된 날짜의 정보가 조회된다") {
                result.size shouldBe 2
                result[0].date shouldBe LocalDate.of(2025, 5, 11)
            }
        }
    }

    Given("탐색 범위 내에 경기가 있는 날짜가 전혀 없을 때") {
        every { gameInfoRepository.findByDate(any()) } returns emptyList()

        When("최근 결과를 조회하면") {
            val result = gameInfoFinderService.findLatestResultBeforeDate(LocalDate.of(2025, 5, 13))

            Then("빈 리스트가 반환된다") {
                result shouldBe emptyList()
            }
        }

        When("예정 경기를 조회하면") {
            val result = gameInfoFinderService.findUpcomingScheduleFromDate(LocalDate.of(2025, 5, 13))

            Then("빈 리스트가 반환된다") {
                result shouldBe emptyList()
            }
        }
    }
})
