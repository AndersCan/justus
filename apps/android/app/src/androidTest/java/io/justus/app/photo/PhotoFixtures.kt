package io.justus.app.photo

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Gainmap
import android.graphics.Paint
import android.media.ExifInterface
import androidx.annotation.RequiresApi
import java.io.File

/** Pictures made in code: the left half in one colour, the right half in another. */
internal object PhotoFixtures {
    const val WIDTH = 800
    const val HEIGHT = 400

    fun halves(left: Int = Color.RED, right: Int = Color.BLUE, width: Int = WIDTH, height: Int = HEIGHT): Bitmap {
        val picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(picture)
        canvas.drawColor(left)
        canvas.drawRect(width / 2f, 0f, width.toFloat(), height.toFloat(), Paint().apply { color = right })
        return picture
    }

    /** [light] is the HDR layer: white shines most, black not at all. */
    @RequiresApi(34)
    fun withLayer(light: Bitmap): Bitmap = halves().apply {
        gainmap = Gainmap(light).apply {
            setRatioMax(4f, 4f, 4f)
            displayRatioForFullHdr = 4f
        }
    }

    fun save(picture: Bitmap, file: File): File {
        file.outputStream().use { check(picture.compress(Bitmap.CompressFormat.JPEG, 95, it)) }
        return file
    }

    /** What a phone held upright writes: pixels lying on their side, with a note to turn them. */
    fun addCameraDetails(file: File) = ExifInterface(file).run {
        setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
        setAttribute(ExifInterface.TAG_MAKE, "Acme")
        setAttribute(ExifInterface.TAG_DATETIME_ORIGINAL, "2026:08:01 12:00:00")
        setAttribute(ExifInterface.TAG_GPS_LATITUDE, "59/1,54/1,0/1")
        setAttribute(ExifInterface.TAG_GPS_LATITUDE_REF, "N")
        setAttribute(ExifInterface.TAG_GPS_LONGITUDE, "10/1,45/1,0/1")
        setAttribute(ExifInterface.TAG_GPS_LONGITUDE_REF, "E")
        saveAttributes()
    }
}
