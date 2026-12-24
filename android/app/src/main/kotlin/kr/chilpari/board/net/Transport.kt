package kr.chilpari.board.net

/** 서버와 말하는 길. 한 번 시도하고 결과를 돌려준다(재시도는 BoardClient가 한다). 폴러 시험에서는 가짜로 바꾼다. */
interface Transport {
    fun poll(grade: Int, classNo: Int, cursor: Long): ApiResult

    fun report(callId: String, stage: String, displayState: String): ApiResult
}

/** 로그를 남기는 곳. 토큰·주소·본문·호출 내용은 넘기지 않는다(오류 코드와 호출 ID 앞 8자만). */
fun interface BoardLog {
    fun log(message: String)
}

/** 재시도 사이에 기다리는 방법. 시험에서는 기다리지 않고 기록만 한다. */
fun interface Sleeper {
    @Throws(InterruptedException::class)
    fun sleep(millis: Long)
}
