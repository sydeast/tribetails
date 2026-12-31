package com.kinfolk.portal.ui

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue

const val SIGN_OUT_EVERYWHERE_TITLE = "Sign out everywhere?"

/** What signing out does, said before it is done. An operator is told about AuntieOS by name. Same words as web's lib/signOutConfirm.ts. */
fun signOutEverywhereBody(isOperator: Boolean): String {
    val everywhere =
        "This signs you out on this device and on every other phone, tablet and computer where your account is signed in."
    return if (isOperator) "$everywhere That includes AuntieOS. Save anything you have open there first." else everywhere
}

/**
 * #2909: signing out revokes every session the account holds, on every device
 * (see PortalApi.signOutAllDevices), and nothing said so. The owner signed out
 * of the portal and lost AuntieOS with it.
 *
 * Returns the "Sign out" every button in the app calls. It asks once, here, so
 * no screen has to remember to. [signedIn] false skips the question: the claim
 * screen's "Go to sign in" comes through the same callback with nobody signed in.
 */
@Composable
fun rememberConfirmedSignOut(signedIn: Boolean, isOperator: Boolean, signOutNow: () -> Unit): () -> Unit {
    var asking by remember { mutableStateOf(false) }
    if (asking) {
        AlertDialog(
            onDismissRequest = { asking = false },
            title = { Text(SIGN_OUT_EVERYWHERE_TITLE) },
            text = { Text(signOutEverywhereBody(isOperator)) },
            confirmButton = {
                TextButton(onClick = {
                    asking = false
                    signOutNow()
                }) { Text("Yes, sign out") }
            },
            dismissButton = {
                TextButton(onClick = { asking = false }) { Text("Cancel") }
            },
        )
    }
    return { if (signedIn) asking = true else signOutNow() }
}
