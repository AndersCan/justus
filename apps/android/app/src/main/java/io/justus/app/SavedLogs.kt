package io.justus.app

import java.io.File

private val savedLogsName = Regex("justus-logs-[0-9-]+\\.txt")

/** The text file with the logs that the page asked for, or null when the name is not one the worklet
 * gives or the file is not there. Mirrors `SAVED_LOGS_DIR` in apps/backend/src/log-collector.ts. */
fun savedLogs(cache: File, name: String): File? {
    if (!savedLogsName.matches(name)) return null
    return File(File(cache, "saved-logs"), name).takeIf { it.isFile }
}
