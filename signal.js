const flow = document.querySelector('.flow');
if (flow && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(([entry]) => {
    flow.classList.toggle('is-visible', entry.isIntersecting);
  });
  observer.observe(flow);
}
