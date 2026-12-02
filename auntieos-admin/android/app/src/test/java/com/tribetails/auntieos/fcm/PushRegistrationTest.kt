package com.tribetails.auntieos.fcm

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #2247: the phone registers for push only after the signed-in account passes
 * the owner check. A refused account (an Auntie, a household login) leaves no
 * registration behind.
 */
class PushRegistrationTest {

    private val registered = mutableListOf<String>()
    private val register: suspend (String) -> Result<Unit> = { registered += it; Result.success(Unit) }

    @Test
    fun an_owner_registers_the_token() = runBlocking {
        assertTrue(PushRegistration.registerIfOwner("tok-1", { Result.success(true) }, register))
        assertEquals(listOf("tok-1"), registered)
    }

    @Test
    fun a_refused_account_registers_nothing() = runBlocking {
        assertFalse(PushRegistration.registerIfOwner("tok-1", { Result.success(false) }, register))
        assertEquals(emptyList<String>(), registered)
    }

    @Test
    fun a_failed_owner_check_registers_nothing() = runBlocking {
        assertFalse(
            PushRegistration.registerIfOwner("tok-1", { Result.failure(IllegalStateException("signed out")) }, register),
        )
        assertEquals(emptyList<String>(), registered)
    }

    @Test
    fun a_blank_token_never_asks_or_registers() = runBlocking {
        var asked = false
        assertFalse(PushRegistration.registerIfOwner(" ", { asked = true; Result.success(true) }, register))
        assertFalse(asked)
        assertEquals(emptyList<String>(), registered)
    }

    @Test
    fun a_changed_token_registers_again_for_the_owner() = runBlocking {
        PushRegistration.registerIfOwner("tok-1", { Result.success(true) }, register)
        PushRegistration.registerIfOwner("tok-2", { Result.success(true) }, register)
        assertEquals(listOf("tok-1", "tok-2"), registered)
    }
}
