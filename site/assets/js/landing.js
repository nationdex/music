// Reveal each section once it reaches the same viewport margin as the original page.
const sections = document.querySelectorAll('[data-reveal-section]');
const reveal = (section) => {
  section.querySelectorAll('.reveal').forEach((element) => element.classList.add('is-in'));
};

if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          reveal(entry.target);
          observer.unobserve(entry.target);
        }
      });
    },
    { rootMargin: '-10%' },
  );
  sections.forEach((section) => observer.observe(section));
} else {
  sections.forEach(reveal);
}

document.querySelectorAll('.equalizer-shot-wrap input[type="range"]').forEach((input) => {
  input.addEventListener('input', () => {
    input.parentElement.style.setProperty('--f', (Number(input.value) + 12) / 24);
  });
});

const speedSlider = document.querySelector('[data-speed-slider]');
const speedLabel = document.querySelector('[data-speed-label]');
speedSlider.addEventListener('input', () => {
  const speed = Number(speedSlider.value);
  speedSlider.parentElement.style.setProperty('--f', (speed - 0.5) / 1.5);
  speedLabel.textContent = speed.toFixed(2).replace(/0$/, '') + 'x';
});
