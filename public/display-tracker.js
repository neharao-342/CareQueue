// Initial loads and reconnects restore state without replaying the initial call.
// A newly observed Called record announces only once, even with repeated polls.
export function createAnnouncementTracker() {
  let initialized = false;
  let lastCallKey = null;
  return function observe(current) {
    const key = current ? `${current.id}:${current.calledAt}` : null;
    const shouldAnnounce = initialized && key !== null && key !== lastCallKey;
    initialized = true;
    if (key !== null) lastCallKey = key;
    return shouldAnnounce;
  };
}
