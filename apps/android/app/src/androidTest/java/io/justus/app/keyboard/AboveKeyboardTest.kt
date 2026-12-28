package io.justus.app.keyboard

import android.content.Context
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.widget.FrameLayout
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AboveKeyboardTest {
    /** Keeps what a web view would be told. */
    private class Page(context: Context) : View(context) {
        var told: WindowInsetsCompat? = null
        var timesTold = 0

        override fun onApplyWindowInsets(insets: WindowInsets): WindowInsets {
            told = WindowInsetsCompat.toWindowInsetsCompat(insets)
            timesTold++
            return insets
        }

        val bottomMargin get() = (layoutParams as FrameLayout.LayoutParams).bottomMargin
    }

    private val page = Page(InstrumentationRegistry.getInstrumentation().targetContext).apply {
        layoutParams = FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)
        keepAboveKeyboard(this)
    }

    private fun showKeyboard(height: Int) {
        val insets = WindowInsetsCompat.Builder()
            .setInsets(Type.ime(), Insets.of(0, 0, 0, height))
            .setInsets(Type.statusBars(), Insets.of(0, 60, 0, 0))
            .build()
        ViewCompat.dispatchApplyWindowInsets(page, insets)
    }

    @Test
    fun endsWhereTheKeyboardStartsAndGoesBack() {
        showKeyboard(900)
        assertEquals(900, page.bottomMargin)
        showKeyboard(0)
        assertEquals(0, page.bottomMargin)
    }

    @Test
    fun thePageHearsOfTheBarsOnceAndNeverOfTheKeyboard() {
        showKeyboard(900)
        assertEquals(1, page.timesTold)
        assertEquals(0, page.told?.getInsets(Type.ime())?.bottom)
        assertEquals(60, page.told?.getInsets(Type.statusBars())?.top)
    }
}
