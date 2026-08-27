package com.ssafy.kboscraper.api.domain.game

enum class Team(
    val teamName: String,
    val teamFullName: String,
    /** KBO 사이트가 gameId 등에 쓰는 구단 코드(레거시 구단명 기반이라 현재 팀명과 다를 수 있음) */
    val kboCode: String
) {
    DOOSAN("두산", "두산 베어스", "OB"),
    SAMSUNG("삼성", "삼성 라이온즈", "SS"),
    LOTTE("롯데", "롯데 자이언츠", "LT"),
    HANWHA("한화", "한화 이글스", "HH"),
    LG("LG", "LG 트윈스", "LG"),
    KIA("KIA", "KIA 타이거즈", "HT"),
    HEROES("키움", "키움 히어로즈", "WO"),
    NC("NC", "NC 다이노스", "NC"),
    KT("KT", "KT 위즈", "KT"),
    SSG("SSG", "SSG 랜더스", "SK"),
    UNKNOWN("알수없음", "알수없음", "");

    companion object {
        fun findByTeamName(teamName: String) = entries.find { it.teamName == teamName } ?: UNKNOWN
    }
}