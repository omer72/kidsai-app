// With windowSoftInputMode="adjustNothing" (Android) and Keyboard.resize=None
// (iOS) the OS keyboard overlays the WebView and the page never resizes.
// The focused field is scrolled up by the real overlap from visualViewport.
// A fixed 55vh pad is not used: it used to squeeze the home column.

const isEditable = (el) =>
  !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

function keyboardOverlap() {
  const vv = window.visualViewport;
  if (!vv) return 0;
  return Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
}

export function initKeyboardGuard() {
  let active = null;

  const place = () => {
    const el = active;
    const scroller = document.querySelector('[data-kb-scroll]');
    if (!el || !isEditable(document.activeElement)) return;
    const covered = keyboardOverlap();
    if (scroller) scroller.style.paddingBottom = covered > 0 ? `${covered + 12}px` : '';
    const vv = window.visualViewport;
    const visibleBottom = (vv ? vv.offsetTop + vv.height : window.innerHeight) - 12;
    const rect = el.getBoundingClientRect();
    const host = scroller || document.scrollingElement;
    if (!host) {
      el.scrollIntoView({ block: 'center' });
      return;
    }
    if (rect.bottom > visibleBottom) host.scrollTop += rect.bottom - visibleBottom + 12;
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
