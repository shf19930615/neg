import { allGames } from '../_shared/web/games'
import '../_shared/web/style.css'

const list = document.getElementById('list')!
for (const g of allGames) {
  const a = document.createElement('a')
  a.href = `./${g.id}/index.html`
  a.innerHTML = `<strong>${g.id}</strong><span>${g.title}</span>`
  list.appendChild(a)
}
