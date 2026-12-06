const flow = document.querySelector('.SLABFlow');
if (flow && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(([entry]) => {
    flow.classList.toggle('SLABIsVisible', entry.isIntersecting);
  });
  observer.observe(flow);
}
