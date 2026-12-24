package kr.chilpari.board.experiment

/**
 * 실험 조건 다섯 가지(spec-poc2 4-2). [number]는 신호 기록의 `condition_set` 번호와 같다.
 * [steps]는 실험하는 사람에게 한 줄씩 보여 주는 안내이고, 사람만 아는 칸의 이름은 [ResultTable]이 정한다.
 */
enum class Condition(val number: Int, val title: String, val steps: List<String>) {
    APP_SCREEN(
        1, "칠팔이 화면",
        listOf(
            "칠팔이 앱 화면을 앞에 둔다.",
            "교사용 웹에서 가명 학생에게 호출을 3번 보낸다(소리와 화면을 확인한 다음 다음 호출).",
            "소리가 들렸는지, 호출이 보였는지, 교사 화면 칩이 무엇인지 적는다.",
        ),
    ),
    OTHER_APP(
        2, "다른 앱 사용 중",
        listOf(
            "다른 앱을 앞에 띄운다. 오버레이 권한이 있는 경우와 없는 경우를 각각 실험한다.",
            "교사용 웹에서 가명 학생에게 호출을 3번 보낸다.",
            "화면 위에 호출이 떴는지, 소리가 들렸는지 적는다.",
        ),
    ),
    HDMI_INPUT(
        3, "HDMI 입력",
        listOf(
            "보드 입력을 노트북 HDMI로 바꾼다.",
            "교사용 웹에서 가명 학생에게 호출을 3번 보낸다.",
            "소리가 나는지, 화면은 보이지 않는지 적는다. 끝나면 입력을 되돌린다.",
        ),
    ),
    AFTER_REBOOT(
        4, "재부팅 직후",
        listOf(
            "이 조건을 시작한 뒤 보드를 껐다 켠다. 앱은 열지 않는다.",
            "부팅이 끝나면 교사용 웹에서 가명 학생에게 호출을 3번 보낸다.",
            "호출이 뜨는지, 소리가 나는지 적는다.",
        ),
    ),
    NETWORK_RECOVERY(
        5, "네트워크 복구 후",
        listOf(
            "와이파이를 끊고 교사용 웹에서 가명 학생에게 호출을 보낸다.",
            "와이파이를 다시 켠다. 끊긴 동안 보낸 호출이 복구 뒤 뜨는지 본다(만료 시간이 지난 호출은 뜨지 않아야 한다).",
            "소리와 화면, 교사 화면 칩을 적는다.",
        ),
    ),
    ;

    companion object {
        fun of(number: Int): Condition? = entries.firstOrNull { it.number == number }
    }
}
