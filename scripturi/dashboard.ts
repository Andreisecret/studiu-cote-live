import {mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {page500} from '../motor/src/niche500-page.ts'

const results=fileURLToPath(new URL('../rezultate/',import.meta.url))
const data=JSON.parse(readFileSync(join(results,'nisa-500.json'),'utf8'))
const work=mkdtempDisposableSync(join(tmpdir(),'odds-report-'))
try {
  const local=join(work.path,'rapoarte')
  mkdirSync(local)
  page500(work.path,data)
  const html=readFileSync(join(local,'nisa-500.html'),'utf8')
    .replace(/<a download href="nisa-500-(meciuri|executii)\.csv">[^<]*<\/a>/g,'')
    .replace('href="nisa-500.md">Rezumat','href="../articol/README.md">Articol')
    .replace('Lista și jurnalul conțin și eventualele partide suplimentare, marcate separat.', 'Publicăm doar rezultatele agregate. Jurnalul pe meci se generează local, din datele furnizorilor.')
  if(/href="nisa-500-(meciuri|executii)/.test(html))throw Error('Există o trimitere la date locale.')
  writeFileSync(join(results,'index.html'),html)
  console.log('Raport offline generat în rezultate/index.html')
} finally {
  work.remove()
}