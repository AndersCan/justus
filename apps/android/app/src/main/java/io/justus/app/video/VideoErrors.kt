package io.justus.app.video

/** Every error the video host answers with. `code` is the wire string in the encoder contract. */
enum class VideoError(val code: String) {
    UNREADABLE("unreadable"),
    NOT_DOWNLOADED("not-downloaded"),
    NO_ACCESS("no-access"),
    TOO_LONG("too-long"),
    COPY_PROTECTED("copy-protected"),
    UNSUPPORTED_SOURCE("unsupported-source"),
    CANNOT_ENCODE("cannot-encode"),
    CANNOT_CONVERT_HDR("cannot-convert-hdr"),
    SOUND_WOULD_BE_LOST("sound-would-be-lost"),
    NO_SPACE("no-space"),
    INTERRUPTED("interrupted"),
    CANCELLED("cancelled"),
    BUSY("busy"),
    FAILED("failed"),
}

/**
 * A job or file step that failed with a contract error. [detail] is for the log
 * only: it never holds a file name or a location.
 */
class VideoFailure(
    val error: VideoError,
    val detail: String? = null,
    cause: Throwable? = null,
) : Exception(error.code, cause)
