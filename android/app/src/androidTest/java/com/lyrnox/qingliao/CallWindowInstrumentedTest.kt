package com.lyrnox.qingliao

import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.lyrnox.qingliao.feature.call.CallOverlay
import com.lyrnox.qingliao.feature.call.CallPhase
import com.lyrnox.qingliao.feature.call.CallUiState
import com.lyrnox.qingliao.ui.FullScreenCallWindow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CallWindowInstrumentedTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun fullWindowCoversStatusBarAndKeepsControlsAboveNavigation() {
        lateinit var view: View
        var failed by mutableStateOf(false)
        rule.setContent {
            FullScreenCallWindow {
                val current = LocalView.current
                SideEffect { view = current }
                CallOverlay(
                    CallUiState(phase = if (failed) CallPhase.FAILED else CallPhase.CONNECTED),
                    "公共大厅", null, null, {}, {}, { failed = true },
                )
            }
        }
        for (label in listOf("挂断", "关闭")) {
            val button = rule.onNodeWithContentDescription(label).assertIsDisplayed()
            val bounds = button.fetchSemanticsNode().boundsInRoot
            rule.runOnIdle {
                val location = IntArray(2)
                view.getLocationOnScreen(location)
                assertEquals(0, location[1])
                val bars = checkNotNull(ViewCompat.getRootWindowInsets(view))
                    .getInsets(WindowInsetsCompat.Type.systemBars())
                assertTrue(bounds.bottom < view.height - bars.bottom)
                assertTrue(bounds.height >= 64 * view.resources.displayMetrics.density)
            }
            button.performClick()
        }
    }
}
