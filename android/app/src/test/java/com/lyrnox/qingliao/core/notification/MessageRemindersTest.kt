package com.lyrnox.qingliao.core.notification

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.lyrnox.qingliao.core.security.FakeCredentialCipher
import com.lyrnox.qingliao.core.storage.AppPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.ConscryptMode

@ConscryptMode(ConscryptMode.Mode.OFF)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class MessageRemindersTest {
    @Test
    fun routeIsSingleUseAndDoesNotAcceptRoomIdOrOtherSession() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val account = AppPreferences(context, FakeCredentialCipher())
        account.setIdentity("other")
        account.markSignedIn()
        context.getSharedPreferences("message_reminders", Context.MODE_PRIVATE)
            .edit().clear().putString("owner", "me").putString("room:abc", "opaque").commit()
        val reminders = MessageReminders(context, account)
        fun tap(value: String) = Intent("com.lyrnox.qingliao.OPEN_REMINDER", Uri.parse("qingliao-reminder://open/$value"))

        assertNull(reminders.consume(tap("opaque")))
        account.setIdentity("me")
        assertNull(reminders.consume(tap("abc")))
        assertEquals("abc", reminders.consume(tap("opaque")))
        assertNull(reminders.consume(tap("opaque")))
    }
}
