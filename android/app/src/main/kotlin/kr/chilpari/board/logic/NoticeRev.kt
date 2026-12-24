package kr.chilpari.board.logic

/**
 * 폴링 응답의 공지 번호(`noticeRev`) 검사. 원본: core/notice.js의 validNoticeRev.
 * 번호는 공지가 바뀔 때마다 달라지는 짧은 글자다. 공지 글자가 아니며, 이 앱은 공지 글자를 폴링 경로로 받지 않는다.
 */
object NoticeRev {
    private val SHAPE = Regex("[0-9A-Za-z]{1,32}")

    /** 영숫자 1~32자인 글자만 번호로 받는다. 없음·다른 형·모양이 틀린 값은 null(무시). */
    fun parse(value: Any?): String? = (value as? String)?.takeIf { SHAPE.matches(it) }
}
