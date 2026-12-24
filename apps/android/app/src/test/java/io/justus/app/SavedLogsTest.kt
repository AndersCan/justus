package io.justus.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class SavedLogsTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun cache(): File {
        File(tmp.root, "saved-logs").mkdirs()
        File(tmp.root, "saved-logs/justus-logs-2026-12-24.txt").writeText("a line")
        File(tmp.root, "justus-logs-1.txt").writeText("secret")
        return tmp.root
    }

    @Test fun `finds the file the worklet saved`() {
        assertEquals("a line", savedLogs(cache(), "justus-logs-2026-12-24.txt")?.readText())
    }

    @Test fun `gives no other file`() {
        val names = listOf(
            "../justus-logs-1.txt", "justus-logs-1.txt", "justus-logs-2026-12-24.txt/..", "handoff.json", "",
            "justus-logs-2026-12-24.txt\n",
        )
        for (name in names) assertNull(name, savedLogs(cache(), name))
    }
}
