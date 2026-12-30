// Runs before everything else and needs no other file, so it can speak up when one is missing.
addEventListener('error', e => {
  if (!e.target?.tagName) return;
  document.querySelector('#window h2').textContent = 'The extension is incomplete';
  document.querySelector('#window p').textContent = 'In Vault, open Settings and press Show folder. Load that folder in the browser instead of this one.';
}, true);
