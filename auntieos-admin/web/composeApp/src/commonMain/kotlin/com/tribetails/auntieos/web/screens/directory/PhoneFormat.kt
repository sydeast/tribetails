package com.tribetails.auntieos.web.screens.directory

/*
 * #1960: one phone style everywhere the admin reads a number. A household's own
 * phone kept the dashes it was typed with, an emergency contact's came back from
 * the server as E.164, and a vet's carried parentheses. Every number shown goes
 * through [formatPhone]. The same shape as the MyTribe portal (#1306) and the
 * admin web's `lib/phone.ts`; keep them in step.
 */

/** The ten US digits in [raw], or null when it is not a US number. */
private fun usDigits(raw: String): String? {
    val digits = raw.filter { it in '0'..'9' }
    if (digits.length == 10 && !raw.startsWith("+")) return digits
    if (digits.length == 11 && digits.startsWith("1")) return digits.drop(1)
    return null
}

/**
 * `(512) 555-0142` for a US number in any common shape (`+15125550142`,
 * `5125550142`, `512-555-0142`). Anything else, international numbers included,
 * comes back as typed.
 */
internal fun formatPhone(raw: String?): String {
    val trimmed = raw?.trim().orEmpty()
    if (trimmed.isEmpty()) return ""
    val us = usDigits(trimmed) ?: return trimmed
    return "(${us.substring(0, 3)}) ${us.substring(3, 6)}-${us.substring(6)}"
}
