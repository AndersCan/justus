package io.justus.app

import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Point
import android.annotation.TargetApi
import android.provider.MediaStore
import android.util.Log
import android.view.WindowInsets
import android.view.WindowManager
import android.view.WindowInsetsController
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import java.io.File
import java.util.regex.Pattern
import org.junit.After
import org.junit.Before
import org.junit.Test
import tools.fastlane.screengrab.Screengrab
import tools.fastlane.screengrab.ScreenshotCallback
import tools.fastlane.screengrab.UiAutomatorScreenshotStrategy

// Raw full-screen captures for the images in store-listing/: no caption, no scaling, so the
// store page never has to enlarge them. Files go to <app external files>/store-captures.
class StoreCaptures {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val device = UiDevice.getInstance(instrumentation)
  private val target = instrumentation.targetContext
  private val photos = listOf("happy-dog.jpg", "swing.jpg", "vacation.jpg")
  // phone, seven, ten or chromebook: the script sets the display size to match.
  private val profile = InstrumentationRegistry.getArguments().getString("profile", "phone")
  // Captures that failed. Each one is retried by nothing: the run goes on and fails once at the end.
  private val failedSteps = mutableListOf<String>()

  // System UI demo mode: full battery, no notifications, fixed clock. Shell commands, so no app permission.
  private fun demo(vararg args: String) {
    device.executeShellCommand("am broadcast -a com.android.systemui.demo -e command " + args.joinToString(" "))
  }

  @Before
  fun cleanStatusBar() {
    device.executeShellCommand("settings put global sysui_demo_allowed 1")
    device.executeShellCommand("settings put secure immersive_mode_confirmations confirmed")
    demo("enter")
    demo("clock -e hhmm 1200")
    demo("battery -e level 100 -e plugged false")
    demo("network -e wifi show -e level 4 -e fully true -e mobile hide")
    demo("notifications -e visible false")
  }

  @After
  fun restoreStatusBar() {
    demo("exit")
  }

  // Dark status-bar icons (the app is light) and no gesture pill over the bottom tabs.
  @TargetApi(30)
  private fun cleanBars() {
    instrumentation.runOnMainSync {
      val activity = ActivityLifecycleMonitorRegistry.getInstance()
        .getActivitiesInStage(Stage.RESUMED).firstOrNull() ?: return@runOnMainSync
      val controller = activity.window.insetsController ?: return@runOnMainSync
      controller.setSystemBarsAppearance(
        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS,
        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
      )
      controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      controller.hide(WindowInsets.Type.navigationBars())
    }
    Thread.sleep(500)
  }

  @Before
  fun seedPhotos() {
    photos.forEach { name ->
      val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, name)
        put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
        put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Justus samples")
        put(MediaStore.Images.Media.IS_PENDING, 1)
      }
      val resolver = target.contentResolver
      val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)!!
      resolver.openOutputStream(uri)!!.use { out ->
        instrumentation.context.assets.open(name).use { it.copyTo(out) }
      }
      values.clear()
      values.put(MediaStore.Images.Media.IS_PENDING, 0)
      resolver.update(uri, values, null, null)
    }
  }

  private fun find(text: String, seconds: Long): UiObject2 {
    val found = device.wait(Until.findObject(By.text(text)), seconds * 1000)
      ?: device.wait(Until.findObject(By.desc(text)), 1000)
    return found ?: fail("not found: $text", text)
  }

  // For web labels that the view merges with their hint, e.g. "Download all Saves videos before you play them."
  private fun find(pattern: Pattern, seconds: Long): UiObject2 {
    val found = device.wait(Until.findObject(By.text(pattern)), seconds * 1000)
      ?: device.wait(Until.findObject(By.desc(pattern)), 1000)
    return found ?: fail("not found: ${pattern.pattern()}", pattern.pattern())
  }

  // Logs the foreground package and the window hierarchy, so a failure shows what was on screen.
  private fun logScreen(why: String) {
    Log.e("StoreCaptures", "$why; foreground=${device.currentPackageName}")
    val hierarchy = java.io.ByteArrayOutputStream().also { device.dumpWindowHierarchy(it) }
    hierarchy.toString().chunked(3000).forEach { Log.e("StoreCaptures", it) }
  }

  private fun fail(message: String, text: String): Nothing {
    logScreen(message)
    throw AssertionError(message + " [" + text + "]")
  }

  // The fields are web inputs whose label is only a hint, so take the one EditText on screen.
  private fun typeInField(text: String) {
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 20000)
      ?: fail("no text field", text)
    field.click()
    type(text)
  }

  // The terms screen is full screen and comes before the intro on a fresh install: agree first, as the Maestro flows do.
  // The web view can be slow to show it, and an early tap can land before its handlers bind: keep tapping Agree until
  // it has stayed gone for three checks. A phone that already agreed never shows it, so that ends after about 15 s.
  private fun agreeTerms() {
    val deadline = System.currentTimeMillis() + 60000
    var absent = 0
    while (absent < 3 && System.currentTimeMillis() < deadline) {
      val agree = device.wait(Until.findObject(By.text("Agree")), 5000)
      if (agree == null) {
        absent++
        continue
      }
      absent = 0
      try {
        agree.click()
      } catch (e: StaleObjectException) {
        // The screen redrew under the tap: the next check looks again.
      }
      Thread.sleep(1500)
    }
    if (device.hasObject(By.text("Agree"))) fail("terms still showing", "Agree")
  }

  // The first tap can land before the web view binds its handlers, so tap Skip until the name field shows.
  private fun skipIntro() {
    repeat(5) {
      find("Skip", 60).click()
      if (device.wait(Until.hasObject(By.clazz("android.widget.EditText")), 5000)) return
    }
  }

  private fun type(text: String) {
    device.executeShellCommand("input text " + text)
    device.pressEnter()
  }

  private fun swipeUp() {
    device.swipe(device.displayWidth / 2, device.displayHeight * 3 / 4, device.displayWidth / 2, device.displayHeight / 4, 20)
    Thread.sleep(500)
  }

  private fun lockSwitchOnScreen(): Boolean {
    val bounds = device.findObject(By.text(Pattern.compile("Require unlock to open Justus.*")))?.visibleBounds ?: return false
    return !bounds.isEmpty && bounds.top >= 0 && bounds.bottom <= device.displayHeight
  }

  private fun launchApp() {
    val intent = target.packageManager.getLaunchIntentForPackage(target.packageName)!!
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
    target.startActivity(intent)
  }

  // The album is open: from any main page the Photos tab leads to it. The album persists, so it is found by its name.
  private fun openAlbum() {
    if (device.hasObject(By.text("Add photos or videos"))) return
    if (device.wait(Until.findObject(By.text("Summer 2026")), 3000) == null) find("Photos", 10).click()
    find("Summer 2026", 20).click()
    find("Add photos or videos", 20)
  }

  // After a failed capture the page is unknown (a sheet or a menu may still be open): start the app again and open the album.
  private fun recoverAlbum() {
    launchApp()
    Thread.sleep(3000)
    openAlbum()
  }

  // One capture. A failure is logged with the screen, then the app goes back to the album, so the next capture still runs.
  private fun step(name: String, body: () -> Unit) {
    try {
      body()
    } catch (e: Throwable) {
      logScreen("step $name failed: ${e.message}")
      failedSteps += name
      try {
        // The album must open without a PIN, whatever the step had set.
        clearPin()
        recoverAlbum()
      } catch (recover: Throwable) {
        logScreen("could not get back to the album after $name: ${recover.message}")
      }
    }
  }

  @Test
  fun captures() {
    launchApp()
    agreeTerms()
    skipIntro()
    typeInField("Sam")
    find("Start sharing", 20)
    typeInField("Summer%s2026")
    find("No photos or videos in this album yet.", 20)
    // The picker can open empty on a cold emulator: close it and open it again.
    var thumbs: List<UiObject2>? = null
    for (attempt in 1..3) {
      find("Add photos or videos", 20).click()
      // An Originals album first asks who gets the originals. The answer is kept for the album, so this shows once.
      if (device.wait(Until.hasObject(By.text(Pattern.compile("Add originals to .*"))), 3000)) {
        (device.wait(Until.findObject(By.text("Add")), 5000) ?: fail("originals confirm", "Add")).click()
      }
      // The older picker ids its thumbnails; the newer Compose picker only describes them "Photo taken on ...".
      thumbs = device.wait(Until.findObjects(By.res(Pattern.compile(".*:id/icon_thumbnail"))), 10000)
        ?: device.wait(Until.findObjects(By.desc(Pattern.compile("Photo taken on .*"))), 10000)
      if (thumbs != null && thumbs.size >= 3) break
      logScreen("no picker thumbnails on attempt $attempt, ${thumbs?.size ?: 0} found")
      // Back closes the system picker. With no picker open, Back closes Justus, so press it only when another app is in front.
      if (device.currentPackageName != target.packageName) device.pressBack()
      Thread.sleep(2000)
    }
    if (thumbs == null || thumbs.size < 3) {
      fail("picker thumbnails: " + thumbs?.size, "icon_thumbnail")
    }
    thumbs.take(3).forEach { it.click(); Thread.sleep(500) }
    val add = device.wait(Until.findObject(By.res(Pattern.compile(".*:id/button_add"))), 5000)
      ?: device.wait(Until.findObject(By.text(Pattern.compile("(Add|Done)( .*)?"))), 5000)
      ?: fail("picker add button", "button_add")
    add.click()

    // The picker hands the app MediaStore ids, so tiles read "View 17.jpg", not the sample file names.
    val deadline = System.currentTimeMillis() + 60000
    while (device.findObjects(By.text(Pattern.compile("View .*\\.jpg"))).size < 3) {
      if (System.currentTimeMillis() > deadline) fail("photo tiles", "View")
      Thread.sleep(500)
    }
    Thread.sleep(1000)
    cleanBars()

    // The three steps that have failed before go first, so a fault shows early in the run.
    step("settings") {
      openAlbum()
      settings()
    }
    step("help") {
      openAlbum()
      find("Settings", 10).click()
      help()
    }
    step("originals") {
      openAlbum()
      originals()
    }
    step("album") {
      openAlbum()
      capture("album")
    }
    step("photo") {
      openAlbum()
      device.findObjects(By.text(Pattern.compile("View .*\\.jpg"))).first().click()
      Thread.sleep(5000)
      capture("photo")
      find("Close", 10).click()
      Thread.sleep(1000)
    }
    step("invite") {
      openAlbum()
      invite()
    }
    step("keep") {
      openAlbum()
      // The album's options menu: Download all, as it is on the album page. Tapping the same button again closes it.
      find("Album options", 10).click()
      find(Pattern.compile("Download all.*"), 10)
      Thread.sleep(1000)
      capture("keep")
    }

    if (failedSteps.isNotEmpty()) {
      throw AssertionError("captures failed: " + failedSteps.joinToString(", "))
    }
  }

  private fun invite() {
    var opened = false
    for (attempt in 1..4) {
      if (opened) break
      val invite = device.wait(Until.findObject(By.desc("People")), 10000) ?: fail("invite link", "Invite")
      invite.click()
      device.wait(Until.findObject(By.text("Invite people")), 5000)?.click()
      opened = device.wait(Until.hasObject(By.text("Show QR code")), 5000)
      Thread.sleep(1000)
    }
    if (!opened) fail("invite sheet did not open", "Show QR code")
    // The QR code takes the sheet's place: it has no date, so the picture cannot go stale.
    find("Show QR code", 10).click()
    if (!device.wait(Until.hasObject(By.text(Pattern.compile("They scan this with.*"))), 10000)) {
      fail("QR code did not show", "They scan this with")
    }
    Thread.sleep(1000)
    capture("invite")
    // Close goes back to the link, then closes the sheet.
    find("Close", 10).click()
    device.wait(Until.hasObject(By.text("Show QR code")), 5000)
    find("Close", 10).click()
    Thread.sleep(1000)
  }

  private fun settings() {
    // App lock is only usable on a phone with a screen lock: set a PIN for the Settings capture and clear it after.
    device.executeShellCommand("locksettings set-pin 1234")
    try {
      // The app reads its screen-lock status at start: relaunch so the page sees the PIN set above.
      recoverAlbum()
      settingsCapture()
    } finally {
      clearPin()
    }
  }

  private fun clearPin() {
    device.executeShellCommand("locksettings clear --old 1234")
  }

  private val appLockText = Pattern.compile("Require unlock to open Justus.*")

  // The page opens at the top, and on a phone (and the smaller large screens) App lock sits below the fold: the UI tree
  // lists only what is on screen, so scroll in small steps until the switch is in it.
  private fun scrollToAppLock(): Boolean {
    val x = device.displayWidth / 2
    val from = device.displayHeight * 2 / 3
    val to = device.displayHeight / 2
    repeat(20) {
      if (device.hasObject(By.text(appLockText))) return true
      device.swipe(x, from, x, to, 40)
      Thread.sleep(700)
    }
    return device.hasObject(By.text(appLockText))
  }

  private fun settingsCapture() {
    // The App lock card appears after a status read, which takes a few seconds: wait, then scroll down to it.
    // On a miss go to Photos and back to Settings, so the page reads its status again.
    var locked = false
    for (attempt in 1..3) {
      try {
        find("Settings", 10).click()
      } catch (e: StaleObjectException) {
        continue
      }
      Thread.sleep(4000)
      locked = scrollToAppLock()
      if (locked) break
      logScreen("settings attempt $attempt: App lock not shown")
      try {
        find("Photos", 10).click()
      } catch (e: StaleObjectException) {
        continue
      }
      Thread.sleep(1000)
    }
    if (!locked) fail("settings did not show App lock", "Require unlock")
    // Back to the top: the framing below starts from where the page opens.
    repeat(8) { swipeDown() }
    // Scroll once so the whole App lock card is on screen, then assert the switch right before the capture:
    // the card can disappear while the status reloads, so retry the assert, not the test.
    // The drag ends with a stationary segment so the page does not fling past the App lock card.
    val x = device.displayWidth / 2
    val from = device.displayHeight * 3 / 4
    if (profile == "phone") {
      // 1090 px puts the gap above the Appearance card under the status bar, so the App lock card sits in the part the store frame shows.
      val drag = 1090
      device.swipe(arrayOf(Point(x, from), Point(x, from - drag / 2), Point(x, from - drag), Point(x, from - drag)), 120)
      Thread.sleep(500)
    }
    if (profile == "phone") {
      var lockShown = false
      for (attempt in 1..10) {
        lockShown = device.hasObject(By.text(Pattern.compile("Require unlock to open Justus.*")))
        if (lockShown) break
        Thread.sleep(1000)
      }
      if (!lockShown) fail("App lock switch not visible before the settings capture", "Require unlock")
      // The store frame shows only the top ~80% of the capture: the switch must end above that.
      val switchBottom = device.findObject(By.text(Pattern.compile("Require unlock to open Justus.*")))?.visibleBounds?.bottom ?: Int.MAX_VALUE
      if (switchBottom > device.displayHeight * 4 / 5) fail("App lock switch is below the store frame (bottom $switchBottom)", "Require unlock")
    } else {
      // Large screens: the card sits lower on the page, so scroll a quarter screen at a time until the whole switch is on the display.
      var swipes = 0
      while (!lockSwitchOnScreen() && swipes < 6) {
        device.swipe(x, from, x, from - device.displayHeight / 4, 60)
        Thread.sleep(500)
        swipes++
      }
      if (!lockSwitchOnScreen()) fail("App lock switch not on screen", "Require unlock")
    }
    // Without a screen lock the card reads "Set a screen lock in your phone's Settings" and the switch is off limits.
    if (device.hasObject(By.text(Pattern.compile("Set a screen lock.*")))) fail("App lock is unavailable", "Set a screen lock")
    // Turn App lock on, as the image says only you can open Justus: the switch opens the system PIN prompt.
    find("Require unlock to open Justus", 10).click()
    Thread.sleep(2000)
    device.executeShellCommand("input text 1234")
    device.executeShellCommand("input keyevent 66")
    find("App lock is on", 30)
    // The toast covers the page for a few seconds: wait for it to go. (The web view does not expose the switch state.)
    if (!device.wait(Until.gone(By.text("App lock is on")), 20000)) fail("toast did not go", "App lock is on")
    // With App lock on the app window is FLAG_SECURE, so a screenshot is black: drop the flag from the test only.
    instrumentation.runOnMainSync {
      ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull()
        ?.window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
    Thread.sleep(1000)
    capture("settings")
  }

  private fun help() {
    // Help is a row below App lock, possibly under the fold. A tap can miss, so tap again until the FAQ shows.
    // The FAQ opens scrolled down: swipe back to its top, where the first question is.
    val firstQuestion = Pattern.compile("What is Justus\\?.*")
    for (attempt in 1..4) {
      repeat(4) {
        if (device.findObject(By.text("Help")) == null) swipeUp()
      }
      device.wait(Until.findObject(By.text("Help")), 5000)?.click()
      Thread.sleep(1000)
      repeat(3) { swipeDown() }
      if (device.wait(Until.hasObject(By.text(firstQuestion)), 3000)) break
      logScreen("help attempt $attempt: Help page not shown")
    }
    if (!device.hasObject(By.text(firstQuestion))) fail("help page did not show", "What is Justus?")
    find(firstQuestion, 10).click()
    Thread.sleep(1000)
    capture("help")
  }

  private fun swipeDown() {
    device.swipe(device.displayWidth / 2, device.displayHeight / 4, device.displayWidth / 2, device.displayHeight * 3 / 4, 20)
    Thread.sleep(500)
  }

  private fun keyboardShown(): Boolean = device.executeShellCommand("dumpsys input_method").contains("mInputShown=true")

  private fun hideKeyboard() {
    device.executeShellCommand("input keyevent 111")
    Thread.sleep(800)
    if (keyboardShown()) {
      device.executeShellCommand("input keyevent 111")
      Thread.sleep(800)
    }
  }

  private fun originals() {
    // New album from Photos: the sheet asks for a name and what the album holds. A tap can miss, so tap Photos and
    // New album again until the sheet shows its Originals option. Hide the keyboard that the name field opens.
    // The option's text is its title and a description, so match on the start of it, not on a pattern.
    for (attempt in 1..4) {
      device.wait(Until.findObject(By.text("Photos")), 10000)?.click()
      device.wait(Until.findObject(By.text("New album")), 5000)?.click()
      if (device.wait(Until.hasObject(By.textStartsWith("Originals")), 5000)) break
      logScreen("originals attempt $attempt: New album sheet not shown")
    }
    if (!device.hasObject(By.textStartsWith("Originals"))) fail("New album sheet did not show", "Originals")
    // The name field opens the keyboard a moment after the sheet. Escape only when it is up: with no keyboard,
    // Escape closes the sheet.
    Thread.sleep(800)
    if (keyboardShown()) hideKeyboard()
    // Choose Originals, so the picture shows the album that holds the originals.
    (device.wait(Until.findObject(By.textStartsWith("Originals")), 10000) ?: fail("Originals option", "Originals")).click()
    Thread.sleep(1000)
    // Tapping the option can bring the keyboard back: close it, but leave the sheet open.
    if (keyboardShown()) {
      device.executeShellCommand("input keyevent 111")
      Thread.sleep(800)
    }
    capture("originals")
    find("Cancel", 10).click()
    Thread.sleep(1000)
  }

  private fun capture(name: String) {
    val dir = File(target.getExternalFilesDir(null), "store-captures").apply { mkdirs() }
    Screengrab.screenshot(name, UiAutomatorScreenshotStrategy(), ScreenshotCallback { shotName, bitmap ->
      // Play needs RGB, not RGBA: an opaque bitmap encodes without an alpha channel.
      bitmap.setHasAlpha(false)
      File(dir, "$shotName.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    })
  }
}
