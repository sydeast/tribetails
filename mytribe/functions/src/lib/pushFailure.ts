/**
 * #2910: why a push did not go, in terms the Activity Log can say.
 *
 * Every failed push used to be logged as "the send failed", whether the
 * recipient had no device registered, the device's registration had expired,
 * or Google refused the message. Those need three different answers.
 */

interface PushSendErrorLike {
  code?: string;
  message?: string;
}

/** Stamped on the channel record and the log payload of a failed push. */
export type PushFailReason = 'push_credentials_refused' | 'push_service_unavailable' | 'push_refused';

/**
 * Google says this registration will never deliver again, so it is deleted.
 *
 * `invalid-argument` alone is NOT enough: Google answers it for a bad message
 * too, and deleting on it would unregister every device over one bad template.
 * It counts only when the text names the registration token. A credential
 * mismatch is never counted either: that can be our own configuration.
 */
export function isDeadPushRegistration(err: PushSendErrorLike | undefined): boolean {
  switch (err?.code) {
    case 'messaging/registration-token-not-registered':
    case 'messaging/invalid-registration-token':
      return true;
    case 'messaging/invalid-argument':
      return /registration token/i.test(err.message ?? '');
    default:
      return false;
  }
}

export function pushFailReasonOf(err: PushSendErrorLike | undefined): PushFailReason {
  switch (err?.code) {
    case 'messaging/mismatched-credential':
    case 'messaging/third-party-auth-error':
    case 'messaging/authentication-error':
      return 'push_credentials_refused';
    case 'messaging/server-unavailable':
    case 'messaging/internal-error':
    case 'messaging/message-rate-exceeded':
      return 'push_service_unavailable';
    default:
      return 'push_refused';
  }
}

/** A push Google did not accept. `failReason` is what the log line is worded from. */
export class PushSendError extends Error {
  readonly failReason: PushFailReason;
  constructor(message: string, failReason: PushFailReason, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'PushSendError';
    this.failReason = failReason;
  }
}

/** The `failReason` a thrown send carries, or '' when it carries none. */
export function failReasonOf(err: unknown): string {
  return err instanceof PushSendError ? err.failReason : '';
}
