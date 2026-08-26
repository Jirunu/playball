package com.ssafy.kboscraper.api.dto.responses

data class CollectKboDataResponse(
    val collectedCount: Int,
    val savedCount: Int,
    val modifiedCount: Int
)
