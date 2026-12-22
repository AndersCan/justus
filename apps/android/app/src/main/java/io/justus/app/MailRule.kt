package io.justus.app

/// A main-frame mailto: link the person tapped goes to the mail app; anything else is left alone.
internal fun opensMailApp(scheme: String?, isMainFrame: Boolean, hasGesture: Boolean): Boolean =
    isMainFrame && hasGesture && scheme.equals("mailto", ignoreCase = true)
