package io.justus.app.video

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.util.Clock
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.AssetLoader
import androidx.media3.transformer.DefaultAssetLoaderFactory
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.EditedMediaItem

/**
 * The loader Media3 uses by default, which can be released before the rest of a job. Media3 1.11.2 frees the
 * surface a video is decoded into while the loader's playback thread still writes to it, and about one cancel
 * in 200 crashed the app (justus#1973). Media3 1.12.0 releases the loaders first: delete this class with it.
 */
@OptIn(UnstableApi::class)
internal class LoaderFirst(
    private val standard: AssetLoader.Factory,
) : AssetLoader.Factory {

    constructor(context: Context) : this(
        DefaultAssetLoaderFactory(context, DefaultDecoderFactory.Builder(context).build(), Clock.DEFAULT, null),
    )

    private class Made(val loader: ReleasedOnce, val looper: Looper)

    @Volatile
    private var made: Made? = null

    override fun createAssetLoader(
        editedMediaItem: EditedMediaItem,
        looper: Looper,
        listener: AssetLoader.Listener,
        compositionSettings: AssetLoader.CompositionSettings,
    ): AssetLoader {
        val loader = ReleasedOnce(standard.createAssetLoader(editedMediaItem, looper, listener, compositionSettings))
        made = Made(loader, looper)
        return loader
    }

    /**
     * Call right before `Transformer.cancel()`: that posts its own release to the same thread, so this one runs
     * first. It gives the playback thread up to 500 ms to stop. Without a loader yet it does nothing.
     */
    fun releaseBeforeCancel() {
        val made = made ?: return
        Handler(made.looper).post { runCatching { made.loader.release() } }
    }
}

/** Media3 releases the loader too, a moment later, and that must do nothing. */
@OptIn(UnstableApi::class)
internal class ReleasedOnce(private val loader: AssetLoader) : AssetLoader by loader {
    private var released = false

    override fun release() {
        if (released) return
        released = true
        loader.release()
    }
}
