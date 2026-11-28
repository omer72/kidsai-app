// Press-and-hold: press starts, release stops and sends, including a release
// outside the button (pointer capture). mouseleave is not a release — a finger
// sliding a few pixels used to cut the clip. A cancelled touch (scroll, system
// gesture, incoming call) discards the clip instead of uploading a fragment.
export function recordingGesture(eventType) {
  switch (eventType) {
    case 'pointerdown':
      return 'start';
    case 'pointerup':
      return 'stop';
    case 'pointercancel':
    case 'touchcancel':
      return 'cancel';
    case 'mouseleave':
      return 'ignore';
    default:
      return 'ignore';
  }
}
