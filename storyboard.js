const strip = document.querySelector('.field-strip');
const sequence = strip.querySelector('.field-sequence');
const copy = sequence.cloneNode(true);
copy.setAttribute('aria-hidden', 'true');
sequence.after(copy);
strip.querySelectorAll('img').forEach(image => { image.draggable = false; });

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let hover = strip.matches(':hover');
let pointer = null;
let lastX = 0;
let frame = 0;
let previousTime = 0;
let remainder = 0;

function scrollByLoop(distance) {
  const width = sequence.getBoundingClientRect().width;
  if (!width) return;
  const next = ((strip.scrollLeft + distance + remainder) % width + width) % width;
  strip.scrollLeft = next;
  remainder = next - strip.scrollLeft;
}
function advance(time) {
  if (previousTime) scrollByLoop(Math.min(time - previousTime, 64) * .034);
  previousTime = time;
  frame = requestAnimationFrame(advance);
}
function updatePlayback() {
  cancelAnimationFrame(frame);
  previousTime = 0;
  if (!hover && pointer === null && !motion.matches && !document.hidden) {
    frame = requestAnimationFrame(advance);
  }
}
strip.addEventListener('pointerenter', event => {
  if (event.pointerType === 'mouse') { hover = true; updatePlayback(); }
});
strip.addEventListener('pointerleave', event => {
  if (event.pointerType === 'mouse') { hover = false; updatePlayback(); }
});
strip.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  pointer = event.pointerId;
  lastX = event.clientX;
  if (event.pointerType === 'mouse') {
    strip.setPointerCapture(pointer);
    strip.classList.add('dragging');
  }
  updatePlayback();
});
strip.addEventListener('pointermove', event => {
  if (pointer !== event.pointerId || event.pointerType !== 'mouse') return;
  scrollByLoop(lastX - event.clientX);
  lastX = event.clientX;
});
function finishDrag(event) {
  if (pointer !== event.pointerId) return;
  pointer = null;
  strip.classList.remove('dragging');
  hover = event.pointerType === 'mouse' && strip.contains(document.elementFromPoint(event.clientX, event.clientY));
  updatePlayback();
}
window.addEventListener('pointerup', finishDrag);
window.addEventListener('pointercancel', finishDrag);
strip.addEventListener('lostpointercapture', finishDrag);
document.addEventListener('visibilitychange', updatePlayback);
motion.addEventListener('change', updatePlayback);
updatePlayback();

const voyage = document.querySelector('.voyage');
if (voyage) {
  const frame = voyage.querySelector('.voyage-frame');
  const intro = document.querySelector('.fleet-operations');
  function updateVoyage() {
    const distance = voyage.offsetHeight - frame.offsetHeight;
    const progress = !motion.matches && distance > 0 ? Math.min(1, Math.max(0, -voyage.getBoundingClientRect().top / distance)) : 0;
    const lift = Math.min(1, progress / 0.7);
    document.body.style.setProperty('--lift', lift);
    frame.style.setProperty('--copy', 1 - lift);
    intro.style.setProperty('--intro', Math.min(1, Math.max(0, (progress - 0.56) / 0.25)));
    intro.inert = !motion.matches && progress <= 0.56;
    frame.querySelector('.title').inert = lift >= 1;
  }
  window.addEventListener('scroll', updateVoyage, { passive: true });
  window.addEventListener('resize', updateVoyage);
  motion.addEventListener('change', updateVoyage);
  updateVoyage();
}
