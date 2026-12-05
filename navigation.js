const navigationHeader = document.querySelector('.site-header');
const spacer = document.createElement('div');
spacer.setAttribute('aria-hidden', 'true');
navigationHeader.after(spacer);

function updateNavigation() {
  const height = navigationHeader.offsetHeight;
  const pinned = window.scrollY >= Math.max(160, height);
  navigationHeader.classList.toggle('is-pinned', pinned);
  spacer.style.height = pinned ? height + 'px' : '0';
  document.documentElement.style.setProperty('--nav-height', height + 'px');
}

new ResizeObserver(updateNavigation).observe(navigationHeader);
window.addEventListener('scroll', updateNavigation, { passive: true });
window.addEventListener('pageshow', updateNavigation);
updateNavigation();

for (const photo of document.querySelectorAll('.deck-photo, .safety-photo img')) {
  function showFallback() {
    photo.style.display = 'none';
    const message = photo.parentElement.querySelector('.photo-unavailable');
    if (message) message.hidden = false;
  }
  photo.addEventListener('error', showFallback);
  if (photo.complete && !photo.naturalWidth) showFallback();
}
