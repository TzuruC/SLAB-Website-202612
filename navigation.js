const navigationHeader = document.querySelector('.SLABSiteHeader');
const spacer = document.createElement('div');
spacer.setAttribute('aria-hidden', 'true');
navigationHeader.after(spacer);

function updateNavigation() {
  const height = navigationHeader.offsetHeight;
  const pinned = window.scrollY >= Math.max(160, height);
  navigationHeader.classList.toggle('SLABIsPinned', pinned);
  spacer.style.height = pinned ? height + 'px' : '0';
  document.documentElement.style.setProperty('--nav-height', height + 'px');
}

new ResizeObserver(updateNavigation).observe(navigationHeader);
window.addEventListener('scroll', updateNavigation, { passive: true });
window.addEventListener('pageshow', updateNavigation);
updateNavigation();

for (const photo of document.querySelectorAll('.SLABDeckPhoto, .SLABSafetyPhoto img')) {
  function showFallback() {
    photo.style.display = 'none';
    const message = photo.parentElement.querySelector('.SLABPhotoUnavailable');
    if (message) message.hidden = false;
  }
  photo.addEventListener('error', showFallback);
  if (photo.complete && !photo.naturalWidth) showFallback();
}
