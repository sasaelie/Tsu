const carousel = document.querySelector('.journal-carousel');

if (carousel?.querySelectorAll('.journal-figure').length > 1) {
  const track = carousel.querySelector('.journal-carousel-track');
  const hint = carousel.querySelector('#journal-carousel-hint');
  const playHint = hint.textContent;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const delay = 2500;
  let slides = [...track.children];
  let timer;
  let inView = false;
  let paused = false;
  let pointerIsDown = false;
  let pointerStart = 0;

  function shuffle(items) {
    const order = [...items];
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [order[index], order[swap]] = [order[swap], order[index]];
    }
    return order;
  }

  function currentIndex() {
    return Math.max(0, Math.min(slides.length - 1, Math.round(track.scrollLeft / slides[1].offsetLeft)));
  }

  function show(index, behavior) {
    track.scrollTo({ left: slides[index].offsetLeft, behavior });
  }

  function advance() {
    const index = currentIndex();
    if (index === slides.length - 1) {
      const current = slides[index];
      slides = [current, ...shuffle(slides.slice(0, index))];
      track.replaceChildren(...slides);
      show(0, 'instant');
      show(1, 'smooth');
    } else {
      show(index + 1, 'smooth');
    }
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (inView && !document.hidden && !paused && !pointerIsDown && !reduceMotion.matches) {
      timer = setTimeout(advance, delay);
    }
  }

  function togglePlayback() {
    if (reduceMotion.matches) return;
    paused = !paused;
    hint.textContent = paused ? hint.dataset.paused : playHint;
    schedule();
  }

  slides = shuffle(slides);
  track.replaceChildren(...slides);
  show(0, 'instant');
  hint.hidden = reduceMotion.matches;

  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    schedule();
  }).observe(track);
  document.addEventListener('visibilitychange', schedule);
  reduceMotion.addEventListener('change', () => {
    hint.hidden = reduceMotion.matches;
    schedule();
  });

  track.addEventListener('scroll', schedule, { passive: true });
  track.addEventListener('pointerdown', () => {
    pointerIsDown = true;
    pointerStart = track.scrollLeft;
    schedule();
  });
  function releasePointer() {
    if (!pointerIsDown) return;
    pointerIsDown = false;
    schedule();
  }
  window.addEventListener('pointerup', releasePointer);
  window.addEventListener('pointercancel', releasePointer);
  track.addEventListener('click', event => {
    if (event.target.closest('figure') && Math.abs(track.scrollLeft - pointerStart) < 8) togglePlayback();
  });
  track.addEventListener('keydown', event => {
    if (event.key === ' ' && !reduceMotion.matches) {
      event.preventDefault();
      togglePlayback();
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const index = currentIndex() + (event.key === 'ArrowRight' ? 1 : -1);
      if (slides[index]) show(index, reduceMotion.matches ? 'instant' : 'smooth');
      schedule();
    }
  });
}
