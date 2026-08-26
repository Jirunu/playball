package com.ssafy.kboscraper.api.services.persistence

import com.ssafy.kboscraper.api.domain.game.GameInfo
import com.ssafy.kboscraper.api.dto.responses.CollectKboDataResponse
import com.ssafy.kboscraper.api.repositories.GameInfoRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

@Service
class GameInfoWriter(
    private val gameInfoRepository: GameInfoRepository
) {
    @Transactional
    fun saveOrUpdateGameInfo(gameInfoList: List<GameInfo>): CollectKboDataResponse {
        val existingGamesMap = gameInfoRepository.findByGameKeyIn(gameInfoList.map { it.gameKey })
            .associateBy { it.gameKey }

        val (newGameList, gameListToUpdate) = gameInfoList.partition { existingGamesMap[it.gameKey] == null }
        gameInfoRepository.saveAll(newGameList)

        var modifiedCount = 0
        for (gameInfo in gameListToUpdate) {
            existingGamesMap[gameInfo.gameKey]?.run {
                if (update(gameInfo)) modifiedCount++
            }
        }

        return CollectKboDataResponse(gameInfoList.size, newGameList.size, modifiedCount)
    }
}