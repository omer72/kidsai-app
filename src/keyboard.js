// With windowSoftInputMode="adjustNothing" (Android) and Keyboard.resize=None
// (iOS) the OS keyboard overlays the WebView and the page never resizes.
// The focused field is scrolled up by the real overlap from visualViewport.
// A fixed 55vh pad is not used: it used to squeeze the home column.

const isEditable = (el) =>
  !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

// How much of the scroller sits under the keyboard. Measured from the
// scroller's own bottom, not the viewport bottom, so a resized webview
// does not treat the tab bar as visible room.
function keyboardOverlap(scroller) {
  const vv = window.visualViewport;
  if (!vv || !scroller) return 0;
  const viewportBottom = vv.offsetTop + vv.height;
  const scrollerBottom = scroller.getBoundingClientRect().bottom;
  return Math.max(0, Math.round(scrollerBottom - viewportBottom));
}

function visibleBottom(scroller) {
  const vv = window.visualViewport;
  const viewportBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  if (!scroller) return viewportBottom - 12;
  return Math.min(scroller.getBoundingClientRect().bottom, viewportBottom) - 8;
}

export function initKeyboardGuard() {
  let active = null;

  const place = () => {
    const el = active;
    const scroller = document.querySelector('[data-kb-scroll]');
    if (!el || !isEditable(document.activeElement)) return;
    const covered = keyboardOverlap(scroller);
    if (scroller) scroller.style.paddingBottom = covered > 0 ? `${covered + 12}px` : '';
    // On the typed story, the button row has to clear the keyboard too,
    // not only the textarea that holds the focus.
    const actions = el.tagName === 'TEXTAREA' ? el.parentElement?.querySelector('[data-story-actions]') : null;
    const target = actions || el;
    const limit = visibleBottom(scroller);
    const rect = target.getBoundingClientRect();
    const host = scroller || document.scrollingElement;
    if (!host) {
      target.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (rect.bottom > limit) host.scrollTop += rect.bottom - limit + 12;
    else if (rect.top < 72) host.scrollTop += rect.top - 72;
  };

  document.addEventListener('focusin', (e) => {
    if (!isEditable(e.target)) return;
    active = e.target;
    document.documentElement.classList.add('kb-open');
    place();
    requestAnimationFrame(place);
  });

  document.addEventListener('focusout', () => {
    // Defer past a full tap (pointerdown→click ≈ 100-300ms): a tap on a button
    // blurs the field first, and removing the clearance mid-tap shifts the
    // layout under the finger so the click never lands on the button.
    setTimeout(() => {
      if (isEditable(document.activeElement)) return;
      active = null;
      document.documentElement.classList.remove('kb-open');
      const scroller = document.querySelector('[data-kb-scroll]');
      if (scroller) scroller.style.paddingBottom = '';
    }, 400);
  });

  window.visualViewport?.addEventListener('resize', () => { if (active) place(); });
  window.visualViewport?.addEventListener('scroll', () => { if (active) place(); });
}
