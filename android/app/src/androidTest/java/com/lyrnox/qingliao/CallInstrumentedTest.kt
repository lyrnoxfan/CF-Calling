package com.lyrnox.qingliao

import android.Manifest
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.rule.GrantPermissionRule
import com.lyrnox.qingliao.core.network.QingliaoApi
import com.lyrnox.qingliao.feature.call.CallPhase
import com.lyrnox.qingliao.feature.call.CallSession
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.lang.reflect.Proxy
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Exercise the packaged native WebRTC library and devices, without a production SFU. */
@RunWith(AndroidJUnit4::class)
class CallInstrumentedTest {
    @get:Rule val permissions: GrantPermissionRule = GrantPermissionRule.grant(
        Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA,
    )

    @Test fun audioOfferAndFailedPublishCleanup() = checkOffer("audio")
    @Test fun videoOfferAndFailedPublishCleanup() = checkOffer("video")

    private fun checkOffer(kind: String) {
        // The default, already-enabled path behaves differently in native WebRTC.
        checkOffer(kind, muted = false)
        checkOffer(kind, muted = true)
    }

    private fun checkOffer(kind: String, muted: Boolean) {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val requests = LinkedBlockingQueue<String>()
        val offers = LinkedBlockingQueue<JSONObject>()
        val call = JSONObject().put("id", "local-test").put("owner", "me").put("cap", "local-cap")
        val api = Proxy.newProxyInstance(
            QingliaoApi::class.java.classLoader, arrayOf(QingliaoApi::class.java),
        ) { _, method, args ->
            check(method.name == "callApi")
            val op = args[1] as String
            requests.add(op)
            when (op) {
                "call-state", "call-leave" -> JSONObject()
                "call-start" -> JSONObject().put("call", call)
                "call-join" -> JSONObject().put("call", call).put("iceServers", JSONArray())
                "call-publish" -> {
                    offers.add(args[2] as JSONObject)
                    error("test publish rejected")
                }
                else -> error(op)
            }
        } as QingliaoApi
        val session = CallSession(context, api, "local", "me", kind)
        try {
            if (muted) {
                assertFalse(session.toggleMic())
                if (kind == "video") assertFalse(session.toggleCamera())
            }
            session.start()
            val failed = runBlocking {
                withTimeout(45_000) { session.state.first { it.phase == CallPhase.FAILED } }
            }
            assertEquals("test publish rejected", failed.error)
            assertEquals(!muted, failed.micEnabled)
            if (kind == "video") assertEquals(!muted, failed.cameraEnabled)
            val offer = offers.remove()
            val sdp = offer.getJSONObject("sessionDescription").getString("sdp")
            assertTrue(sdp.contains("m=audio "))
            assertEquals(kind == "video", sdp.contains("m=video "))
            assertEquals(if (kind == "video") 2 else 1, offer.getJSONArray("tracks").length())
            for (op in listOf("call-state", "call-start", "call-join", "call-publish", "call-leave")) {
                assertEquals(op, requests.poll(12, TimeUnit.SECONDS))
            }
        } finally {
            session.stop()
        }
    }
}
