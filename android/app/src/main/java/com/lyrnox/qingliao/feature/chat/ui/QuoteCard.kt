package com.lyrnox.qingliao.feature.chat.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun QuoteCard(quote: MessageQuote, color: Color, onCancel: (() -> Unit)? = null) {
    Row(
        Modifier.height(IntrinsicSize.Min)
            .clip(RoundedCornerShape(10.dp))
            .background(color.copy(alpha = 0.09f)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(3.dp).fillMaxHeight().background(color.copy(alpha = 0.65f)))
        Column(Modifier.weight(1f, fill = onCancel != null).padding(horizontal = 10.dp, vertical = 6.dp)) {
            Text(
                "引用 · ${quote.author}", color = color, style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Text(
                quote.excerpt, color = color.copy(alpha = 0.86f), style = MaterialTheme.typography.bodySmall,
                maxLines = if (onCancel == null) 4 else 2, overflow = TextOverflow.Ellipsis,
            )
        }
        if (onCancel != null) {
            IconButton(onClick = onCancel) { Icon(ChatIcons.Close, "取消引用", tint = color) }
        }
    }
}
