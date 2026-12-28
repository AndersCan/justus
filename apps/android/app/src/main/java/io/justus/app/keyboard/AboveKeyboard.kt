package io.justus.app.keyboard

import android.view.View
import android.view.ViewGroup
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * From Android 15 the keyboard covers the app without making it smaller, so [page] ends where the
 * keyboard starts. The page is not told of the keyboard too, or it would make room for it twice.
 * Before Android 15 the window itself gets smaller, and no keyboard is reported here.
 */
fun keepAboveKeyboard(page: View) {
    ViewCompat.setOnApplyWindowInsetsListener(page) { view, insets ->
        val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
        val room = view.layoutParams as ViewGroup.MarginLayoutParams
        if (room.bottomMargin != keyboard) {
            room.bottomMargin = keyboard
            view.layoutParams = room
        }
        val forPage = WindowInsetsCompat.Builder(insets)
            .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
            .build()
        ViewCompat.onApplyWindowInsets(view, forPage)
    }
}
