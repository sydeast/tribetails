package com.tribetails.auntieos.data.model
import org.junit.Assert.assertEquals
import org.junit.Test
/** #2905: a HEIC upload is shown through Cloudinary's own conversion, never as a broken image. */
class ViewableImageUrlTest {
    private val base = "https://res.cloudinary.com/demo/image/upload"
    @Test
    fun `an untransformed image asks for a drawable format`() {
        assertEquals("$base/f_auto,q_auto/v1/a.heic", viewableImageUrl("$base/v1/a.heic"))
    }
    @Test
    fun `an existing transformation gets the format and a named format is left alone`() {
        assertEquals("$base/f_auto,q_auto/a.heic", viewableImageUrl("$base/q_auto/a.heic"))
        assertEquals("$base/w_300,f_jpg/a.heic", viewableImageUrl("$base/w_300,f_jpg/a.heic"))
    }
    @Test
    fun `videos, other hosts and blanks are left as they were`() {
        val video = "https://res.cloudinary.com/demo/video/upload/v1/a.mp4"
        assertEquals(video, viewableImageUrl(video))
        assertEquals("https://example.com/a.heic", viewableImageUrl("https://example.com/a.heic"))
        assertEquals("", viewableImageUrl(""))
    }
}
