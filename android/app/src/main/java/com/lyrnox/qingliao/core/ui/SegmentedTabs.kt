package com.lyrnox.qingliao.core.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

/** Equal-width tabs. Move just the shared indicator when the selection changes. */
@Composable
internal fun SegmentedTabs(
    labels: List<String>,
    selected: Int,
    modifier: Modifier = Modifier,
    onSelected: (Int) -> Unit,
) {
    if (labels.isEmpty()) return
    val colors = MaterialTheme.colorScheme
    val progress = animateFloatAsState(
        selected.toFloat(), spring(dampingRatio = 0.91f, stiffness = 530f), label = "分段选择位置",
    )
    Row(
        modifier.clip(RoundedCornerShape(20.dp)).background(colors.surface)
            .padding(4.dp).selectableGroup()
            .drawBehind {
                val index = if (layoutDirection == LayoutDirection.Rtl) labels.lastIndex - progress.value else progress.value
                val width = size.width / labels.size
                drawRoundRect(
                    colors.primaryContainer,
                    topLeft = Offset(index * width, 0f),
                    size = Size(width, size.height),
                    cornerRadius = CornerRadius(16.dp.toPx()),
                )
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        labels.forEachIndexed { index, label ->
            val active = index == selected
            Box(
                Modifier.weight(1f).clip(RoundedCornerShape(16.dp))
                    .selectable(selected = active, role = Role.Tab, onClick = { onSelected(index) })
                    .heightIn(min = 44.dp).padding(horizontal = 4.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label, style = MaterialTheme.typography.labelLarge,
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                    color = if (active) colors.onPrimaryContainer else colors.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
