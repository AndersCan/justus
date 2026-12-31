package io.justus.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class JoinLinkTest {
    private val page = "https://anderscan.github.io/justus/join/"

    @Test fun justusJoinLinkIsAccepted() = assertTrue(isJustusJoinLink("justus://join?i=abc&o=def"))

    @Test fun justusSchemeIsCaseInsensitive() = assertTrue(isJustusJoinLink("JUSTUS://Join?i=abc"))

    @Test fun pageLinkWithAndWithoutSlashIsAccepted() {
        assertTrue(isJustusJoinLink("https://anderscan.github.io/justus/join/#i=abc"))
        assertTrue(isJustusJoinLink("https://anderscan.github.io/justus/join#i=abc"))
    }

    @Test fun pageLinkSchemeAndHostAreCaseInsensitive() =
        assertTrue(isJustusJoinLink("HTTPS://AndersCan.GitHub.io/justus/join/#k"))

    @Test fun httpIsRefused() = assertFalse(isJustusJoinLink("http://anderscan.github.io/justus/join/#k"))

    @Test fun otherHostIsRefused() = assertFalse(isJustusJoinLink("https://example.com/justus/join/#k"))

    @Test fun hostWithSuffixIsRefused() =
        assertFalse(isJustusJoinLink("https://anderscan.github.io.evil.com/justus/join/#k"))

    @Test fun userInfoTrickIsRefused() =
        assertFalse(isJustusJoinLink("https://anderscan.github.io@evil.com/justus/join/#k"))

    @Test fun portIsRefused() = assertFalse(isJustusJoinLink("https://anderscan.github.io:8443/justus/join/#k"))

    @Test fun prPreviewPathIsRefused() =
        assertFalse(isJustusJoinLink("https://anderscan.github.io/justus/pr/12/join/#k"))

    @Test fun joinedPathIsRefused() = assertFalse(isJustusJoinLink("https://anderscan.github.io/justus/joined#k"))

    @Test fun deeperPathIsRefused() = assertFalse(isJustusJoinLink("https://anderscan.github.io/justus/join/x#k"))

    @Test fun otherJustusHostIsRefused() = assertFalse(isJustusJoinLink("justus://other?i=abc"))

    @Test fun justusHostLookalikeIsRefused() = assertFalse(isJustusJoinLink("justus://joined?i=abc"))

    @Test fun emptyAndNullAreRefused() {
        assertFalse(isJustusJoinLink(null))
        assertFalse(isJustusJoinLink(""))
        assertFalse(isJustusJoinLink("justus:"))
    }

    @Test fun fragmentWithSecretsIsStillAJoinLink() =
        assertTrue(isJustusJoinLink("$page#i=AbC123&o=def&n=Holiday%20trip"))

    @Test fun fragmentDoesNotDecideTheResult() {
        assertFalse(isJustusJoinLink("https://evil.example/#https://anderscan.github.io/justus/join/"))
        assertTrue(isJustusJoinLink("https://anderscan.github.io/justus/join/#justus://other"))
    }
}
