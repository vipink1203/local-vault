// Opens the vault once, the way the app does: the ring follows the typing, then the keyhole turns.
const win = document.getElementById('window'), typed = document.getElementById('typed'), wait = ms => new Promise(r => setTimeout(r, ms));
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) (async () => {
  // Safari can leave decode() unanswered, and nobody should be stuck on the lock screen.
  await Promise.race([Promise.allSettled([...win.querySelectorAll('img')].map(i => i.decode())), wait(3000)]);
  await wait(900);
  win.classList.add('typing');
  for (let n = 1; n <= 10; n++) { typed.textContent = '•'.repeat(n); win.style.setProperty('--typed', n); await wait(n % 4 ? 105 : 170); }
  await wait(260); win.classList.add('open');
  await wait(460); win.classList.add('opened');
})();

const copy = document.getElementById('copy');
copy.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(document.getElementById('commands').textContent); copy.textContent = 'Copied'; }
  catch { getSelection().selectAllChildren(document.getElementById('commands')); copy.textContent = 'Press Command C'; }
  setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
});
