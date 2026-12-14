package kr.chilpari.board.logic

/** 계약 픽스처(src/test/resources/contract 폴더의 JSON) 읽기. 파일이 없거나 사례가 비면 시험이 실패한다. */
object ContractFixtures {
    @Suppress("UNCHECKED_CAST")
    fun load(name: String): Map<String, Any?> {
        val stream = checkNotNull(ContractFixtures::class.java.classLoader.getResourceAsStream("contract/$name.json")) {
            "픽스처 파일이 없습니다: $name"
        }
        return MiniJson.parse(stream.use { it.readBytes().toString(Charsets.UTF_8) }) as Map<String, Any?>
    }

    @Suppress("UNCHECKED_CAST")
    fun cases(fixture: Map<String, Any?>, key: String): List<Map<String, Any?>> {
        val list = fixture[key] as List<Map<String, Any?>>
        check(list.isNotEmpty()) { "사례가 없습니다: $key" }
        return list
    }

    @Suppress("UNCHECKED_CAST")
    fun map(v: Any?): Map<String, Any?> = v as Map<String, Any?>

    @Suppress("UNCHECKED_CAST")
    fun list(v: Any?): List<Any?> = v as List<Any?>
}
