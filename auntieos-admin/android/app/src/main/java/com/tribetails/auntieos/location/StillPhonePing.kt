package com.tribetails.auntieos.location

import com.tribetails.auntieos.config.MapboxConfig
import com.tribetails.auntieos.data.model.LocationPoint

/**
 * #2475: the point a tracking phone that has not moved saves, or null when it
 * need not save one yet.
 *
 * The platform delivers no fix while the phone stays within
 * [MapboxConfig.MIN_DISTANCE_FOR_UPDATE] of its last saved point, and every
 * other device reads a visit as tracked from how old its newest ping is
 * (`LIVE_PING_WINDOW_MS`). So once [intervalMs] has passed since [last] was
 * taken, [last] is saved again at [nowMs]: the same place, so the route's
 * distance and its drawn line are unchanged (no jitter, no zigzag), with no
 * speed, because the phone is not moving.
 */
internal fun stillPhonePing(
    last: LocationPoint?,
    nowMs: Long,
    intervalMs: Long = MapboxConfig.STILL_PING_INTERVAL_MS,
): LocationPoint? {
    if (last == null || nowMs - last.timestamp < intervalMs) return null
    return last.copy(timestamp = nowMs, speed = 0f)
}
