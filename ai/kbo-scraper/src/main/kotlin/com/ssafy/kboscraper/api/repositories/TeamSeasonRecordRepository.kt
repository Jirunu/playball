package com.ssafy.kboscraper.api.repositories

import com.ssafy.kboscraper.api.domain.game.TeamSeasonRecord
import org.springframework.data.jpa.repository.JpaRepository

interface TeamSeasonRecordRepository : JpaRepository<TeamSeasonRecord, Long> {
    fun findBySeason(season: Int): List<TeamSeasonRecord>
}