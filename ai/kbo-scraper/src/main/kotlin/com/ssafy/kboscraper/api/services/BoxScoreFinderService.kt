package com.ssafy.kboscraper.api.services

import com.ssafy.kboscraper.api.domain.game.GameStatus
import com.ssafy.kboscraper.api.dto.responses.BoxScoreResponse
import com.ssafy.kboscraper.api.properties.PlayingGameProperties
import com.ssafy.kboscraper.api.repositories.GameInfoRepository
import com.ssafy.kboscraper.api.scrapers.launchChromium
import com.ssafy.kboscraper.api.scrapers.scrapeBoxScore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.springframework.stereotype.Service
import java.time.format.DateTimeFormatter

@Service
class BoxScoreFinderService(
    private val gameInfoRepository: GameInfoRepository,
    private val playingGameProperties: PlayingGameProperties
) {
    /**
     * 종료된 경기에 한해 KBO 박스스코어(결승타·홈런·2루타 등)를 실시간으로 조회한다.
     * DB에 저장하지 않고 매 요청마다 새로 스크래핑한다.
     */
    suspend fun findBoxScore(gameKey: String): BoxScoreResponse {
        val gameInfo = withContext(Dispatchers.IO) { gameInfoRepository.findByGameKey(gameKey) }
            ?: throw NoSuchElementException("존재하지 않는 경기입니다: $gameKey")

        require(gameInfo.gameStatus == GameStatus.FINISHED) {
            "종료된 경기만 박스스코어를 조회할 수 있습니다: $gameKey"
        }

        val gameNumberInDay = gameKey.substringAfterLast("-").toIntOrNull()
            ?: throw IllegalArgumentException("게임키 형식이 올바르지 않습니다: $gameKey")

        val kboGameId = gameInfo.date.format(DateTimeFormatter.BASIC_ISO_DATE) +
            gameInfo.awayTeam.kboCode + gameInfo.homeTeam.kboCode + (gameNumberInDay - 1)

        return withContext(Dispatchers.IO) {
            launchChromium {
                scrapeBoxScore(
                    playingGameProperties.url,
                    gameInfo.date,
                    kboGameId,
                    gameKey,
                    gameInfo.awayTeam.teamFullName,
                    gameInfo.homeTeam.teamFullName,
                    gameInfo.awayScore,
                    gameInfo.homeScore
                )
            }
        }
    }
}
