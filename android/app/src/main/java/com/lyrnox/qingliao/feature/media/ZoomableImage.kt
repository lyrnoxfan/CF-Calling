package com.lyrnox.qingliao.feature.media

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntSize
import kotlin.math.max

/** Keep the point under the fingers still. Only the fitted picture can pan, not its margins. */
internal fun imageOffset(
    viewport: IntSize,
    image: IntSize,
    scale: Float,
    nextScale: Float,
    offset: Offset,
    focus: Offset,
    pan: Offset = Offset.Zero,
): Offset {
    if (nextScale <= 1f || viewport.width <= 0 || viewport.height <= 0) return Offset.Zero
    val fit = minOf(viewport.width.toFloat() / image.width, viewport.height.toFloat() / image.height)
    val maxX = max(0f, (image.width * fit * nextScale - viewport.width) / 2f)
    val maxY = max(0f, (image.height * fit * nextScale - viewport.height) / 2f)
    val pivot = focus - Offset(viewport.width / 2f, viewport.height / 2f)
    val candidate = pivot + (offset - pivot) * (nextScale / scale) + pan
    return Offset(candidate.x.coerceIn(-maxX, maxX), candidate.y.coerceIn(-maxY, maxY))
}

/**
 * 可缩放图片：双指捏合缩放（1x–5x）、拖动、双击放大/还原。
 * 容器裁剪到边界，缩放时不会溢出全屏查看器。
 */
@Composable
fun ZoomableImage(
    bitmap: ImageBitmap,
    contentDescription: String,
    modifier: Modifier = Modifier,
    minScale: Float = 1f,
    maxScale: Float = 5f,
    doubleTapScale: Float = 2.5f,
) {
    var scale by remember(bitmap) { mutableFloatStateOf(1f) }
    var offset by remember(bitmap) { mutableStateOf(Offset.Zero) }
    var containerSize by remember(bitmap) { mutableStateOf(IntSize.Zero) }

    val imageSize = IntSize(bitmap.width, bitmap.height)

    Box(
        modifier = modifier
            .clipToBounds()
            .onSizeChanged {
                containerSize = it
                offset = imageOffset(it, imageSize, scale, scale, offset, Offset.Zero)
            }
            .pointerInput(bitmap, minScale, maxScale) {
                detectTransformGestures { focus, pan, zoom, _ ->
                    val nextScale = (scale * zoom).coerceIn(minScale, maxScale)
                    offset = imageOffset(containerSize, imageSize, scale, nextScale, offset, focus, pan)
                    scale = nextScale
                }
            }
            .pointerInput(bitmap, doubleTapScale, maxScale) {
                detectTapGestures(
                    onDoubleTap = { focus ->
                        if (scale > 1.05f) {
                            scale = 1f
                            offset = Offset.Zero
                        } else {
                            val target = doubleTapScale.coerceIn(minScale, maxScale)
                            offset = imageOffset(containerSize, imageSize, scale, target, offset, focus)
                            scale = target
                        }
                    },
                )
            },
        contentAlignment = Alignment.Center,
    ) {
        androidx.compose.foundation.Image(
            bitmap = bitmap,
            contentDescription = contentDescription,
            contentScale = ContentScale.Fit,
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                    translationX = offset.x
                    translationY = offset.y
                },
        )
    }
}

/** 沿用查看器背景的图片查看区（供 MediaViewer 使用）。 */
@Composable
fun ImageViewerPane(
    bitmap: ImageBitmap,
    contentDescription: String = "图片大图",
    modifier: Modifier = Modifier,
) {
    ZoomableImage(bitmap, contentDescription, modifier.fillMaxSize())
}
