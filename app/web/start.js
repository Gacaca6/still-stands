// Loads the page's code. On a poor connection a file can get lost, so this tries again and then says so.
(async () => {
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await import(attempt ? `./app.js?again=${attempt}` : './app.js') } catch { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))) }
  }
  document.getElementById('now').textContent = 'The page did not finish loading. Check your connection and refresh.'
})()
