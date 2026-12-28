package com.lyrnox.qingliao.core.network

import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiResponseTest {
    @Test fun hangingUpAfterHeadersCancelsTheBodyRead() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("{}").setBodyDelay(2, TimeUnit.SECONDS))
            val call = OkHttpClient().newCall(Request.Builder().url(server.url("/call-state")).build())
            val headers = CompletableDeferred<Unit>()
            val job = launch {
                call.readApiResponse {
                    headers.complete(Unit)
                    it.body!!.string()
                }
            }
            withTimeout(5_000) { headers.await() }
            job.cancelAndJoin()
            assertTrue(call.isCanceled())
        }
    }

    @Test fun deadlineCancelsStalledRequestAndReportsTimeout() = runTest {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("{}").setBodyDelay(2, TimeUnit.SECONDS))
            val call = OkHttpClient().newCall(Request.Builder().url(server.url("/call-publish")).build())
            val result = runCatching { call.readApiResponse { it.body!!.string() } }
            assertTrue(result.exceptionOrNull() is SocketTimeoutException)
            assertTrue(call.isCanceled())
        }
    }

    @Test fun successfulReadAndHttpErrorKeepTheirBodies() = runBlocking {
        MockWebServer().use { server ->
            val client = OkHttpClient()
            for (code in listOf(200, 429)) {
                server.enqueue(MockResponse().setResponseCode(code).setBody("body-$code"))
                val call = client.newCall(Request.Builder().url(server.url("/call-join")).build())
                val result = call.readApiResponse { it.code to it.body!!.string() }
                assertEquals(code to "body-$code", result)
            }
        }
    }
}
