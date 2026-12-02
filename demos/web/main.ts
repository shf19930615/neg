import { allDemos } from '../_shared/demos'
import '../_shared/web/style.css'

const list = document.getElementById('list')
if (list) {
  list.innerHTML = allDemos
    .map(
      (d) =>
        `<a href="./${d.id}/index.html"><div class="id">${d.id}</div><div>${d.title}</div><div class="mods">${d.modules.join(', ')} · bots: ${Object.keys(d.bots ?? {}).join(', ') || '-'} · probes: ${d.probes?.length ?? 0}</div></a>`,
    )
    .join('')
}
