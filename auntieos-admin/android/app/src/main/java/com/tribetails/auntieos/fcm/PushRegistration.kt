package com.tribetails.auntieos.fcm

/**
 * #2247: this phone registers for push only for an account that has passed the
 * owner check the rest of the app uses (`isCurrentUserAdmin`). It used to
 * register on every launch and every token change for whoever was signed in,
 * before that check, so an account the app then refused (an Auntie, or a
 * household login) was left with a device registration under its name.
 *
 * The launch path no longer registers at all: it only caches the token, and
 * `AuntieNavHost` registers it once the owner check has passed. A token that
 * changes while the app is closed goes through [registerIfOwner].
 */
object PushRegistration {

    /**
     * Registers [token] when [isOwner] answers true. A refused account, a check
     * that failed (signed out, offline) or a blank token registers nothing.
     * Returns whether [register] was called.
     */
    suspend fun registerIfOwner(
        token: String,
        isOwner: suspend () -> Result<Boolean>,
        register: suspend (String) -> Result<Unit>,
    ): Boolean {
        if (token.isBlank()) return false
        if (isOwner().getOrDefault(false) != true) return false
        register(token)
        return true
    }
}
