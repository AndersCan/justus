package io.justus.app.video

import org.json.JSONObject

/**
 * A shrink job. For remux only [remux] is read; the numbers are zero and ignored.
 */
data class ShrinkRequest(
    val remux: Boolean,
    val width: Int,
    val height: Int,
    val videoBitrate: Int,
    val audioBitrate: Int,
    val maxFps: Int,
    val keyframeSeconds: Float,
) {
    companion object {
        /** Null when the mode is unknown or an encode value is out of range. */
        fun from(args: JSONObject): ShrinkRequest? = when (args.optString("mode")) {
            "remux" -> ShrinkRequest(true, 0, 0, 0, 0, 0, 0f)
            "encode" -> ShrinkRequest(
                remux = false,
                width = args.optInt("width"),
                height = args.optInt("height"),
                videoBitrate = args.optInt("videoBitrate"),
                audioBitrate = args.optInt("audioBitrate"),
                maxFps = args.optInt("maxFps"),
                keyframeSeconds = args.optDouble("keyframeSeconds").toFloat(),
            ).takeIf { it.isValidEncode() }
            else -> null
        }

        private fun ShrinkRequest.isValidEncode(): Boolean =
            width in 2..4096 && width % 2 == 0 &&
                height in 2..4096 && height % 2 == 0 &&
                videoBitrate > 0 && audioBitrate > 0 && maxFps > 0 &&
                keyframeSeconds > 0f
    }
}

data class ShrinkResult(
    val path: String,
    val posterPath: String,
    val bytes: Long,
    val encoder: String,
    val elapsedMs: Long,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("path", path)
        .put("posterPath", posterPath)
        .put("bytes", bytes)
        .put("encoder", encoder)
        .put("elapsedMs", elapsedMs)
}

sealed interface ShrinkOutcome {
    data class Done(val result: ShrinkResult) : ShrinkOutcome
    data class Failed(
        val error: VideoError,
        val detail: String?,
        /** The system may have caused this by taking the codecs or the screen away. */
        val systemMayHaveStopped: Boolean = false,
    ) : ShrinkOutcome
}
