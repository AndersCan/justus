package io.justus.app

/**
 * True for a link that opens the join sheet: `justus://join` or the page
 * `https://anderscan.github.io/justus/join/`, with anything after `?` or `#`.
 * Never log the link: it holds a secret.
 */
internal fun isJustusJoinLink(address: String?): Boolean {
    if (address == null) return false
    val schemeEnd = address.indexOf("://")
    if (schemeEnd < 0) return false
    val scheme = address.substring(0, schemeEnd)
    val rest = address.substring(schemeEnd + 3)
    val authorityEnd = rest.indexOfFirst { it == '/' || it == '?' || it == '#' }
        .let { if (it < 0) rest.length else it }
    val authority = rest.substring(0, authorityEnd)
    val afterAuthority = rest.substring(authorityEnd)
    val path = afterAuthority.takeWhile { it != '?' && it != '#' }
    return when {
        scheme.equals("justus", ignoreCase = true) -> authority.equals("join", ignoreCase = true)
        scheme.equals("https", ignoreCase = true) ->
            authority.equals("anderscan.github.io", ignoreCase = true) &&
                (path == "/justus/join" || path == "/justus/join/")
        else -> false
    }
}
