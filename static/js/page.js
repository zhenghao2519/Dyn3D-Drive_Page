// Page chrome: More Works dropdown, BibTeX copy, scroll-to-top (from the Academic Project Page Template, without jQuery)
function toggleMoreWorks() {
  var dropdown = document.getElementById('moreWorksDropdown');
  var button = document.querySelector('.more-works-btn');
  var open = !dropdown.classList.contains('show');
  dropdown.classList.toggle('show', open);
  button.classList.toggle('active', open);
}

document.addEventListener('click', function (event) {
  var container = document.querySelector('.more-works-container');
  if (container && !container.contains(event.target)) {
    document.getElementById('moreWorksDropdown').classList.remove('show');
    document.querySelector('.more-works-btn').classList.remove('active');
  }
});

document.addEventListener('keydown', function (event) {
  if (event.key === 'Escape') {
    document.getElementById('moreWorksDropdown').classList.remove('show');
    document.querySelector('.more-works-btn').classList.remove('active');
  }
});

function copyBibTeX() {
  var text = document.getElementById('bibtex-code').textContent;
  var button = document.querySelector('.copy-bibtex-btn');
  var label = button.querySelector('.copy-text');
  function done(ok) {
    button.classList.toggle('copied', ok);
    label.textContent = ok ? 'Copied' : 'Select and copy';
    setTimeout(function () { button.classList.remove('copied'); label.textContent = 'Copy'; }, 2000);
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
  } else {
    done(false);
  }
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

window.addEventListener('scroll', function () {
  var b = document.querySelector('.scroll-to-top');
  if (b) b.classList.toggle('visible', window.pageYOffset > 300);
});
