package io.justus.app

/** Dark clock and battery, for the light page. The lock screen is dark when the phone is in dark mode. */
internal fun statusIconsAreDark(lockShown: Boolean, phoneIsDark: Boolean): Boolean = !(lockShown && phoneIsDark)
