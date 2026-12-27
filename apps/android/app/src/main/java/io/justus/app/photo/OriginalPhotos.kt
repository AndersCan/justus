package io.justus.app.photo

import android.content.ContentResolver
import android.net.Uri
import android.util.Log
import io.justus.app.SharedCopies
import org.json.JSONObject
import java.io.File

/** Makes the answer for a photo picked for an album that shares originals. */
internal class OriginalPhotos(private val resolver: ContentResolver, private val dir: File) {
    private val originals = Originals(dir)

    /**
     * Not for the main thread. A photo this phone cannot open is answered too, without a `thumb`.
     * Throws [OriginalRefused] when it was not kept.
     */
    fun stage(uri: Uri, name: String?): JSONObject {
        val kept = try {
            originals.take { resolver.openInputStream(uri) }
        } catch (e: OriginalRefused) {
            Log.w(TAG, "Original not kept", e)
            throw e
        }
        val json = JSONObject().put("path", kept.absolutePath).put("untouched", true)
        name?.let { json.put("name", it) }
        SharedCopies.takenAt(kept)?.let { json.put("takenAt", it) }
        SharedCopies.thumb(kept, dir)?.let { json.put("thumb", it.absolutePath) }
        return json
    }

    companion object {
        /** Inside the imports folder, which is emptied at every launch. */
        const val DIR = "originals"
        private const val TAG = "JUSTUS_ANDROID"
    }
}
